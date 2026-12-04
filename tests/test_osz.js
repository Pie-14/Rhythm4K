/*
 * test_osz.js — .osz 打包器（自写的 STORE zip）
 *
 * 只验「数学与结构」：
 *   · CRC32 对已知向量正确
 *   · 产出的字节是合法 zip：EOCD 能找到、条目数对、每个条目能按偏移取出原文
 */
const path = require('path');
const fs = require('fs');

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

globalThis.M4K = {};
const src = fs.readFileSync(path.join(__dirname, '..', 'www', 'js', 'osz.js'), 'utf8');
(0, eval)(src);

const OSZ = globalThis.M4K.osz;

/* ---------------- 1. CRC32 ---------------- */
{
  check('CRC32("123456789") = 0xCBF43926', OSZ.crc32(new TextEncoder().encode('123456789')) === 0xCBF43926,
    OSZ.crc32(new TextEncoder().encode('123456789')).toString(16));
  check('CRC32(空) = 0', OSZ.crc32(new Uint8Array(0)) === 0);
}

/* ---------------- 2. 打包结构 ---------------- */
async function main() {
  const enc = new TextEncoder();
  const files = [
    { name: 'test [4K].osu', data: enc.encode('osu file format v14\n\n[HitObjects]\n64,192,1000,1,0,0:0:0:0:\n') },
    { name: 'audio.mp3', data: new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]) },
    { name: 'bg.jpg', data: new Uint8Array(300).fill(0xab) },
  ];
  const blob = OSZ.make(files);
  const buf = new Uint8Array(await blob.arrayBuffer());

  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);

  // 找 EOCD（末尾 22 字节，无注释）
  let eocd = -1;
  for (let i = buf.length - 22; i >= 0; i--) {
    if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  }
  check('有 EOCD 结束记录', eocd >= 0, eocd);

  const total = dv.getUint16(eocd + 10, true);
  check('条目数 = 3', total === 3, total);

  const cdOffset = dv.getUint32(eocd + 16, true);
  check('中央目录偏移在文件内', cdOffset > 0 && cdOffset < buf.length, cdOffset);

  // 遍历中央目录
  let p = cdOffset;
  const seen = [];
  for (let i = 0; i < total; i++) {
    const sig = dv.getUint32(p, true);
    if (sig !== 0x02014b50) { check('第 ' + i + ' 条中央目录签名', false, sig.toString(16)); break; }
    const nameLen = dv.getUint16(p + 28, true);
    const extraLen = dv.getUint16(p + 30, true);
    const cmtLen = dv.getUint16(p + 32, true);
    const size = dv.getUint32(p + 24, true);
    const localOff = dv.getUint32(p + 42, true);
    const name = new TextDecoder().decode(buf.subarray(p + 46, p + 46 + nameLen));

    // 从本地头取数据
    const lnameLen = dv.getUint16(localOff + 26, true);
    const lextraLen = dv.getUint16(localOff + 28, true);
    const dataStart = localOff + 30 + lnameLen + lextraLen;
    const data = buf.subarray(dataStart, dataStart + size);
    seen.push({ name, size, data });

    p += 46 + nameLen + extraLen + cmtLen;
  }

  check('三条名字都对', seen.map(s => s.name).join('|') === 'test [4K].osu|audio.mp3|bg.jpg',
    seen.map(s => s.name));
  const osuEntry = seen.find(s => s.name.endsWith('.osu'));
  check('.osu 内容能取回', osuEntry && new TextDecoder().decode(osuEntry.data).includes('[HitObjects]'));
  const mp3 = seen.find(s => s.name === 'audio.mp3');
  check('二进制内容完整', mp3 && mp3.data.length === 10 && mp3.data[0] === 1 && mp3.data[9] === 10);
  const bg = seen.find(s => s.name === 'bg.jpg');
  check('大文件长度正确', bg && bg.data.length === 300 && bg.data[299] === 0xab);

  // 中文文件名
  const z2 = OSZ.make([{ name: '中文 - 测试 [4K].osu', data: enc.encode('x') }]);
  const b2 = new Uint8Array(await z2.arrayBuffer());
  const dv2 = new DataView(b2.buffer);
  const flags = dv2.getUint16(6, true);
  check('文件名使用 UTF-8 标志位', (flags & 0x0800) !== 0, flags);

  console.log('');
  console.log((fail === 0 ? 'ALL PASS' : 'FAILED') + '  ' + pass + ' passed, ' + fail + ' failed');
  process.exit(fail === 0 ? 0 : 1);
}

main().catch(e => { console.log('THREW: ' + e.stack); process.exit(1); });
