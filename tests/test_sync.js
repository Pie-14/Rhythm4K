/*
 * test_sync.js — 音画同步 / 延迟补偿的端到端数值模拟
 *
 * 这条链路上每个符号错一次，表现都是「全 MISS」或「调了没用」，
 * 真人试玩很难判断方向，所以这里把整条链路写成可执行的模型，逐项断言。
 *
 * 模型（全部单位 ms，除了注释里标秒的）：
 *   1. 音频在 ctx 时刻 t0 开始发声；设备输出延迟 L_actual
 *      → 墙钟 t 时，耳朵听到的歌曲位置 = (t − t0) − L_actual
 *   2. audio.now() 报的是「引擎认为的听到位置」：
 *      now = (t − t0) − L_reported        （L_reported 来自 ctx.outputLatency）
 *   3. 玩家听到拍子 T 之后 R 毫秒按下
 *   4. 校准测得 r = L_actual + R          （相对「预定点击时刻」的毫秒差）
 *   5. app 的偏移 = r − L_reported，判定时钟 judge = now − offset
 *   6. 期望：此时按下 delta = judge − T ≈ 0
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');

let pass = 0;
let fail = 0;
function check(name, cond, extra) {
  if (cond) {
    pass++;
    console.log('  ok  ' + name);
  } else {
    fail++;
    console.log('  FAIL  ' + name + (extra === undefined ? '' : '  → ' + JSON.stringify(extra)));
  }
}

const root = path.join(__dirname, '..');
const sandbox = { console: console, globalThis: null, window: null };
sandbox.globalThis = sandbox;
sandbox.window = sandbox;
vm.createContext(sandbox);
vm.runInContext(fs.readFileSync(path.join(root, 'www', 'js', 'core.js'), 'utf8'), sandbox, { filename: 'core.js' });
const M4K = sandbox.M4K;

/** 模拟一次游玩：返回玩家按下时的 delta（正=晚） */
function simulate(opts) {
  const { T = 5000, Lactual = 0, Lreported = 0, R = 0 } = opts;

  const t0 = 0;                                  // 音频起播的 ctx 时刻
  // 玩家听到拍子 T 的墙钟时刻：heard = (t − t0) − Lactual = T
  const tHeard = t0 + T + Lactual;
  const tPress = tHeard + R;

  // audio.now()
  const now = (tPress - t0) - Lreported;

  // 校准：r = Lactual + R；app 的偏移 = Lreported − r（负值 = 音乐晚到）
  const r = Lactual + R;
  const offset = Lreported - r;

  // 判定时钟
  const judge = M4K.songFromHeard(now, offset);

  return { delta: judge - T, now, offset, judge };
}

console.log('=== 音画同步 / 延迟 ===');

/* ---------------- 1. 基本不变量 ---------------- */
{
  const cases = [
    { name: '无延迟无反应', Lactual: 0, Lreported: 0, R: 0 },
    { name: '只有反应时间', Lactual: 0, Lreported: 0, R: 40 },
    { name: '延迟被正确上报', Lactual: 30, Lreported: 30, R: 40 },
    { name: '延迟没上报（最常见，蓝牙/Windows）', Lactual: 80, Lreported: 0, R: 40 },
    { name: '上报了一半', Lactual: 80, Lreported: 40, R: 40 },
    { name: '上报比实际大（少见）', Lactual: 20, Lreported: 60, R: 30 },
  ];
  for (const c of cases) {
    const out = simulate(c);
    check('delta≈0：' + c.name, Math.abs(out.delta) <= 1, out.delta);
  }
}

/* ---------------- 2. 偏移的语义 ---------------- */
{
  // 偏移只挪判定，不该出现「offset=0 也要补偿」的怪行为
  const noComp = simulate({ Lactual: 0, Lreported: 0, R: 0 });
  check('零延迟零反应时 offset=0', noComp.offset === 0, noComp.offset);

  // 未校准（offset=0）且玩家反应 40ms → delta 应该正好 +40
  const raw = M4K.songFromHeard(5000 + 40, 0) - 5000;
  check('未校准的偏差 = 玩家反应时间', raw === 40, raw);

  // 偏移方向：负偏移让时钟提前（补偿音乐晚到）
  const a = M4K.songFromHeard(5000, 0) - 5000;
  const b = M4K.songFromHeard(5000, -60) - 5000;
  check('offset=-60 让判定早 60ms', b - a === -60, { a, b });
  check('offset=+60 让判定晚 60ms', M4K.songFromHeard(5000, 60) - 5000 === 60);
}

/* ---------------- 3. 视觉时钟不能被偏移污染 ---------------- */
{
  const appSrc = fs.readFileSync(path.join(root, 'www', 'js', 'app.js'), 'utf8');
  // 全片只有一个谱面时钟
  check('主循环只有一个 clock', /const clock = M4K\.songFromHeard\(app\.audio\.now\(\), app\.settings\.offset\);/.test(appSrc));
  check('画面时钟取 lastFrame.song（=clock）', /return app\.lastFrame\.song;/.test(appSrc));
  check('引擎用 clock', /engine\.update\(clock\)/.test(appSrc));
  check('按键走 lastFrame.song', /return lf\.song \+ \(timeStamp - lf\.perf\)/.test(appSrc));
  check('视频也用 clock', /syncVideo\(clock\)/.test(appSrc));
  // 不能再有第二个时钟（judge）漏在外面
  check('没有残留的 judge 时钟', !/lastFrame\.judge|lf\.judge/.test(appSrc));
  const uses = (appSrc.match(/songFromHeard\(/g) || []).length;
  check('songFromHeard 只出现在兜底/必要位置（≤4 处）', uses <= 4, uses);
}

/* ---------------- 4. 开场不能被坏偏移打成全 MISS ---------------- */
{
  // 极端偏移下，第一帧的判定时钟不能超出第一个音符太多
  for (const off of [0, 120, -120]) {
    const first = M4K.songFromHeard(-700, off);   // PREROLL 期间 heard ≈ −700
    check('开场判定时钟合理（offset=' + off + '）', first < 0, first);
  }
  // 旧存档里那种 −450 的坏值：迁移后必须被清掉
  const appSrc = fs.readFileSync(path.join(root, 'www', 'js', 'app.js'), 'utf8');
  check('有偏移迁移逻辑', /settingsVersion/.test(appSrc) && /s\.offset = 0/.test(appSrc));
}

console.log('');
console.log((fail === 0 ? 'ALL PASS' : 'FAILED') + '  ' + pass + ' passed, ' + fail + ' failed');
process.exit(fail === 0 ? 0 : 1);
