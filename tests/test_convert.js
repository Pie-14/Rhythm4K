/*
 * test_convert.js — 7K→4K 转换的回归测试
 */
const path = require('path');
const root = path.join(__dirname, '..');
const fs = require('fs');

globalThis.window = globalThis;
eval(fs.readFileSync(path.join(root, 'www/js/convert.js'), 'utf8'));

let pass = 0, fail = 0;
function check(name, cond, info) {
  if (cond) { pass++; console.log('  ok  ' + name); }
  else { fail++; console.log('FAIL  ' + name + (info === undefined ? '' : '  → ' + JSON.stringify(info))); }
}

/* 造一张 7K 谱：四分区各列 + 和弦 + 长条 */
function make7k() {
  const notes = [];
  let t = 1000;
  for (let i = 0; i < 240; i++) {
    const col = i % 7;
    const hold = i % 23 === 0;
    notes.push({ col, time: t, end: hold ? t + 400 : null, isHold: hold });
    if (i % 4 === 0) notes.push({ col: (col + 3) % 7, time: t, end: null, isHold: false });
    if (i % 17 === 0) notes.push({ col: (col + 5) % 7, time: t, end: null, isHold: false });
    t += 60 + (i % 5) * 20;
  }
  return {
    keyCount: 7,
    notes,
    meta: { title: 'Test', version: 'Insane' },
    difficulty: { OverallDifficulty: 8 },
    timing: [{ time: 0, beatLength: 300 }],
  };
}

console.log('=== 7K → 4K ===');
const chart = make7k();
const out = window.M4K.CONVERT.convert(chart, { targetKeys: 4 });

check('输出是 4K', out.keyCount === 4, out.keyCount);
check('还有音符', out.notes.length > 20, out.notes.length);
check('列都在 0~3', out.notes.every(n => n.col >= 0 && n.col <= 3),
  out.notes.filter(n => n.col < 0 || n.col > 3).slice(0, 3));
check('还原标记', out._converted4k === true && out._sourceKeys === 7, [out._converted4k, out._sourceKeys]);
check('难度名带 [4K]', /\[4K\]/.test(out.meta.version), out.meta.version);

/* 同刻同列不能重复 */
const seen = new Set();
let dup = 0;
for (const n of out.notes) {
  const k = n.col + '@' + Math.round(n.time);
  if (seen.has(k)) dup++;
  seen.add(k);
}
check('同刻同列不重复', dup === 0, dup);

/* 同列不能挨太近 */
let jack = 0;
for (let c = 0; c < 4; c++) {
  const arr = out.notes.filter(n => n.col === c).sort((a, b) => a.time - b.time);
  for (let i = 1; i < arr.length; i++) if (arr[i].time - arr[i - 1].time < 85) jack++;
}
check('同列间隔 ≥85ms', jack === 0, jack);

/* 同时按的键数不超过 2 */
const byT = new Map();
for (const n of out.notes) {
  const k = Math.round(n.time);
  byT.set(k, (byT.get(k) || 0) + 1);
}
const maxChord = Math.max.apply(null, [...byT.values()]);
check('和弦最多 2 键', maxChord <= 2, maxChord);

/* 长条不重叠 */
let overlap = 0;
for (let c = 0; c < 4; c++) {
  const arr = out.notes.filter(n => n.col === c).sort((a, b) => a.time - b.time);
  for (let i = 0; i < arr.length - 1; i++) {
    if (arr[i].isHold && arr[i].end && arr[i].end > arr[i + 1].time) overlap++;
  }
}
check('长条不与后音重叠', overlap === 0, overlap);

/* 音符数量不应该暴涨 */
check('音符数没暴增', out.notes.length <= chart.notes.length, [chart.notes.length, out.notes.length]);
check('保留了长条', out.notes.some(n => n.isHold), out.notes.filter(n => n.isHold).length);

/* 4K 进 4K 应该原样返回 */
const four = window.M4K.CONVERT.convert({
  keyCount: 4,
  notes: [{ col: 0, time: 0, end: null, isHold: false }, { col: 1, time: 100, end: null, isHold: false }],
  meta: {}, timing: [],
}, { targetKeys: 4 });
check('4K 输入原样返回', four.notes.length === 2 && four._converted4k === false, four.notes.length);

/* 5K / 6K 也能转 */
for (const k of [5, 6, 8]) {
  const src = { keyCount: k, notes: [], meta: {}, timing: [] };
  for (let i = 0; i < 60; i++) src.notes.push({ col: i % k, time: i * 100, end: null, isHold: false });
  const r = window.M4K.CONVERT.convert(src, { targetKeys: 4 });
  check(k + 'K 也能转成 4 列', r.keyCount === 4 && r.notes.every(n => n.col >= 0 && n.col <= 3), r.notes.length);
}


/* 长条里不能夹音（含长条套长条） */
{
  const src = { keyCount: 7, meta: {}, timing: [], difficulty: {}, notes: [] };
  // 一条 2 秒长条 + 其他列在同窗口不断出音
  src.notes.push({ col: 0, time: 1000, end: 3000, isHold: true });
  for (let t = 1100; t < 3000; t += 100) {
    src.notes.push({ col: 1, time: t, end: null, isHold: false });
    src.notes.push({ col: 6, time: t + 50, end: null, isHold: false });
  }
  src.notes.sort((a, b) => a.time - b.time);
  const r2 = window.M4K.CONVERT.convert(src, { targetKeys: 4 });
  let inside = 0;
  for (let c = 0; c < 4; c++) {
    const arr = r2.notes.filter(n => n.col === c).sort((a, b) => a.time - b.time);
    for (let i2 = 0; i2 < arr.length; i2++) {
      const h = arr[i2];
      if (!h.isHold || !h.end) continue;
      for (let j = i2 + 1; j < arr.length && arr[j].time < h.end; j++) inside++;
    }
  }
  check('长条里不夹任何音', inside === 0, inside);
}

/* ---------------- 长条尾巴留白 ---------------- */
{
  let bad = 0;
  for (let k = 0; k < 200; k++) {
    const base = 1000 + k * 500;
    const notes = [
      { col: 0, time: base, end: null, isHold: false },
      { col: 0, time: base + 100, end: base + 400, isHold: true },
      { col: 0, time: base + 400, end: null, isHold: false },
      { col: 1, time: base + 700, end: base + 1300, isHold: true },
      { col: 1, time: base + 1200, end: null, isHold: false },
    ];
    const out = globalThis.M4K.CONVERT.fixHolds(notes, 90);
    const byCol = {};
    for (const n of out) (byCol[n.col] = byCol[n.col] || []).push(n);
    for (const key of Object.keys(byCol)) {
      const arr = byCol[key].sort((a, b) => a.time - b.time);
      for (let i = 0; i < arr.length; i++) {
        const n = arr[i];
        if (!n.isHold || !n.end) continue;
        const next = arr[i + 1];
        if (next && next.time - n.end < 90) bad++;
        for (let x = i + 1; x < arr.length; x++) {
          if (arr[x].time > n.time && arr[x].time < n.end) bad++;
        }
      }
    }
  }
  check('长条尾巴必须让出 margin（≥90ms）', bad === 0, bad);
}

/* ---------------- 长条尾巴后面的音：能挪列就挪 ---------------- */
{
  // 有空列 → 应该挪走
  const g1 = [
    { col: 0, time: 1000, end: 1600, isHold: true },
    { col: 0, time: 1690, end: null, isHold: false },
    { col: 3, time: 5000, end: null, isHold: false },
  ];
  const r1 = M4K.CONVERT.declump(g1, 4, {});
  const moved1 = r1.find(n => n.time === 1690);
  check('贴尾音会挪到空列', moved1.col !== 0, moved1.col);

  // 全列都忙 → 保持原样
  const g2 = [
    { col: 0, time: 1000, end: 1600, isHold: true },
    { col: 0, time: 1690, end: null, isHold: false },
    { col: 1, time: 1690, end: null, isHold: false },
    { col: 2, time: 1700, end: null, isHold: false },
    { col: 3, time: 1680, end: null, isHold: false },
  ];
  const r2 = M4K.CONVERT.declump(g2, 4, {});
  const keep = r2.find(n => n.time === 1690 && n.col === 0);
  check('全列占满时保持原样', !!keep);

  // 挪过去不能造成同列重叠
  let bad = 0;
  for (const key of Object.keys({ 0: 1, 1: 1, 2: 1, 3: 1 })) {
    const arr = r1.filter(n => n.col === Number(key)).sort((a, b) => a.time - b.time);
    for (let i = 0; i < arr.length - 1; i++) {
      if (arr[i + 1].time - arr[i].time < 85) bad++;
    }
  }
  check('挪完没有同列贴太近', bad === 0, bad);
}


console.log('');
console.log((fail === 0 ? 'ALL PASS' : 'FAILED') + '  ' + pass + ' passed, ' + fail + ' failed');
process.exit(fail === 0 ? 0 : 1);
