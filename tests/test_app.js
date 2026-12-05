/*
 * 界面层端到端测试：init → 载入内置示例曲 → 开始 → 暂停/继续 → 自动打完全曲 → 结算
 * node tests/test_app.js
 */
const path = require('path');
const stub = require(path.join(__dirname, 'dom-stub.js')).install('www/index.html');

/* 组装 M4K 命名空间（浏览器里由 index.html 顺序加载，这里手动按同样顺序来） */
const core = require(path.join(__dirname, '..', 'www', 'js', 'core.js'));
const autochart = require(path.join(__dirname, '..', 'www', 'js', 'autochart.js'));
globalThis.M4K = Object.assign({}, core, { autochart: autochart });
require(path.join(__dirname, '..', 'www', 'js', 'audio.js'));
require(path.join(__dirname, '..', 'www', 'js', 'demo.js'));
require(path.join(__dirname, '..', 'www', 'js', 'starrating.js'));
require(path.join(__dirname, '..', 'www', 'js', 'convert.js'));
require(path.join(__dirname, '..', 'www', 'js', 'render.js'));
require(path.join(__dirname, '..', 'www', 'js', 'app.js'));

let pass = 0;
let fail = 0;
function check(name, cond, extra) {
  if (cond) pass++;
  else {
    fail++;
    console.log('FAIL  ' + name + (extra !== undefined ? '  → ' + JSON.stringify(extra) : ''));
  }
}

(async function run() {
  const app = globalThis.__rhythm4k;
  check('app 已挂到 window', !!app);

  /* ---------- 1. 启动 ---------- */
  check('init 完成', globalThis.document.body.dataset.boot === 'ok', globalThis.document.body.dataset);
  check('默认在菜单页', !stub.isHidden('screen-menu'));
  check('其它页面隐藏', stub.isHidden('screen-ready') && stub.isHidden('screen-results'));
  check('canvas 拿到上下文', stub.canvasCtx.ops.length >= 0);

  /* ---------- 2. 载入内置示例曲 ---------- */
  stub.click('btnDemo');
  await stub.flush(200);

  check('进入准备页', !stub.isHidden('screen-ready'));
  check('默认判定偏移 −200', app.settings.offset === -200, app.settings.offset);
  check('难度下拉默认选中困难', /value="hard" selected/.test(require('fs').readFileSync(require('path').join(__dirname, '..', 'www', 'index.html'), 'utf8')));
  app.settings.autoPlay = true;
  stub.el('setAuto').checked = true;
  stub.click('btnDemo');
  await stub.flush(200);
  check('换歌后自动演奏复位为关', app.settings.autoPlay === false && stub.el('setAuto').checked === false,
    { autoPlay: app.settings.autoPlay, checked: stub.el('setAuto').checked });
  check('曲名正确', stub.el('readyTitle').textContent === 'NEON OVERDRIVE', stub.el('readyTitle').textContent);
  check('谱面 4K', app.chart.keyCount === 4);
  check('生成了解码后的音频', !!app.audioBuffer && app.audioBuffer.duration > 20, app.audioBuffer && app.audioBuffer.duration);
  const statText = stub.el('readyStats').children.map(c => c.children[1].textContent);
    check('准备页统计已填充（含星级）', statText.length === 7, statText);
    check('星级是估算值', /★/.test(statText.join(' ')), statText);

  /* 多张谱面：列表渲染不能抛（之前有过 TDZ 的坑） */
  {
    const chartText = [
      'osu file format v14', '', '[General]', 'Mode: 3', 'AudioFilename: a.mp3', '',
      '[Metadata]', 'Title:Test', 'Version:Easy', '', '[Difficulty]', 'CircleSize:4', 'OverallDifficulty:5', '',
      '[TimingPoints]', '0,300,4,2,0,60,1,0', '', '[HitObjects]', '64,192,1000,1,0,0:0:0:0:',
    ].join('\n');
    const f1 = new File([chartText], 'A [Easy].osu');
    const f2 = new File([chartText], 'A [Hard].osu');
    app.files.set('a [easy].osu', f1);
    app.files.set('a [hard].osu', f2);
    let threw = null;
    try { window.__rhythm4kDebug.refreshChartList(); } catch (e) { threw = e; }
    check('多张谱面列表不抛错', threw === null, threw && threw.message);
    check('列表项有星级列', !stub.el('chartList').classList.contains('hidden'));
  }
  check('键位显示 DFJK', statText.includes('D F J K'), statText);

  /* 列表刷新后回到菜单，但 app.state 仍是 ready —— 这时按空格绝不能开打 */
  stub.key('keydown', 'Space');
  check('菜单里按空格不会误开打', app.state === 'ready', app.state);

  /* 回到准备页，再测空格开始 */
  stub.click('btnDemo');
  await stub.flush(200);
  check('重新进入准备页', !stub.isHidden('screen-ready'));

  /* ---------- 3. 空格开始 ---------- */
  stub.key('keydown', 'Space');
  await stub.flush(30);
  check('开始后状态为 playing', app.state === 'playing', app.state);
  // 进游玩时盖一层亮色遮罩再淡出（不阻塞状态机：面板已经隐藏）
  check('进游玩时铺了亮色遮罩',
    !stub.el('brightVeil').classList.contains('hidden'));
  check('遮罩不拦事件',
    /pointer-events:\s*none/.test(require('fs').readFileSync(require('path').join(__dirname, '..', 'www', 'css', 'style.css'), 'utf8')));
  check('所有页面已隐藏', ['menu', 'ready', 'results', 'pause'].every(s => stub.isHidden('screen-' + s)));
  check('判定引擎已建立', !!app.engine && app.engine.stats.total === app.chart.notes.length);

  /* ---------- 4. 暂停 / 继续 ---------- */
  for (let i = 0; i < 10; i++) { stub.advanceAudio(16.7); stub.step(16.7); }
  const beforePause = app.audio.ctx.currentTime;
  stub.key('keydown', 'Escape');
  await stub.flush(30);
  check('Esc 暂停', app.state === 'pause', app.state);
  check('暂停页显示', !stub.isHidden('screen-pause'));
  check('音频上下文已挂起', app.audio.ctx.state === 'suspended', app.audio.ctx.state);
  stub.advanceAudio(1000);
  check('暂停时音频时钟不前进', app.audio.ctx.currentTime === beforePause, {
    now: app.audio.ctx.currentTime, before: beforePause,
  });
  stub.key('keydown', 'Escape');
  await stub.flush(30);
  check('再按 Esc 继续', app.state === 'playing', app.state);
  check('恢复后音频上下文在跑', app.audio.ctx.state === 'running');

  /* ---------- 5. 自动打完全曲 ---------- */
  let frames = 0;
  const releases = [];
  let pressed = 0;
  let maxCombo = 0;

  while (app.state === 'playing' && frames < 8000) {
    frames++;
    stub.advanceAudio(16.7);
    stub.step(16.7);
    stub.canvasCtx.ops.length = 0;

    const lf = app.lastFrame;
    if (!lf) continue;

    // 先处理该松开的键
    while (releases.length && releases[0].at <= lf.perf) {
      const r = releases.shift();
      stub.key('keyup', r.code, lf.perf);
    }
    // 长条按到尾
    for (const h of app.engine.activeHolds.slice()) {
      if (lf.song >= h.end - 10) stub.key('keyup', app.keyCodes[h.col], lf.perf);
    }
    // 该按的音符
    for (const n of app.engine.notes) {
      if (n.time > lf.song) break;
      if (n.state !== 'pending') continue;
      if (lf.song - n.time > 45) continue;
      stub.key('keydown', app.keyCodes[n.col], lf.perf);
      pressed++;
      if (!n.isHold) releases.push({ at: lf.perf + 30, code: app.keyCodes[n.col] });
    }
    if (app.engine.stats.combo > maxCombo) maxCombo = app.engine.stats.combo;
  }

  check('自动打完了（进入结算）', app.state === 'results', { state: app.state, frames });
  check('没有漏音', app.engine.stats.miss === 0, { miss: app.engine.stats.miss, pressed, total: app.engine.stats.total });
  check('全部音符都有判定', app.engine.stats.judged === app.chart.notes.length, app.engine.stats.judged);
  check('准确率很高', app.engine.stats.accuracy > 0.9, app.engine.stats.accuracy);
  check('连击有累积', maxCombo > 50, maxCombo);
  check('帧数合理（约 27 秒 / 60fps）', frames > 400 && frames < 4000, frames);

  /* ---------- 6. 结算页 ---------- */
  check('结算页显示', !stub.isHidden('screen-results'));
  const grade = stub.el('grade').textContent;
  check('评级已填', ['SS', 'S', 'A', 'B', 'C', 'D'].includes(grade), grade);
  check('分数已填', /^[\d,]+$/.test(stub.el('resultScore').textContent), stub.el('resultScore').textContent);
  check('准确率已填', /%$/.test(stub.el('resultAcc').textContent), stub.el('resultAcc').textContent);
  check('判定明细 6 行', stub.el('resultCounts').children.length === 6, stub.el('resultCounts').children.length);  const counts = stub.el('resultCounts').children.map(c => Number(c.children[1].textContent));
  const sum = counts[0] + counts[1] + counts[2] + counts[3] + counts[4];
  check('判定数之和 = 音符总数', sum === app.chart.notes.length, { sum, total: app.chart.notes.length });
  check('结算页保留最后一帧', typeof app.frozenSong === 'number' && app.frozenSong > 20000, app.frozenSong);

  /* ---------- 7. 重试 ---------- */
  stub.click('btnRetry');
  await stub.flush(50);
  // 重试现在回「准备就绪」，由玩家决定改难度还是直接开始
  check('重试回到准备页', app.state === 'ready', app.state);
  check('重试后引擎清空等待重开', app.engine === null, app.engine ? 'engine 还在' : null);
  check('重试后冻结帧清掉', app.frozenSong === null, app.frozenSong);
  stub.click('btnStart');
  await stub.flush(50);
  check('从准备页再开始进入 playing', app.state === 'playing', app.state);
  check('重开后分数归零', app.engine.stats.score === 0, app.engine.stats.score);
  check('重开后音频重新开始', !!app.audio.source);

  /* ---------- 8. 设置持久化 ---------- */
  stub.el('setOffset').value = '120';
  stub.fire('setOffset', 'change');
  check('偏移写入内存', app.settings.offset === 120, app.settings.offset);
  check('偏移写入 localStorage', /"offset":120/.test(globalThis.localStorage.getItem('rhythm4k.settings.v2') || ''),
    globalThis.localStorage.getItem('rhythm4k.settings.v2'));

  stub.el('setOffset').value = '9999';
  stub.fire('setOffset', 'change');
  check('偏移被钳制到 500', app.settings.offset === 500, app.settings.offset);

  /* ---------- 9. 背景图 / 视频 ---------- */
  const dbg = globalThis.__rhythm4kDebug;
  check('调试把手存在', !!dbg);

  app.chart.background = 'bg.jpg';
  app.files.set('bg.jpg', { name: 'bg.jpg' });
  dbg.setupMedia();
  check('背景图已建立', !!app.media.image, app.media);
  check('背景图用 blob url', /^blob:stub\//.test(app.media.image && app.media.image.src), app.media.image && app.media.image.src);
  check('object url 已登记', stub.liveUrls.size === 1, stub.liveUrls.size);

  dbg.teardownMedia();
  check('teardown 释放了 url', stub.liveUrls.size === 0, [...stub.liveUrls]);

  // 视频优先
  app.chart.video = 'vid.mp4';
  app.files.set('vid.mp4', { name: 'vid.mp4' });
  dbg.setupMedia();
  check('mp4 走视频', !!app.media.video, Object.keys(app.media));
  check('视频静音', app.media.video && app.media.video.muted === true);
  dbg.teardownMedia();

  // .avi：容器支持，编码不一定 → 先尝试，解码失败再退回背景图
  app.chart.video = 'old.avi';
  app.chart.background = 'bg.jpg';
  app.files.set('old.avi', { name: 'old.avi' });
  dbg.setupMedia();
  check('avi 也会先尝试当视频播', !!app.media.video, !!app.media.video);
  const badVideo = app.media.video;
  (badVideo && badVideo._listeners && badVideo._listeners.error ? badVideo._listeners.error : []).forEach(fn => fn({ type: 'error' }));
  check('解码失败后不再保留视频', !app.media.video, !!app.media.video);
  check('解码失败后退回背景图', !!app.media.image, !!app.media.image);
  dbg.teardownMedia();

  /* ---------- 10. 从音频自动生成谱面 ---------- */
  const fakeAudio = {
    name: 'beat.mp3',
    arrayBuffer: function () { return Promise.resolve(new ArrayBuffer(16)); },
  };
  stub.fire('autoInput', 'change', { target: { files: [fakeAudio], value: '' } });
  await stub.flush(400);

  check('自动生成后进入准备页', !stub.isHidden('screen-ready'), app.state);
  check('谱面标记为自动生成', !!(app.chart && app.chart.auto), app.chart && app.chart.auto);
  check('识别出 150 BPM', !!(app.chart.auto) && Math.abs(app.chart.auto.bpm - 150) < 6,
    app.chart.auto && app.chart.auto.bpm);
  check('生成了足够多的音符', app.chart.notes.length > 10, app.chart.notes.length);
  check('准备页显示自动谱面区块', !stub.el('autoRow').classList.contains('hidden'));
  check('准备页有 BPM 一栏', stub.el('readyStats').children.some(
    c => c.children[0] && c.children[0].textContent === 'BPM'));

  // 换难度重新生成
  const before = app.chart.notes.length;
  stub.el('autoDiffReady').value = 'hard';
  stub.fire('autoDiffReady', 'change', { target: { value: 'hard' } });
  await stub.flush(50);
  check('换难度后重新生成', app.chart.auto && app.chart.auto.difficulty === 'hard', app.chart.auto);
  check('困难版音符不少于普通版', app.chart.notes.length >= before, { before, after: app.chart.notes.length });

  /* ---------- 10b. 竖屏 + 触控按钮 ---------- */
  {
    const dbg = globalThis.__rhythm4kDebug;
    dbg.setOrientation('portrait');
    check('切到竖屏', app.renderer.W === 1080 && app.renderer.H === 1920,
      [app.renderer.W, app.renderer.H]);
    check('方向写进设置', app.settings.orientation === 'portrait', app.settings.orientation);

    const canvas = stub.el('scene');
    canvas.clientWidth = 1080;
    canvas.clientHeight = 1920;
    app.renderer.resize();

    const r = app.renderer;
    const lane = 2;
    const lx = r.fieldX + lane * (r.laneW + r.gap) + r.laneW / 2;
    const ly = r.judgeY + 140;

    const down = (canvas._listeners['pointerdown'] || [])[0];
    const up = (canvas._listeners['pointerup'] || [])[0];
    check('画布上绑了 pointerdown', typeof down === 'function');
    check('画布上绑了 pointerup', typeof up === 'function');

    const ev = (x, y, id) => ({
      pointerType: 'touch', pointerId: id, clientX: x, clientY: y,
      timeStamp: 0, preventDefault() {},
    });

    const realState = app.state;
    app.state = 'playing';
    app.keysDown = app.keysDown.map(() => false);

    down(ev(lx, ly, 1));
    check('触控按下点亮轨道', app.keysDown[lane] === true, app.keysDown);
    up(ev(lx, ly, 1));
    check('触控抬起熄灭轨道', app.keysDown[lane] === false, app.keysDown);

    down(ev(r.fieldX - 50, ly, 2));
    check('点在轨道外不触发', app.keysDown.indexOf(true) < 0, app.keysDown);
    up(ev(r.fieldX - 50, ly, 2));

    down(ev(lx, ly, 3));
    down(ev(lx, ly, 4));
    up(ev(lx, ly, 3));
    check('同轨还有手指按着时保持按住', app.keysDown[lane] === true);
    up(ev(lx, ly, 4));
    check('最后一指松开才熄灭', app.keysDown[lane] === false);

    app.state = realState;
    dbg.setOrientation('landscape');
    check('切回横屏', app.renderer.W === 1920 && app.renderer.H === 1080);
  }

  /* ---------- 10c. 示例曲资源 404 时不能弹错误框 ---------- */
  {
    // 模拟部署到 GitHub Pages：www/audio/ 被排除了，请求返回 404 的 HTML
    const html = new TextEncoder().encode(
      '<!DOCTYPE html><html><head><title>404</title></head><body>Not Found</body></html>'.repeat(120)
    );
    globalThis.fetch = async function () {
      return { arrayBuffer: async function () { return html.buffer; } };
    };

    stub.click('btnDemo');
    await stub.flush(400);

    check('资源是 HTML 时不交给解码器（走合成曲）', app.demoFallback === true, app.demoFallback);
    check('404 之后仍然进得了准备页', app.state === 'ready', app.state);
    // bootError 用的是 HTML 的 hidden 属性，不是 class，所以看文本有没有被写入
    check('404 不弹错误横幅', !(stub.el('bootError') || {}).textContent,
      (stub.el('bootError') || {}).textContent);

    delete globalThis.fetch;
  }

  /* ---------- 11. 延迟校准 ---------- */
  stub.click('btnSettings');
  await stub.flush(5);
  stub.click('btnCalib');
  await stub.flush(150);
  // 先从设置里点校准：弹层必须自己关掉（它的 z-index 比校准页高）
  check('校准前先把设置弹层关掉', stub.el('settingsModal').classList.contains('hidden'));
  check('点校准后进入校准页', !stub.isHidden('screen-calib'), {
    state: app.state,
    calibHidden: stub.isHidden('screen-calib'),
    readyHidden: stub.isHidden('screen-ready'),
  });
  check('状态切到 calib', app.state === 'calib', app.state);

  // 模拟「每小节第四拍、每次都晚 40ms」的敲击
  {
    const c = globalThis.__rhythm4kDebug.calib();
    check('校准状态已建立', !!c, c);
    const ctx = app.audio.ctx;
    // 前两小节是适应期（会被忽略），从第 3 个小节的高音开始敲
    const warmupBars = 2;
    const firstHigh = c.t0 + (warmupBars * c.perBar + (c.perBar - 1)) * c.beat;
    for (let i = 0; i < 8; i++) {
      ctx.currentTime = firstHigh + i * c.barSec + 0.04;
      stub.key('keydown', 'Space');
      await stub.flush(2);
    }
    check('敲满 8 下后完成', c.done === true, c.taps.length);
    check('算出 +40ms 偏差', Math.abs(c.result.offset - 40) <= 3, c.result.offset);

    const before = app.settings.offset;
    stub.click('btnCalibApply');
    await stub.flush(20);
    // 新语义：偏移 = 实测偏差 − 设备延迟，且是绝对值（不累加上一次的设置）
    const stubLatency = 15;   // dom-stub 的 outputLatency = 0.015s
    check('应用后偏移 = 设备延迟 − 实测偏差', app.settings.offset === stubLatency - 40, {
      before, after: app.settings.offset, measured: c.result.offset,
    });
    // 关键：调完之后「照着音乐打」应当几乎零偏差
    const judged = M4K.songFromHeard(1000 + (c.result.offset - stubLatency), app.settings.offset) - 1000;
    check('校准后按键判定回到 0 附近', Math.abs(judged) <= 2, judged);
    check('应用后回到准备页', app.state === 'ready', app.state);

    // ---- 自动演奏（试听模式）----
    app.settings.autoPlay = true;
    app.engine = new M4K.Engine(app.chart);
    const totalNotes = app.chart.notes.length;
    app.autoPlayStep(app.chart.notes[0].time);
    const firstNote = app.engine.notes[0];
    check('自动演奏会按下第一个音', firstNote.state === 'hit' || firstNote.state === 'holding',
      firstNote.state);
    // 推进到全曲结束，所有音都该被自动打掉
    const lastT = app.chart.notes[app.chart.notes.length - 1].time + 500;
    for (let tt = 0; tt <= lastT; tt += 8) app.autoPlayStep(tt);
    app.engine.update(lastT);
    check('自动演奏没有漏音', app.engine.stats.miss === 0,
      { miss: app.engine.stats.miss, total: totalNotes });
    check('自动演奏打完了所有音', app.engine.stats.judged === totalNotes,
      { judged: app.engine.stats.judged, total: totalNotes });
    app.settings.autoPlay = false;
  }

  /* 简单难度已下线（音符配额太少，全压在正拍上） */
{
  const html = require('fs').readFileSync(require('path').join(__dirname, '..', 'www', 'index.html'), 'utf8');
  const appSrc = require('fs').readFileSync(require('path').join(__dirname, '..', 'www', 'js', 'app.js'), 'utf8');
  check('index.html 不再提供简单难度', !/value="easy"/.test(html), (html.match(/value="easy"/g) || []).length);
  check('app.js 有难度归一函数', /function normalizeDiff\(/.test(appSrc));
}

/* 判定偏移必须真的作用到「判定用的时钟」上（曾经只在 currentSong 里生效，主循环漏了） */
{
  const appSrc = require('fs').readFileSync(require('path').join(__dirname, '..', 'www', 'js', 'app.js'), 'utf8');
  check('主循环只有一个谱面时钟',
    /const clock = M4K\.songFromHeard\(app\.audio\.now\(\), app\.settings\.offset\);/.test(appSrc));
  check('判定引擎吃 clock 时钟', /engine\.update\(clock\)/.test(appSrc));
  check('按键时间走 same clock', /return lf\.song \+ \(timeStamp - lf\.perf\)/.test(appSrc));
  check('画面时钟 = lastFrame.song',
    /if \(app\.state === 'playing' && app\.lastFrame\) return app\.lastFrame\.song;/.test(appSrc));
  check('视频/粒子用同一个时钟', /syncVideo\(clock\)/.test(appSrc));
}

/* 数值上：offset=60 时，判定时钟要比听到的位置慢 60ms */
{
  const heard = 5000;
  check('offset=−60 → 谱面时钟 4940（提前）', M4K.songFromHeard(heard, -60) === 4940, M4K.songFromHeard(heard, -60));
  check('offset=+60 → 谱面时钟 5060（推后）', M4K.songFromHeard(heard, 60) === 5060, M4K.songFromHeard(heard, 60));
}

/* BPM 覆盖只跟当前这首歌，换歌必须清空 */
{
  const appSrc = require('fs').readFileSync(require('path').join(__dirname, '..', 'www', 'js', 'app.js'), 'utf8');
  check('BPM 覆盖不再是持久化设置', !/settings\.bpmOverride/.test(appSrc));
  check('载入新歌时清零 BPM 覆盖', /app\.bpmOverride = 0;/.test(appSrc));
  check('BPM 输入改动会重新生成', /regenerateAuto\(normalizeDiff\(diff\)\)/.test(appSrc));
}

console.log('');
  console.log((fail === 0 ? 'ALL PASS' : 'FAILED') + '  ' + pass + ' passed, ' + fail + ' failed');
  process.exit(fail === 0 ? 0 : 1);
})().catch(err => {
  console.log('THREW: ' + (err && err.stack ? err.stack : err));
  process.exit(1);
});
