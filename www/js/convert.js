/*
 * convert.js — 把非 4K 谱面（7K/5K/6K…）转成 4K
 *
 * 映射本身不难，难的是映射之后冒出来的三样东西：
 *   1) 同列连打（7 列挤到 4 列，相邻音很容易落同一列）
 *   2) 密度暴增（原本 3~4 键同时按，现在会叠在一起）
 *   3) 长条里夹音（不同源列映射到同一列，短音正好落在长条身体里）
 * 所以流程是：去重 → 限和弦 → 限密度 → 映射（带副列避让）→ 长条整理
 */
(function (root) {
  'use strict';
  const M4K = (root.M4K = root.M4K || {});

  /** 每个源列 → [主列, 备列]；主列冲突时换备列 */
  function buildMap(from, to) {
    const out = [];
    for (let i = 0; i < from; i++) {
      const p = from <= 1 ? 0 : Math.round((i * (to - 1)) / (from - 1));
      let alt;
      if (p === 0) alt = 1;
      else if (p === to - 1) alt = to - 2;
      else alt = i % 2 ? p + 1 : p - 1;
      out.push([p, Math.max(0, Math.min(to - 1, alt))]);
    }
    return out;
  }

  /** 同刻同列的重复音合并（保留长条 / 更长的那个） */
  function dedupe(notes) {
    const out = [];
    const byKey = new Map();
    for (const n of notes) {
      const key = n.col + '@' + Math.round(n.time);
      const prev = byKey.get(key);
      if (!prev) {
        byKey.set(key, n);
        out.push(n);
        continue;
      }
      if (n.isHold && (!prev.isHold || (n.end || 0) > (prev.end || 0))) {
        const idx = out.indexOf(prev);
        if (idx >= 0) out[idx] = n;
        byKey.set(key, n);
      }
    }
    return out;
  }

  /** 密度控制：滑窗内最多 maxPer 个音；超了优先保留长条 */
  function thinDensity(notes, opts) {
    const win = opts.windowMs;
    const maxPer = opts.maxPerWindow;
    const out = [];
    for (let i = 0; i < notes.length; i++) {
      const n = notes[i];
      let count = 0;
      for (let k = out.length - 1; k >= 0; k--) {
        if (n.time - out[k].time > win) break;
        count++;
      }
      if (count < maxPer) {
        out.push(n);
        continue;
      }
      if (!n.isHold) continue;
      // 长条优先：挤掉窗口里最早的非长条
      let dropped = false;
      for (let k = out.length - 1; k >= 0; k--) {
        if (n.time - out[k].time > win) break;
        if (!out[k].isHold) {
          out.splice(k, 1);
          dropped = true;
          break;
        }
      }
      if (dropped) out.push(n);
    }
    return out;
  }

  /** 映射到目标列：同列太近就换备列，都不行就丢 */
  function remap(notes, map, target, minGapMs) {
    const lastAt = new Array(target).fill(-1e9);
    const out = [];
    for (const n of notes) {
      const pair = map[n.col] || [0, 1];
      let c = pair[0];
      if (n.time - lastAt[c] < minGapMs) c = pair[1];
      if (n.time - lastAt[c] < minGapMs) {
        let best = -1;
        let age = -1;
        for (let k = 0; k < target; k++) {
          const a = n.time - lastAt[k];
          if (a > age) {
            age = a;
            best = k;
          }
        }
        c = age >= minGapMs ? best : -1;
      }
      if (c < 0) continue;
      lastAt[c] = n.time;
      out.push({
        col: c,
        time: n.time,
        end: n.isHold ? n.end : null,
        isHold: !!n.isHold,
      });
    }
    return out;
  }

  /**
   * 长条整理（两件事）：
   *   1) 落在长条身体里的音直接丢掉 —— 长条优先，人排谱不会这么写
   *   2) 尾巴离后一个音太近就截断，避免视觉上新音压在长条上
   */
  function fixHolds(notes, marginMs) {
    const margin = marginMs || 90;
    const cols = {};
    for (const n of notes) {
      if (!cols[n.col]) cols[n.col] = [];
      cols[n.col].push(n);
    }
    const kept = [];
    for (const key of Object.keys(cols)) {
      const arr = cols[key].sort((a, b) => a.time - b.time);
      const out = [];

      // ① 尾巴先让出 margin：保证「长条结束 → 下一个音」至少隔 margin，
      //    否则下一个音的头部会压在长条上（这正是肉眼看到的“长条里夹键”）
      for (let i = 0; i < arr.length; i++) {
        const h = arr[i];
        if (!h.isHold || !h.end) {
          out.push(h);
          continue;
        }
        // 找同列下一个「起点在长条里的」音，用它来截断
        let next = null;
        for (let k = i + 1; k < arr.length; k++) {
          if (arr[k].time > h.time + 1) {
            next = arr[k];
            break;
          }
        }
        if (next && h.end > next.time - margin) h.end = next.time - margin;
        out.push(h);
      }

      // ② 太短的长条降级成短键
      for (const h of out) {
        if (!h.isHold || !h.end) continue;
        if (h.end - h.time < 150) {
          h.isHold = false;
          h.end = null;
        }
      }

      // ③ 仍然落在长条身体里的音丢掉（长条优先）
      const cleaned = [];
      for (const n of out) {
        let inside = false;
        for (let k = cleaned.length - 1; k >= 0; k--) {
          const h = cleaned[k];
          if (!h.isHold || !h.end) continue;
          if (h.end <= n.time) break;
          if (n.time < h.end - 1) {
            inside = true;
            break;
          }
        }
        if (!inside) cleaned.push(n);
      }

      kept.push.apply(kept, cleaned);
    }
    kept.sort((a, b) => a.time - b.time || a.col - b.col);
    return kept;
  }

  /**
   * 疏解「长条尾巴后面紧跟着音」：优先把这个音挪到别的空轨道，
   * 所有轨道都占着就保持原样（宁可贴着，也不硬塞/合并）。
   *
   * 「空」的定义：
   *   · 该列在 n.time 附近 minGap 内没有别的音
   *   · 该列没有长条把 n.time 罩住（也不让 n 的长条罩住别人的音）
   */
  function declump(notes, target, opts) {
    const o = opts || {};
    const minGap = o.minGapMs === undefined ? 85 : o.minGapMs;
    const comfort = o.comfortMs === undefined ? 200 : o.comfortMs;

    const cols = [];
    for (let c = 0; c < target; c++) cols.push([]);
    for (const n of notes) {
      if (n.col >= 0 && n.col < target) cols[n.col].push(n);
    }
    for (const arr of cols) arr.sort((a, b) => a.time - b.time);

    function fits(c, n) {
      const arr = cols[c];
      for (let i = 0; i < arr.length; i++) {
        const m = arr[i];
        if (m === n) continue;
        if (m.time > n.time + comfort) break;
        // 起点太近
        if (Math.abs(m.time - n.time) < minGap) return false;
        // 对方是长条，把 n 罩住 / 离得太近
        if (m.isHold && m.end && n.time > m.time - 1 && n.time < m.end + minGap) return false;
        // n 是长条，把对方罩住 / 离得太近
        if (n.isHold && n.end && m.time > n.time - 1 && m.time < n.end + minGap) return false;
      }
      return true;
    }

    const all = notes.slice().sort((a, b) => a.time - b.time || a.col - b.col);
    let moved = 0;
    for (const n of all) {
      const arr = cols[n.col];
      const idx = arr.indexOf(n);
      const prev = idx > 0 ? arr[idx - 1] : null;
      if (!prev || !prev.isHold || !prev.end) continue;
      if (n.time - prev.end >= comfort) continue;   // 不挤，不用动

      // 从最近的列开始试
      let best = -1;
      let bestScore = Infinity;
      for (let c = 0; c < target; c++) {
        if (c === n.col) continue;
        if (!fits(c, n)) continue;
        const score = Math.abs(c - n.col);
        if (score < bestScore) { bestScore = score; best = c; }
      }
      if (best < 0) continue;   // 全满：保持原样

      // 执行移动
      arr.splice(idx, 1);
      n.col = best;
      const dst = cols[best];
      let k = dst.length;
      while (k > 0 && dst[k - 1].time > n.time) k--;
      dst.splice(k, 0, n);
      moved++;
    }
    if (moved) notes.sort((a, b) => a.time - b.time || a.col - b.col);
    return notes;
  }

  /**
   * @param {Object} chart parseOsu 出来的谱面
   * @param {Object} opts {targetKeys, maxChord, windowMs, maxPerWindow, minGapMs}
   * @returns {Object} 新谱面（keyCount = 目标键数）
   */
  function convert(chart, opts) {
    const o = Object.assign({
      targetKeys: 4,
      maxChord: 2,
      windowMs: 200,
      maxPerWindow: 4,
      minGapMs: 85,
    }, opts || {});

    const target = Math.max(2, Math.min(10, (o.targetKeys | 0) || 4));
    const notes = ((chart && chart.notes) || []).map(function (n) {
      return { col: n.col, time: n.time, end: n.end, isHold: !!n.isHold };
    }).sort(function (a, b) { return a.time - b.time || a.col - b.col; });

    // 本来就是目标键数：原样返回
    if (!notes.length || chart.keyCount === target) {
      const copy = Object.assign({}, chart, { keyCount: target, notes: notes });
      copy.meta = Object.assign({}, chart.meta || {});
      copy._converted4k = chart.keyCount !== target;
      return copy;
    }

    // ① 同刻同列去重
    let work = dedupe(notes);

    // ② 每次同时按的键数上限
    const byTime = new Map();
    for (const n of work) {
      const k = Math.round(n.time);
      if (!byTime.has(k)) byTime.set(k, []);
      byTime.get(k).push(n);
    }
    work = [];
    for (const arr of byTime.values()) {
      arr.sort(function (a, b) {
        return ((b.isHold ? 1 : 0) - (a.isHold ? 1 : 0)) || (a.col - b.col);
      });
      work.push.apply(work, arr.slice(0, o.maxChord));
    }
    work.sort(function (a, b) { return a.time - b.time || a.col - b.col; });

    // ③ 密度上限
    work = thinDensity(work, o);

    // ④ 映射 + 同列避让
    const map = buildMap(chart.keyCount, target);
    let out = remap(work, map, target, o.minGapMs);

    // ⑤ 长条整理
    // ⑤ 长条整理
    out = fixHolds(out, o.holdMarginMs);

    // ⑥ 长条尾巴后面的音：能挪到别的列就挪（全满就保持贴着）
    out = declump(out, target, o);
    out = fixHolds(out, o.holdMarginMs);   // 挪完再收一次尾，确保没有新增夹音

    const copy = Object.assign({}, chart, { keyCount: target, notes: out });
    copy.meta = Object.assign({}, chart.meta || {});
    const ver = chart.meta && chart.meta.version ? chart.meta.version + ' ' : '';
    copy.meta.version = ver + '[' + target + 'K]';
    copy._converted4k = true;
    copy._sourceKeys = chart.keyCount;
    return copy;
  }

  M4K.CONVERT = { convert: convert, buildMap: buildMap, fixHolds: fixHolds, declump: declump };
})(typeof globalThis !== 'undefined' ? globalThis : this);
