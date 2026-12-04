/*
 * osz.js — 极简 ZIP 打包（STORE，不压缩），用来导出 .osz
 *
 * osu! 导入时认的是 .osz（zip），里面至少要有：
 *   xxx.osu  +  谱面里 AudioFilename 指向的音频文件
 * 有背景图/视频就一起塞进去。
 *
 * 这里不引第三方库：STORE 模式只需要 CRC32 + 三段头，够用且体积可控
 * （音频本身已经是压缩格式，再 deflate 收益很小）。
 */
(function (root) {
  'use strict';
  const M4K = (root.M4K = root.M4K || {});

  /* ---------------- CRC32 ---------------- */
  const CRC_TABLE = (function () {
    const t = new Uint32Array(256);
    for (let i = 0; i < 256; i++) {
      let c = i;
      for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
      t[i] = c >>> 0;
    }
    return t;
  })();

  function crc32(bytes) {
    let c = 0xffffffff;
    for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  }

  /* ---------------- 小工具 ---------------- */
  function utf8(str) {
    return new TextEncoder().encode(str);
  }

  function dosDateTime(d) {
    const date = ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
    const time = (d.getHours() << 11) | (d.getMinutes() << 5) | Math.floor(d.getSeconds() / 2);
    return { date: date & 0xffff, time: time & 0xffff };
  }

  class Writer {
    constructor() {
      this.chunks = [];
      this.length = 0;
    }
    push(bytes) {
      this.chunks.push(bytes);
      this.length += bytes.length;
    }
    u16(v) { this.push(new Uint8Array([v & 0xff, (v >>> 8) & 0xff])); }
    u32(v) {
      this.push(new Uint8Array([v & 0xff, (v >>> 8) & 0xff, (v >>> 16) & 0xff, (v >>> 24) & 0xff]));
    }
    blob(type) {
      return new Blob(this.chunks, { type: type || 'application/zip' });
    }
  }

  /**
   * @param {Array<{name: string, data: Uint8Array, date?: Date}>} files
   * @returns {Blob} zip
   */
  function make(files) {
    const entries = (files || []).filter(f => f && f.name && f.data);
    const out = new Writer();
    const central = [];
    const now = new Date();

    for (const f of entries) {
      const nameBytes = utf8(f.name);
      const data = f.data instanceof Uint8Array ? f.data : new Uint8Array(f.data);
      const crc = crc32(data);
      const dt = dosDateTime(f.date || now);
      const offset = out.length;

      // 本地文件头
      out.u32(0x04034b50);
      out.u16(20);            // version needed
      out.u16(0x0800);        // flags: UTF-8 文件名
      out.u16(0);             // method: store
      out.u16(dt.time);
      out.u16(dt.date);
      out.u32(crc);
      out.u32(data.length);
      out.u32(data.length);
      out.u16(nameBytes.length);
      out.u16(0);
      out.push(nameBytes);
      out.push(data);

      central.push({ nameBytes, crc, size: data.length, offset, time: dt.time, date: dt.date });
    }

    const centralStart = out.length;
    for (const c of central) {
      out.u32(0x02014b50);
      out.u16(20);            // version made by
      out.u16(20);            // version needed
      out.u16(0x0800);
      out.u16(0);
      out.u16(c.time);
      out.u16(c.date);
      out.u32(c.crc);
      out.u32(c.size);
      out.u32(c.size);
      out.u16(c.nameBytes.length);
      out.u16(0);             // extra
      out.u16(0);             // comment
      out.u16(0);             // disk
      out.u16(0);             // internal attrs
      out.u32(0);             // external attrs
      out.u32(c.offset);
      out.push(c.nameBytes);
    }
    const centralSize = out.length - centralStart;

    // 中央目录结束
    out.u32(0x06054b50);
    out.u16(0);
    out.u16(0);
    out.u16(central.length);
    out.u16(central.length);
    out.u32(centralSize);
    out.u32(centralStart);
    out.u16(0);

    return out.blob();
  }

  M4K.osz = { make: make, crc32: crc32 };
})(typeof globalThis !== 'undefined' ? globalThis : this);
