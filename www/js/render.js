  /** HSL(0..1) → css rgb() */
  function hslToRgb(h, s, l) {
    const a = s * Math.min(l, 1 - l);
    const f = function (n) {
      const k = (n + h * 12) % 12;
      return l - a * Math.max(-1, Math.min(k - 3, Math.min(9 - k, 1)));
    };
    return 'rgb(' + Math.round(f(0) * 255) + ',' + Math.round(f(8) * 255) + ',' + Math.round(f(4) * 255) + ')';
  }

  /** HSL → [r,g,b] 分量，供 RGB 色差使用 */
  function hslToRgbParts(h, s, l) {
    const a = s * Math.min(l, 1 - l);
    const f = function (n) {
      const k = (n + h * 12) % 12;
      return Math.round((l - a * Math.max(-1, Math.min(k - 3, Math.min(9 - k, 1)))) * 255);
    };
    return [f(0), f(8), f(4)];
  }

/*
 * render.js — osu!lazer (Argon) 风格绘制
 *
 * 版式：
 *   背景   : .osz 里的背景图/视频，按 osu 的做法压暗
 *   轨道   : 每列一个色相（黄→橙→品红→紫），竖向渐变半透明叠在背景上
 *   音符   : 圆角彩色块 + 白色底条 + 向下箭头
 *   判定线 : 每列一条白色受体条
 *   按键区 : 底部彩色圆角块 + 三个圆点，按下时变亮
 *   左上   : 分数 + 连击面板
 *   右上   : 准确率
 *   底部   : 进度条 + 两侧时间
 *   中央   : 判定文字（字距拉开）
 */
(function (root) {
  'use strict';
  const M4K = (root.M4K = root.M4K || {});

  const W = 1920;
  const H = 1080;

  const JUDGE_Y = 900;
  const KEY_BAR_H = 96;
  const STAGE_BOTTOM = JUDGE_Y + KEY_BAR_H; // 996
  const NOTE_H = 48; // 仅作 4K 的参考值；实际尺寸在 layout() 里按轨道宽度算
  const LANE_R = 7;   // 轨道上下圆角

  /** #RRGGBB + alpha → rgba() */
  function hexA(hex, a) {
    const h = String(hex).replace('#', '');
    const r = parseInt(h.substr(0, 2), 16);
    const g = parseInt(h.substr(2, 2), 16);
    const b = parseInt(h.substr(4, 2), 16);
    return 'rgba(' + r + ',' + g + ',' + b + ',' + a + ')';
  }

  const MONO = 'Consolas, "Cascadia Mono", "Courier New", monospace';
  const UI = '"Segoe UI", "Microsoft YaHei", sans-serif';

  // 每列的色相（对应 lazer Argon 皮肤那种 黄→橙→品红→紫 的扫色）
  // 三圆点的颜色：按 lazer 截图逐列采样（第 1 列是柠檬黄）
const DOT_COLORS = ['#F8F848', '#F89818', '#F84088', '#F858F8'];
  // 按下时的键区本色（lazer 实测采样）
// 按下色：用 HSL 写，饱和度拉满，亮度压住（不发灰也不过曝）
  const PRESS_COLORS = ['hsl(52,95%,46%)', 'hsl(28,95%,46%)', 'hsl(340,92%,50%)', 'hsl(295,90%,54%)'];
  // 音符本色（实测高饱和，不用 hsl 推，避免发灰）
  const NOTE_COLORS = ['#FFD400', '#FE7501', '#F8357A', '#DD41FD'];

  const HUES = {
    4: [27, 14, 341, 309],
    5: [52, 34, 8, 336, 300],
    6: [52, 34, 12, 344, 320, 292],
    7: [54, 38, 18, 352, 326, 300, 280],
  };

  class Renderer {
    constructor(canvas) {
      this.canvas = canvas;
      this.ctx = canvas.getContext('2d', { alpha: false });
      this.keyCount = 4;
      this.orientation = 'landscape'; // landscape 1920×1080 / portrait 1080×1920
      this.W = W;
      this.H = H;
      this.songTime = 0;
      this.audioTime = 0;
      this._hasAudioTime = false;
      this.pxPerMs = 1.3;
      this.judgeFx = null;
      this.comboPunch = 0;
      this.hits = [];
      this.scale = 1;
      this.ox = 0;
      this.oy = 0;
      this.skin = 'classic';        // 只保留 lazer 版式（像素背景已下线）
      this.particlesOn = true;      // 粒子层（原 void 的效果；像素背景下线）
      this.particles = [];
      this.hueT = 0;
      this._pDirty = true;
      this.bursts = [];          // 小节开头的喷发粒子
      this._lastBar = -1;
      this._bgCanvas = null;
      this.layout();
      this.resize();
    }

    /* ---------------- 布局 ---------------- */
    layout() {
      const k = this.keyCount;
      const portrait = this.orientation === 'portrait';

      // 竖屏（手机）：轨道宽一些好点，判定线上移到 78% 处，
      // 下面这段就是大拇指区域
      // 列宽按 lazer 实测：4 列总宽约 384 设备像素（16:10 下）→ 逻辑 84
      this.laneW = portrait ? 150 : (k <= 4 ? 84 : k <= 7 ? 72 : 62);
      this.gap = portrait ? 6 : 4;
      this.fieldW = k * this.laneW + (k - 1) * this.gap;
      this.fieldX = Math.round((this.W - this.fieldW) / 2);
      this.judgeY = portrait ? Math.round(this.H * 0.78) : JUDGE_Y;
      // 轨道上下留白：顶部留空、底部留空（不压进度条）
      this.laneTop = Math.round(this.H * 0.028);
      this.laneBottom = this.H - Math.round(this.H * 0.022);
      this.stageBottom = this.H; // 轨道一直延伸到底部
      this.keyBarTop = this.judgeY;
      this.padMaxH = portrait ? 300 : 0; // 竖屏按钮限高，贴底
      // 音符尺寸跟着轨道宽度算：更高、更窄（原来 30 高 / 全宽太扁太宽）
this.noteH = Math.round(this.laneW * 0.42) + Math.round(this.laneW * 0.041);   // = 灰框可见高度
this.noteInset = 0; // 音符与轨道同宽
      this.hues = this._hues();

      const ctx = this.ctx;
      this.bgGrad = ctx.createLinearGradient(0, 0, 0, this.H);
      this.bgGrad.addColorStop(0, '#0c1424');
      this.bgGrad.addColorStop(0.55, '#121c31');
      this.bgGrad.addColorStop(1, '#1a2743');

      this.topFade = ctx.createLinearGradient(0, 0, 0, 220);
      this.topFade.addColorStop(0, 'rgba(4,6,10,0.8)');
      this.topFade.addColorStop(1, 'rgba(4,6,10,0)');

      // 默认背景的两团光：左上冷蓝 + 右下偏紫，给纯色背景一点纵深
      this.glowA = ctx.createRadialGradient(
        this.W * 0.16, this.H * 0.10, 0,
        this.W * 0.16, this.H * 0.10, Math.max(this.W, this.H) * 0.46);
      this.glowA.addColorStop(0, 'rgba(60,170,255,0.40)');
      this.glowA.addColorStop(0.55, 'rgba(78,140,255,0.11)');
      this.glowA.addColorStop(1, 'rgba(78,140,255,0)');

      this.glowB = ctx.createRadialGradient(
        this.W * 0.88, this.H * 0.86, 0,
        this.W * 0.88, this.H * 0.86, Math.max(this.W, this.H) * 0.44);
      this.glowB.addColorStop(0, 'rgba(160,90,255,0.34)');
      this.glowB.addColorStop(0.6, 'rgba(150,96,255,0.09)');
      this.glowB.addColorStop(1, 'rgba(150,96,255,0)');

      // 第三团暖色，和蓝紫拉开色相，背景才不会一片冷
      this.glowC = ctx.createRadialGradient(
        this.W * 0.52, this.H * 0.72, 0,
        this.W * 0.52, this.H * 0.72, Math.max(this.W, this.H) * 0.40);
      this.glowC.addColorStop(0, 'rgba(255,120,90,0.30)');
      this.glowC.addColorStop(0.6, 'rgba(255,120,90,0.09)');
      this.glowC.addColorStop(1, 'rgba(255,120,90,0)');

      // 缓慢上下浮动的一条光带，让背景「动」起来
      this.bandGrad = ctx.createLinearGradient(0, 0, 0, this.H * 0.55);
      this.bandGrad.addColorStop(0, 'rgba(90,150,255,0)');
      this.bandGrad.addColorStop(0.5, 'rgba(90,150,255,0.075)');
      this.bandGrad.addColorStop(1, 'rgba(90,150,255,0)');

      // 判定线下方的一抹底色，让按键区有「落地」的感觉
      this.floorGlow = ctx.createLinearGradient(0, this.judgeY - this.noteH * 2, 0, this.H);
      this.floorGlow.addColorStop(0, 'rgba(70,110,190,0)');
      this.floorGlow.addColorStop(1, 'rgba(70,110,190,0.10)');

      this.vignette = ctx.createRadialGradient(this.W / 2, this.H * 0.5, this.H * 0.3, this.W / 2, this.H * 0.5, this.H * 0.98);
      this.vignette.addColorStop(0, 'rgba(0,0,0,0)');
      this.vignette.addColorStop(1, 'rgba(0,0,0,0.5)');

      // 每列的竖向渐变（上淡下浓，像 lazer 那样越靠按键区越明显）
      this.laneGrads = [];
      for (let i = 0; i < k; i++) {
        const g = ctx.createLinearGradient(0, 0, 0, this.stageBottom);
        g.addColorStop(0, 'hsla(' + this.hues[i] + ', 72%, 48%, 0.22)');
        g.addColorStop(0.65, 'hsla(' + this.hues[i] + ', 72%, 48%, 0.34)');
        g.addColorStop(1, 'hsla(' + this.hues[i] + ', 76%, 50%, 0.50)');
        this.laneGrads.push(g);
      }
    }

    /** 切换横竖屏：重算布局并重新适配画布 */
    setOrientation(mode) {
      const next = mode === 'portrait' ? 'portrait' : 'landscape';
      if (this.orientation === next) return;
      this.orientation = next;
      if (next === 'portrait') {
        this.W = 1080;
        this.H = 1920;
      } else {
        this.W = W;
        this.H = H;
      }
      this.layout();
      this.resize();
    }

    /** 指针坐标（clientX/clientY）→ 逻辑坐标 */
    logicalPoint(clientX, clientY) {
      const rect = this.canvas.getBoundingClientRect();
      if (!rect.width || !rect.height) return { x: -1, y: -1 };
      const bx = (clientX - rect.left) * (this.canvas.width / rect.width);
      const by = (clientY - rect.top) * (this.canvas.height / rect.height);
      return { x: (bx - this.ox) / this.scale, y: (by - this.oy) / this.scale };
    }

    /** 逻辑坐标落在哪条轨道；整条竖条都算（不限底部按键区） */
    laneAt(x, y) {
      if (x < this.fieldX || x >= this.fieldX + this.fieldW) return -1;
      if (y < 0 || y > this.stageBottom) return -1;
      const i = Math.floor((x - this.fieldX) / (this.laneW + this.gap));
      if (i < 0 || i >= this.keyCount) return -1;
      return i;
    }

    _hues() {
      const k = this.keyCount;
      if (HUES[k]) return HUES[k].slice();
      const out = [];
      for (let i = 0; i < k; i++) out.push(Math.round(46 - (i * 250) / Math.max(1, k - 1)));
      return out;
    }

    setChart(chart) {
      this.chart = chart;
      this.keyCount = chart && chart.keyCount ? chart.keyCount : 4;
      this.layout();
      this._lastBar = -1;   // 换歌/重试后重新计小节，第一拍才会喷
    }

    resize() {
      const dpr = Math.min(root.devicePixelRatio || 1, 2);
      const w = Math.max(1, Math.round(this.canvas.clientWidth * dpr));
      const h = Math.max(1, Math.round(this.canvas.clientHeight * dpr));
      if (this.canvas.width !== w) this.canvas.width = w;
      if (this.canvas.height !== h) this.canvas.height = h;
      // cover：铺满屏幕（16:9 以外的比例会裁掉两侧/上下，而不是留黑边）
      this.scale = Math.max(w / this.W, h / this.H);
      this.ox = Math.round((w - this.W * this.scale) / 2);
      this.oy = Math.round((h - this.H * this.scale) / 2);
      // 逻辑坐标里被裁掉的部分（用于把 HUD 贴到真实屏幕边缘）
      this.cropX = Math.max(0, (this.W * this.scale - w) / 2 / this.scale);
      this.cropY = Math.max(0, (this.H * this.scale - h) / 2 / this.scale);
    }

    /* ---------------- 状态 ---------------- */
    reset() {
      this.judgeFx = null;
      this.comboPunch = 0;
      this.hits = [];
      this._lastBar = -1;
    }

    flash(judgement, col) {
      if (!judgement) return;
      this.judgeFx = { j: judgement, t0: performance.now() };
      if (judgement.key !== 'miss') {
        this.comboPunch = 1;
        if (typeof col === 'number' && col >= 0) {
          this.hitFlash = this.hitFlash || {};
          this.hitFlash[col] = performance.now();
        }
      }
    }

    addHit(delta, judgement) {
      this.hits.push({ delta: delta, color: judgement ? judgement.color : '#ffffff' });
      if (this.hits.length > 48) this.hits.shift();
    }

    /* ---------------- 主绘制 ---------------- */
    draw(state) {
      // 背景动画用的时间（暂停时也继续走，画面不至于完全静止）
      const nowMs = (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now();
      this._bgDt = this._lastNow ? Math.min(0.1, (nowMs - this._lastNow) / 1000) : 0.016;
      if (this._lastNow) this.bgT = (this.bgT || 0) + this._bgDt;
      else this.bgT = 0;
      this._lastNow = nowMs;
      const ctx = this.ctx;
      const now = performance.now();
      this.songTime = state.songTime || 0;
      // 喷发粒子跟的是「音频时钟」，不跟判定偏移——否则调判定会带着特效一起漂
      this._hasAudioTime = (typeof state.audioTime === 'number');
      this.audioTime = this._hasAudioTime ? state.audioTime : this.songTime;
      this.pxPerMs = (this.judgeY + 70) / Math.max(120, state.scrollMs || 700);

      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.fillStyle = '#04060a';
      ctx.fillRect(0, 0, this.canvas.width, this.canvas.height);
      ctx.setTransform(this.scale, 0, 0, this.scale, this.ox, this.oy);

      this._drawBackground(ctx, state);
      // 粒子层叠在背景之上、轨道之下（原 void 风格的效果，像素底不要）
      if (this.particlesOn) {
        this._stepParticles(this._bgDt || 0.016);
        this._drawParticles(ctx);
      }
      // 只有真的在玩（有 engine）才画轨道；菜单/设置页不提前露出轨道
      const engine = state.engine;
      if (engine) {
        this._drawLanes(ctx, state.keysDown || []);
        this._drawKeyPads(ctx, state.keysDown || []);
        this._drawReceptors(ctx, state.keysDown || []);
        this._drawNotes(ctx, engine);
      }

      if (engine) this._drawHud(ctx, engine, state, now);
      this._drawHitError(ctx);
    }

    /* ---------------- 虚空粒子皮肤 ---------------- */

    _resetParticle(p) {
      p.z = 0.35 + Math.random() * 0.65;          // 深度：1 = 最近
      const ang = Math.random() * Math.PI * 2;
      const spd = (120 + Math.random() * 380) * p.z;   // 更快
      p.vx = Math.cos(ang) * spd;
      p.vy = Math.sin(ang) * spd;
      p.size = Math.round(6 + p.z * 12);          // 6~18px
      const r = Math.random();
      p.kind = r < 0.55 ? 'diamond' : r < 0.75 ? 'square' : r < 0.92 ? 'dot' : 'hollow';
      p.life = 0.30 + Math.random() * 0.30;
      p.age = 0;
      p.jit = (Math.random() - 0.5) * 0.24;
      p.bright = 0.6 + Math.random() * 0.4;
      p.x = Math.random() * this.W;
      p.y = Math.random() * this.H;
      for (let k = 0; k < 4 && this._inField(p.x, p.y); k++) {
        p.x = Math.random() * this.W;
        p.y = Math.random() * this.H;
      }
      return p;
    }

    /** 轨道区域：粒子不画在这里，免得透过半透明轨道干扰读谱 */
    _inField(x, y) {
      const m = 50;
      return x > this.fieldX - m && x < this.fieldX + this.fieldW + m &&
             y > this.judgeY - this.H && y < this.judgeY + 300;
    }

    /** 目标粒子数：看当前时刻前后 1.5 秒的音符密度 */
    _targetParticleCount() {
      const notes = this.chart && this.chart.notes;
      if (!notes || !notes.length) return 8;
      const t = this.songTime;
      let n = 0;
      for (let i = 0; i < notes.length; i++) {
        const dch = notes[i].time - t;
        if (dch > 2500) break;
        if (dch >= -2500) n++;
      }
      const nps = n / 5;
      const k = Math.max(0, Math.min(1, (nps - 1.0) / 7.0));
      return Math.round(8 + k * 27);             // 8 ~ 35
    }

    _stepParticles(dt) {
      const want = this._targetParticleCount();
      while (this.particles.length < want) {
        const np = {};
        this._resetParticle(np);
        np.age = Math.random() * np.life;
        this.particles.push(np);
      }
      if (this.particles.length > want) this.particles.length = want;

      this.hueT += dt;
      const W = this.W, H = this.H;
      for (let i = 0; i < this.particles.length; i++) {
        const p = this.particles[i];
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.age += dt;
        const out = p.x < -60 || p.x > W + 60 || p.y < -60 || p.y > H + 60;
        if (p.age >= p.life || out) this._resetParticle(p);
      }

      // 小节开头：从轨道两侧向外喷
      this._checkBarBurst();
      for (let i = this.bursts.length - 1; i >= 0; i--) {
        const b = this.bursts[i];
        b.x += b.vx * dt;
        b.y += b.vy * dt;
        b.vx *= 0.997;
        b.vy *= 0.997;
        b.age += dt;
        if (b.age >= b.life) this.bursts.splice(i, 1);
      }
    }

    /** 每过一个小节就喷一次 */
    /** 小节起点（毫秒）：grid 原点 + downbeat × 一拍 */
    barOriginMs() {
      const c = this.chart;
      const notes = c && c.notes;
      const auto = (c && c.auto) || {};
      let bpm = auto.bpm || c.bpm || 120;
      if (!(bpm > 30 && bpm < 400)) bpm = 120;
      const beatMs = 60000 / bpm;
      let grid0 = null;
      if (typeof auto.offset === 'number') grid0 = auto.offset;
      else if (c && c.timing && c.timing[0] && typeof c.timing[0].time === 'number') grid0 = c.timing[0].time;
      else if (c && typeof c.offset === 'number') grid0 = c.offset;
      if (grid0 === null) grid0 = (notes && notes.length) ? notes[0].time : 0;
      const phase = Math.max(0, Math.min(3, Math.round(auto.downbeat || 0)));
      return { origin: grid0 + phase * beatMs, beatMs: beatMs };
    }

    _checkBarBurst() {
      const notes = this.chart && this.chart.notes;
      if (!notes || !notes.length) return;
      const info = this.barOriginMs();
      const barMs = info.beatMs * 4;
      const nowT = this._hasAudioTime ? this.audioTime : this.songTime;
      const bar = Math.floor((nowT - info.origin) / barMs);
      if (bar === this._lastBar) return;
      this._lastBar = bar;
      if (bar < 0) return;
      this._spawnBurst();
    }

    _spawnBurst() {
      const left = this.fieldX, right = this.fieldX + this.fieldW;
      const n = 7;
      for (let side = 0; side < 2; side++) {
        for (let i = 0; i < n; i++) {
          const b = {};
          this._resetParticle(b);
          b.x = (side ? right : left) + (side ? 6 : -6) + (Math.random() - 0.5) * 16;
          b.y = this.judgeY - 40 - Math.random() * 620;
          const dir = side ? 1 : -1;
          const spd = 420 + Math.random() * 520;   // 飞得更远
          b.vx = dir * spd;
          b.vy = (Math.random() - 0.5) * 420;   // 扇形散开
          b.life = 0.55 + Math.random() * 0.45;
          b.age = 0;
          b.white = true;          // 白色：和背景粒子区分开
          this.bursts.push(b);
        }
      }
    }

    /** 粒子不透明度：喷发（白色）出生即最亮、随后淡出；背景粒子中段最亮 */
    _particleAlpha(p) {
      const k = p.life > 0 ? p.age / p.life : 1;
      const fade = p.white ? (1 - k) : (1 - Math.abs(k - 0.5) * 1.5);
      return Math.max(0, Math.min(1, fade)) * 0.9;
    }

    _drawParticles(ctx) {
      const base = (this.hueT * 0.05) % 1;
      ctx.globalCompositeOperation = 'lighter';
      const list = this.particles.concat(this.bursts);
      for (let i = 0; i < list.length; i++) {
        const p = list[i];
      const a = this._particleAlpha(p);
        if (a <= 0.02) continue;
        const x = Math.round(p.x / 4) * 4;
        const y = Math.round(p.y / 4) * 4;
        if (this._inField(x, y)) continue;
        const h = ((base + p.jit) % 1 + 1) % 1;
const c = p.white ? [255, 255, 255] : hslToRgbParts(h, 0.92, 0.34 + 0.42 * p.bright);
        ctx.globalAlpha = a;
        // 拖尾：沿速度方向再画 2 节，越远越淡（景深速度感）
        const tailN = p.z > 0.7 ? 3 : p.z > 0.5 ? 2 : 1;
        for (let t = tailN; t >= 1; t--) {
          const tx = Math.round((p.x - p.vx * 0.012 * t) / 4) * 4;
          const ty = Math.round((p.y - p.vy * 0.012 * t) / 4) * 4;
          if (this._inField(tx, ty)) continue;
          if ((tx + ty) % 8 !== 0 && t > 1) continue;   // 抖动的点阵尾巴
          this._blitParticle(ctx, tx, ty, p, c, a * (1 - t / (tailN + 1)) * 0.5);
        }
        this._blitParticle(ctx, x, y, p, c, a);
      }
      ctx.globalCompositeOperation = 'source-over';
      ctx.globalAlpha = 1;
    }

    /** 画一颗（含 RGB 三通道错位，形成色差） */
    _blitParticle(ctx, x, y, p, c, alpha) {
      const s = p.size;
      const off = p.white ? 1 : (p.z > 0.6 ? 4 : 2);
      const parts = [[c[0], 0, 0, -off], [0, c[1], 0, 0], [0, 0, c[2], off]];
      for (let k = 0; k < 3; k++) {
        const q = parts[k];
        if (q[0] === 0 && q[1] === 0 && q[2] === 0) continue;
        ctx.fillStyle = 'rgb(' + q[0] + ',' + q[1] + ',' + q[2] + ')';
        ctx.globalAlpha = alpha;
        this._particleShape(ctx, x + q[3], y, s, p.kind);
      }
    }

    _particleShape(ctx, x, y, s, kind) {
      if (kind === 'dot') {
        ctx.fillRect(x, y, Math.max(3, s / 2), Math.max(3, s / 2));
      } else if (kind === 'square') {
        ctx.fillRect(x, y, s, s);
      } else if (kind === 'hollow') {
        ctx.fillRect(x, y, s, 3);
        ctx.fillRect(x, y + s - 3, s, 3);
        ctx.fillRect(x, y, 3, s);
        ctx.fillRect(x + s - 3, y, 3, s);
      } else {
        const st = Math.max(3, Math.round(s / 4));
        const n = 4;
        for (let k = 0; k <= n; k++) {
          const dx = k * st;
          const dy = (n - k) * st;
          ctx.fillRect(x - dx, y - dy, st, st);
          ctx.fillRect(x + dx, y - dy, st, st);
          ctx.fillRect(x - dx, y + dy, st, st);
          ctx.fillRect(x + dx, y + dy, st, st);
        }
      }
    }

    /**
     * 铺满整个画布（原始设备像素，不经过逻辑缩放）。
     * 非 16:9 时用背景图 cover 填满，不留黑边；黑层强度跟着「背景暗度」。
     */
    /**
     * 像素块状流动背景：把画面切成 32px 的格子，每格用低频噪声上色，
     * 边界是硬的（不模糊），随时间缓慢平移。
     */
    /**
     * 像素风扭曲渐变背景：
     *   先在 192x108 的低分辨率缓冲上算「被扭曲的渐变」，
     *   再用最近邻放大到全屏 —— 硬边、有块感。
     */
    _drawPixelBg(ctx) {
      this._bgFrame = (this._bgFrame || 0) + 1;
      const skip = this._bgFrame % 2 === 0 && this._bgCanvas;
      const BW = 192, BH = 108;
      const t = this.bgT || 0;
      if (!this._bgCanvas) {
        if (typeof document === 'undefined' || !document.createElement) return;
        const cv = document.createElement('canvas');
        cv.width = BW; cv.height = BH;
        const c2 = cv.getContext('2d');
        if (!c2 || !c2.createImageData) return;
        this._bgCanvas = cv;
        this._bgCtx = c2;
        this._bgData = c2.createImageData(BW, BH);
      }
      if (!skip) {
      const img = this._bgData;
      const d = img.data;
      // 三种颜色：深靛 → 品红 → 暗金
const c0 = [3, 2, 4], c1 = [96, 8, 14], c2 = [236, 34, 38];   // 黑 → 暗红 → 正红
      for (let y = 0; y < BH; y++) {
        const v = y / BH;
        for (let x = 0; x < BW; x++) {
          const u = x / BW;
          // 域扭曲：用两层正弦推坐标，得到强烈的扭曲条纹
const wx = Math.sin(v * 7.9 + t * 0.42) * 0.30 + Math.sin(v * 3.1 - t * 0.27) * 0.18;
const wy = Math.cos(u * 6.3 - t * 0.34) * 0.28 + Math.cos(u * 2.6 + t * 0.22) * 0.16;
          const n = (Math.sin((u + wx) * 12.5) + Math.sin((v + wy) * 9.3 + 1.7) +
                     Math.sin((u + v + wx + wy) * 6.2 + 0.6)) / 3;
          let k = Math.pow((n + 1) / 2, 2.4);   // 强压暗：黑底上只留红色条带
          k = Math.round(k * 4) / 4;                 // 量化成 5 档，出「色块」
          let r, g, b;
          if (k < 0.5) {
            const s = k * 2;
            r = c0[0] + (c1[0] - c0[0]) * s;
            g = c0[1] + (c1[1] - c0[1]) * s;
            b = c0[2] + (c1[2] - c0[2]) * s;
          } else {
            const s = (k - 0.5) * 2;
            r = c1[0] + (c2[0] - c1[0]) * s;
            g = c1[1] + (c2[1] - c1[1]) * s;
            b = c1[2] + (c2[2] - c1[2]) * s;
          }
          const o = (y * BW + x) * 4;
          d[o] = r * 0.55; d[o + 1] = g * 0.55; d[o + 2] = b * 0.55; d[o + 3] = 255;
        }
      }
      this._bgCtx.putImageData(img, 0, 0);
      }
      const prev = ctx.imageSmoothingEnabled;
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(this._bgCanvas, 0, 0, BW, BH, 0, 0, this.W, this.H);
      ctx.imageSmoothingEnabled = prev;
    }

    _fillVoidCanvas(state) {
      const ctx = this.ctx;
      const cw = this.canvas.width;
      const ch = this.canvas.height;

      // cover 铺满（逻辑坐标下画，越界部分自然被裁掉）
      ctx.setTransform(this.scale, 0, 0, this.scale, this.ox, this.oy);

      const media = state && state.media;
      let drew = false;
      if (media) {
        const iw = media.videoWidth || media.naturalWidth || media.width || 0;
        const ih = media.videoHeight || media.naturalHeight || media.height || 0;
        if (iw > 0 && ih > 0) {
          const sc = Math.max(this.W / iw, this.H / ih);
          try {
            ctx.drawImage(media, (this.W - iw * sc) / 2, (this.H - ih * sc) / 2, iw * sc, ih * sc);
            drew = true;
          } catch (err) { drew = false; }
        }
      }
      if (!drew) this._drawPixelBg(ctx);

      const dim = state && state.bgDim !== undefined ? state.bgDim : 0.55;
      const a = 0.10 + 0.55 * Math.max(0, Math.min(1, dim));
      ctx.fillStyle = 'rgba(2,3,8,' + a.toFixed(3) + ')';
      ctx.fillRect(0, 0, this.W, this.H);
    }


    _drawVoidBg(ctx, dt) {
      this._stepParticles(dt || 0.016);
      this._drawParticles(ctx);
    }

    /* ---------------- 背景 ---------------- */

    /** 没有背景图时的默认底：渐变 + 两团缓慢漂移的光 + 浮动光带 + 横向网格 */
    _drawDefaultBg(ctx) {
      const t = this.bgT || 0;
      const W = this.W;
      const H = this.H;

      ctx.fillStyle = this.bgGrad;
      ctx.fillRect(0, 0, W, H);

      // 三团光沿李萨如轨迹漂移，速度大约 4~6 秒一个来回
      const ax = Math.sin(t * 1.15) * W * 0.13;
      const ay = Math.cos(t * 0.90) * H * 0.11;
      const bx = Math.cos(t * 0.72) * W * 0.15;
      const by = Math.sin(t * 1.00) * H * 0.12;
      const cx = Math.sin(t * 0.85 + 1.7) * W * 0.14;
      const cy = Math.cos(t * 0.68 + 0.6) * H * 0.13;

      ctx.save();
      ctx.translate(ax, ay);
      ctx.fillStyle = this.glowA;
      ctx.fillRect(-W * 0.35, -H * 0.35, W * 1.7, H * 1.7);
      ctx.restore();

      ctx.save();
      ctx.translate(bx, by);
      ctx.fillStyle = this.glowB;
      ctx.fillRect(-W * 0.35, -H * 0.35, W * 1.7, H * 1.7);
      ctx.restore();

      ctx.save();
      ctx.translate(cx, cy);
      ctx.fillStyle = this.glowC;
      ctx.fillRect(-W * 0.35, -H * 0.35, W * 1.7, H * 1.7);
      ctx.restore();

      // 上下浮动的光带
      const bandY = (Math.sin(t * 1.05) * 0.5 + 0.5) * H * 0.9;
      ctx.save();
      ctx.translate(0, bandY - H * 0.14);
      ctx.fillStyle = this.bandGrad;
      ctx.fillRect(0, 0, W, H * 0.55);
      ctx.restore();

      ctx.fillStyle = this.floorGlow;
      ctx.fillRect(0, this.judgeY - this.noteH * 2, W, H - this.judgeY + this.noteH * 2);

      // 横向网格：越靠下越明显，像远处的踏板
      const step = Math.round(this.H / 14);
      ctx.lineWidth = 1;
      for (let y = step; y < this.H; y += step) {
        const p = y / this.H;
        ctx.strokeStyle = 'rgba(150,196,255,' + (0.022 + p * 0.045).toFixed(3) + ')';
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(this.W, y);
        ctx.stroke();
      }
    }

    _drawBackground(ctx, state) {
      const media = state.media;
      let drew = false;
      if (media) {
        const iw = media.videoWidth || media.naturalWidth || media.width || 0;
        const ih = media.videoHeight || media.naturalHeight || media.height || 0;
        if (iw > 0 && ih > 0) {
          const scale = Math.max(this.W / iw, this.H / ih);
          const dw = iw * scale;
          const dh = ih * scale;
          try {
            ctx.drawImage(media, (this.W - dw) / 2, (this.H - dh) / 2, dw, dh);
            drew = true;
          } catch (e) {
            drew = false;
          }
        }
      }

      if (drew) {
        const dim = state.bgDim === undefined ? 0.55 : state.bgDim;
        ctx.fillStyle = 'rgba(0,0,0,' + dim + ')';
        ctx.fillRect(0, 0, this.W, this.H);
        ctx.fillStyle = this.vignette;
        ctx.fillRect(0, 0, this.W, this.H);
      } else {
        // 没有背景图：用程序画的渐变底，比纯黑有层次
        this._drawDefaultBg(ctx);
      }

      ctx.fillStyle = this.topFade;
      ctx.fillRect(0, 0, this.W, 220);
    }

    /* ---------------- 轨道 ---------------- */
    xOf(col) {
      return this.fieldX + col * (this.laneW + this.gap);
    }

    yFor(time) {
      return this.judgeY - (time - this.songTime) * this.pxPerMs;
    }

    hueOf(col) {
      return this.hues[col % this.hues.length];
    }

    /** 音符本色：4K 用实测纯色板，其它键数按该列色相推（保证和轨道对应） */
    noteFill(col) {
      if (this.keyCount === 4 && col < NOTE_COLORS.length) return NOTE_COLORS[col];
      return 'hsl(' + this.hueOf(col) + ', 95%, 54%)';
    }

    _drawLanes(ctx, keys) {
      const judge = this.judgeY;
      const kh = this.laneBottom - judge;
      const upGlow = Math.round(this.laneW * 3.0);    // 拉大，但靠涂色不靠叠白
      const downGlow = Math.round(this.laneW * 0.85);   // 向下铺开但很淡

      for (let i = 0; i < this.keyCount; i++) {
        const x = this.xOf(i);
        const hue = this.hueOf(i);
        const pressed = !!keys[i];
        const lineH = Math.round(this.laneW * 0.082);   // 按下/未按下同厚
        const mid = judge - lineH / 2;          // 以判定线中线为界，消除圆角两侧的空隙

        // 上半底色（到灰区顶）
        const bandH = Math.round(this.laneW * 0.42);
        // 轨道：一块实的深色，饱和度高、不发灰
        ctx.fillStyle = 'hsla(' + hue + ',46%,21%,0.90)';
        roundRectTop(ctx, x, this.laneTop, this.laneW, mid - this.laneTop, LANE_R);   // 铺到中线，灰条圆角下有底色
        ctx.fill();

        // 灰区：向下伸到判定线中线
        ctx.fillStyle = 'hsla(' + hue + ',60%,' + (pressed ? 62 : 34) + '%,0.92)';
        roundRectTop(ctx, x, mid - bandH, this.laneW, bandH + lineH, LANE_R);
        ctx.fill();

        // 键区：从判定线中线开始
        ctx.fillStyle = pressed
          ? PRESS_COLORS[i % PRESS_COLORS.length]
          : 'hsl(' + hue + ',46%,24%)';
roundRectBottom(ctx, x, judge, this.laneW, kh, LANE_R);
        ctx.fill();

        // 分隔亮线（压在上面，两端圆角没问题了）
        ctx.fillStyle = pressed ? 'rgba(255,255,255,0.98)' : 'rgba(226,226,230,0.90)';
        roundRect(ctx, x, judge - lineH, this.laneW, lineH, lineH / 2);
        ctx.fill();

        // ---- 光效：同色 lighter，提亮不洗白 ----
        if (pressed) {
          ctx.save();
          ctx.globalCompositeOperation = 'lighter';
          const gu = ctx.createLinearGradient(0, judge - lineH - upGlow, 0, judge - lineH);
          gu.addColorStop(0, 'hsla(' + hue + ',100%,60%,0)');
          gu.addColorStop(0.35, 'hsla(' + hue + ',100%,62%,0.12)');
          gu.addColorStop(0.70, 'hsla(' + hue + ',100%,64%,0.26)');
          gu.addColorStop(1, 'hsla(' + hue + ',100%,66%,0.52)');
          ctx.fillStyle = gu;
          ctx.fillRect(x, judge - lineH - upGlow, this.laneW, upGlow);

          const gd = ctx.createLinearGradient(0, judge, 0, judge + downGlow);
          gd.addColorStop(0, 'hsla(' + hue + ',100%,68%,0.07)');
          gd.addColorStop(1, 'hsla(' + hue + ',100%,60%,0)');
          ctx.fillStyle = gd;
          ctx.fillRect(x, judge, this.laneW, downGlow);
          ctx.restore();
        }
      }
    }

    _drawReceptors(ctx, keys) {
      const w = Math.round(this.laneW * 0.315);
      const h = Math.max(11, Math.round(this.laneW * 0.155));
      const r = h / 2;
      const y = this.judgeY + Math.round(this.laneW * 0.082) + 16;   // 再往下一点

      for (let i = 0; i < this.keyCount; i++) {
        const pressed = !!keys[i];
        const x = this.xOf(i) + Math.round((this.laneW - w) / 2);
        ctx.strokeStyle = pressed ? '#ffffff' : 'rgba(255,255,255,0.94)';
        ctx.lineWidth = Math.max(2.5, this.laneW * 0.048);
        roundRect(ctx, x, y, w, h, r);
        ctx.stroke();
      }
    }

    _drawKeyPads(ctx, keys) {
      const kh = this.laneBottom - this.judgeY;
      const cy = this.judgeY + Math.round(kh * 0.80);
      const r = Math.max(3, this.laneW * 0.058);
      const d = this.laneW * 0.13;

      for (let i = 0; i < this.keyCount; i++) {
        const pressed = !!keys[i];
        const cx = this.xOf(i) + this.laneW / 2;
        const dotColor = (this.keyCount === 4 && i < DOT_COLORS.length) ? DOT_COLORS[i] : 'hsl(' + this.hueOf(i) + ', 95%, 62%)';
        const base = pressed ? '#ffffff' : dotColor;
        const pts = [
          [cx, cy - d * 0.55],
          [cx - d, cy + d * 0.45],
          [cx + d, cy + d * 0.45],
        ];

        // 每个点向外发光（只有按下才发）
        if (pressed) {
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        for (const pt of pts) {
          const gr = r * (pressed ? 7.0 : 5.5);
          const g = ctx.createRadialGradient(pt[0], pt[1], 0, pt[0], pt[1], gr);
          g.addColorStop(0, 'rgba(255,255,255,0.035)');
          g.addColorStop(0.24, 'rgba(255,255,255,0.018)');
          g.addColorStop(0.48, 'rgba(255,255,255,0.03)');
          g.addColorStop(0.72, hexA(dotColor, 0.04));
          g.addColorStop(1, 'rgba(0,0,0,0)');
          ctx.fillStyle = g;
          ctx.beginPath();
          ctx.arc(pt[0], pt[1], gr, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.restore();
        }

        ctx.fillStyle = base;
        for (const pt of pts) {
          ctx.beginPath();
          ctx.arc(pt[0], pt[1], r, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }

    /* ---------------- 音符 ---------------- */
    _drawNotes(ctx, engine) {
      const notes = engine.notes;
      if (!notes.length) return;

      const lo = this.songTime - 400;
      const hi = this.songTime + (this.judgeY + 90) / this.pxPerMs;
      const start = lowerBound(notes, lo);

      const drawn = new Set();
      // 只画在轨道范围内：顶部不从屏幕顶冒出来，底部不越过轨道底
      ctx.save();
      ctx.beginPath();
      ctx.rect(this.fieldX - 4, this.laneTop, this.fieldW + 8, this.laneBottom - this.laneTop);
      ctx.clip();
      for (let i = start; i < notes.length; i++) {
        const n = notes[i];
        if (n.time > hi) break;
        // MISS 的长条：头已经不在了，但身体应该继续变暗画出来，而不是整条消失
        var ghostHold = (n.isHold && n.state === 'missed' && n.end && n.end > this.songTime - 150);
        // 未接住的短音符：继续下落，到键区底部才消失
        var ghostNote = (n.state === 'missed' && !n.isHold);
        if (n.state !== 'pending' && n.state !== 'holding' && !ghostHold && !ghostNote) continue;
        this._drawNote(ctx, n);
        drawn.add(n.id);
      }

      // 正在按住的长条：头部时间可能早就掉出上面的窗口了。
      // 按 id 去重，保证「主循环没画到的一定补上」，不会漏也不会重影。
      const holds = engine.activeHolds;
      for (let i = 0; i < holds.length; i++) {
        if (!drawn.has(holds[i].id)) {
          this._drawNote(ctx, holds[i]);
          drawn.add(holds[i].id);
        }
      }

      // 提前松开的：剩下那截变暗，但仍然画到尾巴
      const broken = engine.brokenHolds || [];
      for (let i = 0; i < broken.length; i++) {
        if (!drawn.has(broken[i].id)) {
          this._drawNote(ctx, broken[i]);
          drawn.add(broken[i].id);
        }
      }
      ctx.restore();
    }

    _drawNote(ctx, n) {
      const x = this.xOf(n.col);
      const hue = this.hueOf(n.col);
      const holding = n.state === 'holding';
      const broken = n.state === 'broken';
      const ghost = n.state === 'missed';          // 头没接住：身体变暗继续画
      const headY = (holding || broken) ? this.judgeY : this.yFor(n.time);
      const nx = x + this.noteInset;
      const nw = this.laneW - this.noteInset * 2;
      const nh = this.noteH;

      // 长条身体
      if (n.isHold) {
        const tailY = this.yFor(n.end);
        const top = Math.min(tailY, headY);
        const bottom = Math.max(tailY, headY);
        if (bottom > -80 && top < this.H + 80 && bottom - top > 1) {
          const bodyAlpha = (broken || ghost) ? 0.30 : 1;   // 按住时实心
          ctx.fillStyle = 'hsla(' + hue + ', 62%, 30%, ' + bodyAlpha + ')';
          roundRect(ctx, nx, top, nw, bottom - top, 7);
          ctx.fill();
          // 尾端：不用白线，用一小段渐变提亮
          const tailH = Math.min(Math.round(this.laneW * 0.55), bottom - top);
          const tg = ctx.createLinearGradient(0, tailY, 0, tailY + tailH);
          tg.addColorStop(0, 'hsla(' + hue + ',90%,58%,1)');
          tg.addColorStop(0.5, 'hsla(' + hue + ',80%,44%,0.40)');
          tg.addColorStop(1, 'hsla(' + hue + ',70%,32%,0)');
          ctx.fillStyle = tg;
          roundRect(ctx, nx, tailY, nw, tailH, 7);
          ctx.fill();
        }
      }

      // 断掉的：头已经不在了，只画剩下那截身体
      if (broken) return;
      if (ghost && n.isHold) return;   // 长条只画身体；短音符继续画（暗色）

      // 头部
      if (headY < -nh || headY > this.H + nh) return;
      const top = headY - nh;   // 底部白条正好压在判定线上（完美判定）

      const noteAlpha = ghost ? 0.40 : 1;
      if (noteAlpha < 1) ctx.save();
      ctx.globalAlpha = noteAlpha;
      // 纯色填充，没有整圈描边、没有高光
      ctx.fillStyle = this.noteFill(n.col);
      roundRect(ctx, nx, top, nw, nh, 6);
      ctx.fill();

      // 底部白线：和判定线同粗，完美判定时正好压在判定线上
      const barH = Math.round(this.laneW * 0.082);
      ctx.fillStyle = 'rgba(255,255,255,0.96)';
      roundRect(ctx, nx, top + nh - barH, nw, barH, barH / 2);
      ctx.fill();

      // 短音符：白色箭头；长条：白色短横线（两者一眼可分）
      const markY = top + (nh - barH) / 2;
      if (n.isHold) {
        const dw = nw * 0.30;
        const dh = Math.max(7, nh * 0.18);
        ctx.fillStyle = 'rgba(255,255,255,0.96)';
        roundRect(ctx, nx + nw / 2 - dw / 2, markY - dh / 2, dw, dh, dh / 2);
        ctx.fill();
      } else {
        const aw = nw * 0.125;
        const ah = nh * 0.10;
        ctx.beginPath();
        ctx.moveTo(nx + nw / 2 - aw, markY - ah);
        ctx.lineTo(nx + nw / 2, markY + ah);
        ctx.lineTo(nx + nw / 2 + aw, markY - ah);
        ctx.strokeStyle = 'rgba(255,255,255,0.96)';
        ctx.lineWidth = Math.max(3, nh * 0.10);
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.stroke();
      }
      if (noteAlpha < 1) ctx.restore();
    }

    /* ---------------- HUD ---------------- */
    _drawHud(ctx, engine, state, now) {
      const s = engine.stats;

      // 左上：只留分数，不要面板边框，也不标满分
      const cX = this.cropX || 0;
      const cY = this.cropY || 0;
      text(ctx, formatScorePadded(s.score), 48 + cX, 82 + cY, '700 46px ' + MONO, '#ffffff', 'left');

      // 右上：准确率
      text(ctx, '准确率', this.W - 44 - cX, 56 + cY, '500 15px ' + UI, 'rgba(255,255,255,0.55)', 'right');
      text(ctx, (s.accuracy * 100).toFixed(2) + '%', this.W - 44 - cX, 96 + cY, '700 36px ' + MONO, '#ffffff', 'right');

      if (this.comboPunch > 0.01) this.comboPunch *= 0.85;
      else this.comboPunch = 0;

      // 连击放左下角，避免挡住中间的下落音符
      if (s.combo >= 2) {
        const portrait = this.orientation === 'portrait';
        const punch = this.comboPunch > 0 ? 1 + this.comboPunch * 0.06 : 1;
        const size = Math.round((portrait ? 44 : 64) * punch);
        const cx0 = (portrait ? 40 : 48) + cX;
        const cy0 = (portrait ? this.judgeY - 120 : 930) - cY;
        ctx.save();
        ctx.textAlign = 'left';
        ctx.textBaseline = 'alphabetic';
        ctx.font = '800 ' + size + 'px ' + MONO;
        ctx.fillStyle = 'rgba(0,0,0,0.5)';
        ctx.fillText(String(s.combo), cx0 + 3, cy0 + 3);
        ctx.fillStyle = 'rgba(255,255,255,0.92)';
        ctx.fillText(String(s.combo), cx0, cy0);
        ctx.font = '700 14px ' + UI;
        ctx.fillStyle = 'rgba(255,255,255,0.45)';
        ctx.fillText('COMBO', cx0, cy0 + 24);
        ctx.restore();
      }
      const cx = this.fieldX + this.fieldW / 2;

      // 中央：判定文字
      if (this.judgeFx) {
        const age = now - this.judgeFx.t0;
        if (age > 520) {
          this.judgeFx = null;
        } else {
          const alpha = 1 - age / 520;
          ctx.save();
          ctx.globalAlpha = Math.max(0, alpha);
          if ('letterSpacing' in ctx) ctx.letterSpacing = '10px';
          text(ctx, this.judgeFx.j.name, cx, 700 - age * 0.018, '800 40px ' + UI, this.judgeFx.j.color, 'center');
          if ('letterSpacing' in ctx) ctx.letterSpacing = '0px';
          ctx.restore();
        }
      }

      // 底部：进度条 + 时间
      const duration = state.duration || 0;
      const barX = 40 + (this.cropX || 0);
      const barW = this.W - 80 - 2 * (this.cropX || 0);
      const barY = this.H - 10;
      ctx.fillStyle = 'rgba(255,255,255,0.14)';
      roundRect(ctx, barX, barY, barW, 6, 3);
      ctx.fill();
      const p = Math.max(0, Math.min(1, engine.progress()));
      if (p > 0) {
        ctx.fillStyle = 'rgba(120,215,255,0.95)';
        roundRect(ctx, barX, barY, Math.max(6, barW * p), 6, 3);
        ctx.fill();
      }

      text(ctx, formatTime(Math.max(0, this.songTime)), barX, barY - 12, '600 15px ' + MONO,
        'rgba(255,255,255,0.75)', 'left');
      if (duration > 0) {
        text(ctx, formatTime(duration), barX + barW, barY - 12, '600 15px ' + MONO,
          'rgba(255,255,255,0.55)', 'right');
      }
    }

    // hit error 条：竖在屏幕右侧，上 = 早，下 = 晚，中间那格是 0
    _drawHitError(ctx) {
      if (!this.hits.length) return;
      const x = this.W - 72 - (this.cropX || 0);
      const top = 320;
      const bot = 780;
      const mid = (top + bot) / 2;

      ctx.fillStyle = 'rgba(255,255,255,0.12)';
      ctx.fillRect(x - 1, top, 2, bot - top);
      ctx.fillStyle = 'rgba(255,255,255,0.5)';
      ctx.fillRect(x - 7, mid - 1, 14, 2);

      for (let i = 0; i < this.hits.length; i++) {
        const h = this.hits[i];
        const t = Math.max(-1, Math.min(1, h.delta / 150));
        const y = mid + t * ((bot - top) / 2);
        ctx.fillStyle = h.color;
        ctx.globalAlpha = 0.35 + (i / this.hits.length) * 0.6;
        ctx.fillRect(x - 5, y - 1.5, 10, 3);
      }
      ctx.globalAlpha = 1;
    }
  }

  /* ---------------- 工具 ---------------- */

  function roundRect(ctx, x, y, w, h, r) {
    const rr = Math.min(r, Math.abs(w) / 2, Math.abs(h) / 2);
    ctx.beginPath();
    ctx.moveTo(x + rr, y);
    ctx.lineTo(x + w - rr, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + rr);
    ctx.lineTo(x + w, y + h - rr);
    ctx.quadraticCurveTo(x + w, y + h, x + w - rr, y + h);
    ctx.lineTo(x + rr, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - rr);
    ctx.lineTo(x, y + rr);
    ctx.quadraticCurveTo(x, y, x + rr, y);
    ctx.closePath();
  }

  /** 只圆上面两角 */
  function roundRectTop(ctx, x, y, w, h, r) {
    const rr = Math.min(r, w / 2, h);
    ctx.beginPath();
    ctx.moveTo(x, y + h);
    ctx.lineTo(x, y + rr);
    ctx.quadraticCurveTo(x, y, x + rr, y);
    ctx.lineTo(x + w - rr, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + rr);
    ctx.lineTo(x + w, y + h);
    ctx.closePath();
  }

  /** 只圆下面两角 */
  function roundRectBottom(ctx, x, y, w, h, r) {
    const rr = Math.min(r, w / 2, h);
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + w, y);
    ctx.lineTo(x + w, y + h - rr);
    ctx.quadraticCurveTo(x + w, y + h, x + w - rr, y + h);
    ctx.lineTo(x + rr, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - rr);
    ctx.closePath();
  }

  /** 向下箭头（lazer 音符中间那个 V） */
  function chevron(ctx, cx, cy, size, color, width) {
    ctx.beginPath();
    ctx.moveTo(cx - size, cy - size * 0.45);
    ctx.lineTo(cx, cy + size * 0.45);
    ctx.lineTo(cx + size, cy - size * 0.45);
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.stroke();
  }

  function text(ctx, str, x, y, font, color, align) {
    ctx.font = font;
    ctx.textAlign = align || 'left';
    ctx.textBaseline = 'alphabetic';
    ctx.fillStyle = 'rgba(0,0,0,0.45)';
    ctx.fillText(str, x + 2, y + 2);
    ctx.fillStyle = color;
    ctx.fillText(str, x, y);
  }

  function lowerBound(notes, time) {
    let lo = 0;
    let hi = notes.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (notes[mid].time < time) lo = mid + 1;
      else hi = mid;
    }
    return Math.max(0, lo - 1);
  }

  /** 7 位补零，不加大写逗号：80779 → 0080779 */
  function formatScorePadded(n) {
    return String(Math.max(0, Math.round(n))).padStart(7, '0');
  }

  function formatScore(n) {
    return String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  }

  function formatTime(ms) {
    const s = Math.max(0, Math.round(ms / 1000));
    return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
  }

  M4K.Renderer = Renderer;
  M4K.LAYOUT = { W: W, H: H, JUDGE_Y: JUDGE_Y, STAGE_BOTTOM: STAGE_BOTTOM, NOTE_H: NOTE_H };
  M4K.formatScore = formatScore;
  M4K.formatScorePadded = formatScorePadded;
})(typeof globalThis !== 'undefined' ? globalThis : this);


      // 命中闪光：lazer 打中的那一下受体是亮的
      const now = performance.now();
      for (let i = 0; i < this.keyCount; i++) {
        const t0 = this.hitFlash && this.hitFlash[i];
        if (!t0) continue;
        const age = now - t0;
        if (age > 180) continue;
        const a = 1 - age / 180;
        const fx = this.xOf(i) + inset;
        ctx.globalAlpha = a * 0.75;
        ctx.fillStyle = '#ffffff';
        roundRect(ctx, fx, y, w, h, 6);
        ctx.fill();
        ctx.globalAlpha = 1;
      }