/*
 * online.js — 网易云在线搜索 → 直接生成谱面开玩
 *
 * 纯前端实现，没有任何本地服务/代理依赖：
 *   搜索 → api.i-meto.com/meting（失败退到 api.vkeys.cn）
 *   解析 → api.injahow.cn/meting（302 到网易 CDN）
 *   下载 → 网易 CDN 自带 Access-Control-Allow-Origin: *
 *
 * 三个环节都实测带 CORS，所以 decodeAudioData 拿得到 PCM，谱面能照常生成。
 * 也就是说：GitHub Pages 上的静态站点、或者直接双击 www/index.html，
 * 行为和本地调试完全一致。
 *
 * 限制：VIP / 付费曲在「解析」这一步拿不到地址，换列表里的免费曲即可。
 */
(function (root) {
  'use strict';
  const M4K = (root.M4K = root.M4K || {});

  // 公开镜像（都实测过 CORS）
  const PUB_SEARCH_METING = 'https://api.i-meto.com/meting/api?server=netease&type=search&id=';
  const PUB_SEARCH_VKEYS = 'https://api.vkeys.cn/v2/music/netease?word=';
  const PUB_URL = 'https://api.injahow.cn/meting/?server=netease&type=url&id=';

  let lastResults = [];

  function $(id) { return document.getElementById(id); }

  function setStatus(text, kind) {
    const el = $('onlineStatus');
    if (!el) return;
    el.textContent = text || '';
    el.className = 'msg' + (kind ? ' ' + kind : '');
  }

  function fmtTime(ms) {
    if (!ms) return '--:--';
    const s = Math.round(ms / 1000);
    return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
  }

  function feeLabel(fee) {
    if (fee === 0) return { text: '免费', cls: 'tag-free' };
    if (fee === 1) return { text: 'VIP', cls: 'tag-vip' };
    if (fee === 8) return { text: '付费', cls: 'tag-vip' };
    return { text: '', cls: '' };
  }

  function renderResults(songs) {
    const box = $('onlineResults');
    if (!box) return;
    box.innerHTML = '';
    if (!songs.length) {
      box.innerHTML = '<p class="hint">没有搜到。换个关键词试试。</p>';
      return;
    }
    songs.forEach(function (s) {
      const row = document.createElement('div');
      row.className = 'online-row';

      if (s.pic) {
        const img = document.createElement('img');
        img.className = 'online-cover';
        img.loading = 'lazy';
        img.decoding = 'async';
        img.referrerPolicy = 'no-referrer';
        img.alt = '';
        img.src = s.pic;
        // 封面挂了就整块移除，不留空框
        img.addEventListener('error', function () { img.remove(); });
        row.appendChild(img);
      }

      const main = document.createElement('div');
      main.className = 'online-main';
      const title = document.createElement('div');
      title.className = 'online-title';
      title.textContent = s.name || '(无标题)';
      const sub = document.createElement('div');
      sub.className = 'online-sub';
      sub.textContent = (s.artists || '未知艺人') + (s.album ? ' · ' + s.album : '');
      main.appendChild(title);
      main.appendChild(sub);

      const meta = document.createElement('div');
      meta.className = 'online-meta';

      // 可用性标签：稍后异步探测填上（VIP/版权曲拿不到地址，或者只有 30 秒试听）
      const avail = document.createElement('span');
      avail.className = 'tag tag-check';
      avail.textContent = '';
      avail.dataset.songId = s.id;
      meta.appendChild(avail);
      const f = feeLabel(s.fee);
      if (f.text) {
        const tag = document.createElement('span');
        tag.className = 'tag ' + f.cls;
        tag.textContent = f.text;
        meta.appendChild(tag);
      }
      const dur = document.createElement('span');
      dur.className = 'online-dur';
      dur.textContent = s.duration ? fmtTime(s.duration) : '';
      meta.appendChild(dur);

      const btn = document.createElement('button');
      btn.className = 'btn btn-sm';
      btn.textContent = '游玩';
      btn.addEventListener('click', function () { pick(s, btn); });

      row.appendChild(main);
      row.appendChild(meta);
      row.appendChild(btn);
      box.appendChild(row);
    });
    probeAll(songs);
  }

  /* ---------------- 可用性探测 ----------------
   * 用 Range: bytes=0-0 只取 1 字节，从 Content-Range 里读到总大小：
   *   · 404/403        → 不可播（VIP / 版权）
   *   · 总大小 < 1.2MB → 试听片段（通常 30 秒）
   *   · 其它           → 完整
   * 并发 4 个，失败就当「未知」，不阻塞列表。
   */
  // 完整的不标；不完整的（VIP / 版权 / 只有试听片段）统一标 VIP
  function classify(size, ok) {
    if (!ok) return { text: 'VIP', cls: 'tag-vip', tip: '拿不到完整音频（VIP / 版权限制）' };
    if (!size) return null;                       // 探测不出大小：不标，别误伤
    if (size < 1.2 * 1048576) return { text: 'VIP', cls: 'tag-vip', tip: '只能拿到试听片段（VIP 曲）' };
    return null;                                   // 完整：不显示标签
  }

  async function probeOne(song) {
    try {
      const r = await fetch(PUB_URL + encodeURIComponent(song.id), {
        headers: { Range: 'bytes=0-0' },
        cache: 'no-store',
      });
      if (!r.ok) return classify(0, false);

      // 没跳到音频就说明拿不到（接口回落成 JSON/网页）
      const ctype = (r.headers.get('content-type') || '').toLowerCase();
      if (ctype && ctype.indexOf('audio') < 0 && ctype.indexOf('octet-stream') < 0) {
        try { if (r.body && r.body.cancel) await r.body.cancel(); } catch (e) { /* ignore */ }
        return classify(0, false);
      }

      const cr = r.headers.get('content-range') || '';
      const m = /\/(\d+)\s*$/.exec(cr);
      let size = m ? Number(m[1]) : 0;
      if (!size) {
        const cl = Number(r.headers.get('content-length') || 0);
        if (cl > 0) size = cl;
      }
      // 只要头信息：把 body 丢掉，避免真的下载整首歌
      try { if (r.body && r.body.cancel) await r.body.cancel(); } catch (e) { /* ignore */ }
      return classify(size, true);
    } catch (e) {
      return { text: '未知', cls: 'tag-check' };
    }
  }

  function paintAvail(id, res) {
    const box = $('onlineResults');
    if (!box) return;
    const el = box.querySelector('.tag[data-song-id="' + id + '"]');
    if (!el) return;
    if (!res) { el.remove(); return; }           // 完整曲目：干脆不显示标签
    el.className = 'tag ' + res.cls;
    el.textContent = res.text;
    el.title = res.tip || '';
  }

  async function probeAll(songs) {
    const list = songs.slice(0, 30);
    let cursor = 0;
    async function worker() {
      while (cursor < list.length) {
        const s = list[cursor++];
        const res = await probeOne(s);
        paintAvail(s.id, res);
      }
    }
    const workers = [];
    for (let i = 0; i < 4; i++) workers.push(worker());
    await Promise.all(workers);
  }

  /* ---------------- 结果归一化 ---------------- */

  function fromMeting(arr) {
    return (arr || []).map(function (x) {
      const m = /[?&]id=(\d+)/.exec(x.url || '');
      return {
        id: m ? m[1] : null,
        name: x.title || '',
        artists: x.author || '',
        album: '',
        duration: 0,
        fee: null,
        pic: x.pic || '',
      };
    }).filter(function (x) { return x.id; });
  }

  function fromVkeys(json) {
    const arr = (json && json.data) || [];
    return arr.map(function (x) {
      return {
        id: String(x.id),
        name: x.song || '',
        artists: x.singer || '',
        album: x.album || x.time || '',
        duration: 0,
        fee: null,
        // 网易封面可能是 http://，在 https 页面会被拦，统一升到 https
        pic: String(x.cover || '').replace(/^http:\/\//, 'https://'),
      };
    }).filter(function (x) { return x.id; });
  }

  /* ---------------- 搜索 ---------------- */

  async function searchPublic(q) {
    let firstErr = null;
    try {
      const r = await fetch(PUB_SEARCH_METING + encodeURIComponent(q));
      if (r.ok) {
        const list = fromMeting(await r.json());
        if (list.length) return list;
      } else {
        firstErr = new Error('镜像 1 HTTP ' + r.status);
      }
    } catch (e) { firstErr = e; }

    const r2 = await fetch(PUB_SEARCH_VKEYS + encodeURIComponent(q) + '&num=30');
    if (!r2.ok) {
      throw new Error('搜索镜像都不可用' + (firstErr ? '（' + firstErr.message + '）' : '') + '，稍后再试或换关键词');
    }
    const list2 = fromVkeys(await r2.json());
    if (!list2.length) throw new Error('搜索镜像返回空结果');
    return list2;
  }

  async function search(query) {
    const q = String(query || '').trim();
    if (!q) { setStatus('先输入歌名'); return; }
    setStatus('搜索中…');
    try {
      const songs = await searchPublic(q);
      lastResults = songs;
      renderResults(lastResults);
      setStatus('找到 ' + songs.length + ' 首。解析失败的通常是 VIP / 版权曲。');
    } catch (e) {
      setStatus('搜索失败：' + e.message + '。镜像站可能被网络拦了，稍后重试或换个关键词。', 'err');
    }
  }

  /* ---------------- 取音频 ---------------- */

  async function fetchAudio(song) {
    // injahow 会 302 到网易 CDN；CDN 带 CORS，所以 follow 之后能读字节
    // no-store：不让浏览器把整首歌缓存到磁盘（解码后只在内存里，关页面即释放）
    const r = await fetch(PUB_URL + encodeURIComponent(song.id), { redirect: 'follow', cache: 'no-store' });
    if (!r.ok) throw new Error('这首拿不到播放地址（VIP / 版权限制）');
    const buf = await r.arrayBuffer();
    if (!buf || buf.byteLength < 4096) throw new Error('拿到的音频不完整');
    return buf;
  }

  async function pick(song, btn) {
    if (btn) { btn.disabled = true; btn.textContent = '载入中…'; }
    setStatus('正在获取：' + song.name);
    try {
      const buf = await fetchAudio(song);
      setStatus('已获取 ' + (buf.byteLength / 1048576).toFixed(1) + ' MB，开始分析节拍…');
      const name = (song.name || 'online').replace(/[\\/:*?"<>|]/g, '_');
      if (!M4K.loadOnlineTrack) throw new Error('主程序缺少 loadOnlineTrack');
      await M4K.loadOnlineTrack(buf, name);
    } catch (e) {
      setStatus('载入失败：' + e.message + '（换一首免费的试试）', 'err');
    } finally {
      // 不管成功还是失败都要把按钮放回可点状态：
      // 播放中退回选歌页时，这份 DOM 还在，卡在「载入中」就再也点不进去了
      resetButtons();
    }
  }

  /** 把所有结果行的按钮恢复成「游玩」 */
  function resetButtons() {
    const box = $('onlineResults');
    if (!box) return;
    const btns = box.querySelectorAll('.online-row button');
    for (let i = 0; i < btns.length; i++) {
      btns[i].disabled = false;
      btns[i].textContent = '游玩';
    }
  }

  function bind() {
    const form = $('onlineForm');
    if (form) {
      form.addEventListener('submit', function (ev) {
        ev.preventDefault();
        search($('onlineQuery').value);
      });
    }
    const quick = $('onlineQuick');
    if (quick) {
      const seeds = ['PRAGMATISM -RESURRECTION-', 'DESTRUCTION 3,2,1', '靈', 'NceS', '#1f1e33'];
      seeds.forEach(function (s) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'btn btn-sm';
        b.textContent = s;
        b.addEventListener('click', function () {
          $('onlineQuery').value = s;
          search(s);
        });
        quick.appendChild(b);
      });
    }
    const back = $('btnOnlineBack');
    if (back) back.addEventListener('click', function () {
      if (M4K.onlineBack) M4K.onlineBack();
    });
  }

  // Node 里跑单元测试时没有 document，跳过 DOM 绑定
  if (typeof document !== 'undefined') {
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', bind);
    } else {
      bind();
    }
  }

  M4K.online = {
    search: search,
    pick: pick,
    enter: function () {
      resetButtons();
      setStatus('输入歌名搜索。数据来自网易云公开接口，纯前端直连，和网页版行为一致。');
    },
    // 给测试用
    _fromMeting: fromMeting,
    _fromVkeys: fromVkeys,
    _searchPublic: searchPublic,
  };
})(typeof globalThis !== 'undefined' ? globalThis : this);
