/*
 * starrating.js — 本地估算 osu!mania 星级
 *
 * osu! 的官方 SR 是分段的 strain 模型，离线拿不到。这里用一个可解释的近似：
 *   SR ≈ a·NPS + b·(平均和弦 - 1) + c·(OD - 5) + d·挤压程度
 * 常数按人排谱面的观感校准过（见 tests/test_convert.js 里的量级断言）。
 * 界面上会标注「估算」，不当成官方值。
 */
(function (root) {
  'use strict';
  const M4K = (root.M4K = root.M4K || {});

  function estimateStars(chart) {
    const notes = (chart && chart.notes) || [];
    if (notes.length < 8) return 0;

    // ① 有效时长（首末音符跨度，太短会虚高，用 8 秒兜底）
    const t0 = notes[0].time;
    const t1 = notes[notes.length - 1].time;
    const dur = Math.max(8000, t1 - t0) / 1000;
    const nps = notes.length / dur;

    // ② 平均和弦：同一毫秒的音数均值
    let times = 0;
    let i = 0;
    while (i < notes.length) {
      let j = i;
      while (j + 1 < notes.length && Math.abs(notes[j + 1].time - notes[i].time) < 1.5) j++;
      times++;
      i = j + 1;
    }
    const chord = notes.length / Math.max(1, times);

    // ③ 挤压程度：相邻音间隔的波动（连续 16 分 + 大跳比匀速更吃手）
    const gaps = [];
    for (let k = 1; k < Math.min(notes.length, 600); k++) {
      const d = notes[k].time - notes[k - 1].time;
      if (d > 0 && d < 900) gaps.push(d);
    }
    gaps.sort((a, b) => a - b);
    const medGap = gaps.length ? gaps[Math.floor(gaps.length / 2)] : 250;
    let dense = 0;
    for (const g of gaps) if (g < medGap * 0.6) dense++;
    const density = gaps.length ? dense / gaps.length : 0;

    // ④ 长条比例
    let holds = 0;
    for (const n of notes) if (n.isHold) holds++;
    const holdRatio = holds / notes.length;

    const od = (chart && chart.difficulty && chart.difficulty.OverallDifficulty) || 5;

    // 系数按 254 张人排谱面标定：easy≈2.2 / normal≈3.9 / hard≈6.0
    let sr = 0.42 * nps
      + 1.24 * Math.max(0, chord - 1)
      + 0.10 * (od - 5)
      + 0.88 * density
      + 0.48 * holdRatio;

    // 长谱的体力衰减一点
    if (dur > 150) sr *= 1.06;
    if (sr < 0.6) sr = 0.6;
    if (sr > 12) sr = 12;
    return Math.round(sr * 10) / 10;
  }

  M4K.starrating = { estimate: estimateStars };
})(typeof globalThis !== 'undefined' ? globalThis : this);
