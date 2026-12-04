/*
 * test_offset.js — 判定偏移的时序模拟
 *
 * 这条链路上的符号一旦搞反，表现就是「校准完反而更不准」，
 * 而且真人试玩很难一眼看出是 +R 还是 −R，所以这里用纯数值模拟钉死：
 *
 *   设备输出延迟 L（毫秒）：点在第 C 毫秒被调度，玩家第 C+L 毫秒才听到
 *   玩家反应 R（毫秒）：听到后再过 R 毫秒才按键
 *   校准测到的偏差 = L + R（相对预定点击时刻）
 *   应用偏移后，玩家「照着自己的手感打」应当得到 delta ≈ 0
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
const src = fs.readFileSync(path.join(root, 'www', 'js', 'core.js'), 'utf8');
const sandbox = { console: console, globalThis: null, window: null };
sandbox.globalThis = sandbox;
sandbox.window = sandbox;
vm.createContext(sandbox);
vm.runInContext(src, sandbox, { filename: 'core.js' });
const M4K = sandbox.M4K;

console.log('=== 判定偏移时序 ===');

check('M4K.songFromHeard 存在', typeof M4K.songFromHeard === 'function');
check('M4K.offsetFromCalibration 存在', typeof M4K.offsetFromCalibration === 'function');

/* ---------------- 1. 基本语义 ---------------- */
{
  check('offset=0 时谱面时钟 = 听到的位置', M4K.songFromHeard(1000, 0) === 1000);
  check('offset=-50 时谱面时钟提前 50ms', M4K.songFromHeard(1000, -50) === 950);
  check('offset=+50 时谱面时钟推后 50ms', M4K.songFromHeard(1000, 50) === 1050);
}

/* ---------------- 2. 校准换算 ---------------- */
{
  // 设备延迟 30ms + 玩家反应 40ms → 校准读到 70（毫秒）
  // 上报 30 → 只需补 40ms 的「反应+未上报」，符号为负（谱面提前）
  const offset = M4K.offsetFromCalibration(70, 30);
  check('偏移 = 上报延迟 − 实测偏差', offset === -40, offset);

  // 没有延迟上报的浏览器（outputLatency=0）：全量补偿
  const offset2 = M4K.offsetFromCalibration(70, 0);
  check('延迟未知时全量补偿（负值）', offset2 === -70, offset2);

  // 用户实测 300、上报 40 → 应得到 −260
  const offset3 = M4K.offsetFromCalibration(300, 40);
  check('实测 300 / 上报 40 → −260', offset3 === -260, offset3);

  check('超出 ±500 会截断', M4K.offsetFromCalibration(-1200, 0) === 500);
  check('非法输入归零', M4K.offsetFromCalibration(NaN, 0) === 0);
}

/* ---------------- 3. 端到端：应用偏移后 delta ≈ 0 ---------------- */
{
  // 模拟：玩家在听到第 T 毫秒的拍子后 R 毫秒按键
  // now() 报的已经是「耳朵听到的位置」（内部扣掉了输出延迟），
  // 所以听到第 T 拍时 heard = T；玩家反应 R 之后按下 → heard = T + R
  function simulate(L, R, offsetMs) {
    const T = 1000;
    const pressHeard = T + R;
    const judgeTime = M4K.songFromHeard(pressHeard, offsetMs);
    return judgeTime - T;                 // delta：正=晚
  }

  let worst = 0;
  for (const L of [0, 20, 45, 90]) {
    for (const R of [0, 25, 40, 80]) {
      const rOffsetMs = L + R;                            // 校准读到的是毫秒
      const offset = M4K.offsetFromCalibration(rOffsetMs, L);
      const delta = simulate(L, R, offset);
      worst = Math.max(worst, Math.abs(delta));
    }
  }
  check('16 组 (延迟×反应) 组合下 |delta| ≤ 1ms', worst <= 1, worst);

  // 反向对照：旧实现（偏移只推音频、判定时钟不动）会差多少
  // 对照：完全不补偿（offset=0）时，未上报的延迟会直接变成偏差
  {
    const Lact = 80, Lrep = 0, R = 40;
    // now() = heard + (Lact − Lrep)；按下时 heard = T + R
    const nowAtPress = (1000 + R) + (Lact - Lrep);
    const judge0 = M4K.songFromHeard(nowAtPress, 0);
    check('不补偿时偏差 = 反应 + 未上报延迟（证明测试有意义）',
      judge0 - 1000 === 120, judge0 - 1000);
  }
}

/* ---------------- 4. 未校准时的基线 ---------------- */
{
  // offset=0，玩家反应 R=40 → delta 应该正好是 +40（这就是校准要消掉的量）
  const delta = M4K.songFromHeard(1000 + 40, 0) - 1000;
  check('未校准时偏差 = 玩家反应时间', delta === 40, delta);
}

console.log('');
console.log((fail === 0 ? 'ALL PASS' : 'FAILED') + '  ' + pass + ' passed, ' + fail + ' failed');
process.exit(fail === 0 ? 0 : 1);
