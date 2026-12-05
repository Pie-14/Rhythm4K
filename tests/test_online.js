/*
 * test_online.js — 在线音乐（网易云）模块的接线检查
 *
 * 真正联网的部分（搜索/取地址/下载）没法在单元测试里跑，
 * 这里保证「不该悄悄坏掉」的东西：
 *   · online.js 暴露的 API 形状
 *   · index.html 里在线页的 DOM 节点齐全（id 和 online.js 里的一致）
 *   · 搜索失败 / 代理不在 时会给出提示，而不是抛异常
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
const html = fs.readFileSync(path.join(root, 'www', 'index.html'), 'utf8');
const onlineSrc = fs.readFileSync(path.join(root, 'www', 'js', 'online.js'), 'utf8');

console.log('=== 在线音乐模块 ===');

/* ---------------- 1. DOM 节点齐全 ---------------- */
{
  // online.js 里用到的每个 id 都必须在 index.html 里存在
  const ids = new Set();
  const re = /\$\('([\w-]+)'\)/g;
  let m;
  while ((m = re.exec(onlineSrc))) ids.add(m[1]);

  check('online.js 至少用到了几个 DOM 节点', ids.size >= 5, ids.size);
  for (const id of ids) {
    check('index.html 有 #' + id, html.includes('id="' + id + '"'), id);
  }

  check('在线页 section 存在', /id="screen-online"/.test(html));
  check('菜单里有在线入口按钮', /id="btnOnline"/.test(html));
  check('online.js 已被 index.html 引入', /src="js\/online\.js"/.test(html));
}

/* ---------------- 1.5 「载入中」不会卡死 ---------------- */
{
  check('pick() 用 finally 恢复按钮', /finally\s*\{[\s\S]*resetButtons\(\)/.test(onlineSrc));
  check('有 resetButtons 实现', /function resetButtons\(/.test(onlineSrc));
  check('重进在线页会先重置按钮', /enter: function \(\) \{\s*\n\s*resetButtons\(\)/.test(onlineSrc));
}

/* ---------------- 2. 模块 API ---------------- */
{
  const sandbox = {
    console: console,
    TextEncoder: TextEncoder,
    setTimeout: setTimeout,
    clearTimeout: clearTimeout,
    document: undefined,
  };
  sandbox.globalThis = sandbox;
  sandbox.window = sandbox;
  sandbox.M4K = {};
  vm.createContext(sandbox);
  vm.runInContext(onlineSrc, sandbox, { filename: 'online.js' });

  const O = sandbox.M4K.online;
  check('M4K.online 是对象', !!O && typeof O === 'object');
  check('有 search()', typeof O.search === 'function');
  check('有 pick()', typeof O.pick === 'function');
  check('有 enter()', typeof O.enter === 'function');
}

/* ---------------- 3. 没有代理时不抛异常 ---------------- */
async function noProxy() {
  const logs = [];
  const statusEl = { textContent: '', className: '' };
  const sandbox = {
    console: console,
    TextEncoder: TextEncoder,
    setTimeout: setTimeout,
    clearTimeout: clearTimeout,
    // 最小 DOM：只提供 online.js 会碰到的节点
    document: {
      readyState: 'complete',
      getElementById: function (id) {
        if (id === 'onlineStatus') return statusEl;
        return null;
      },
      addEventListener: function () {},
      createElement: function () { return { appendChild: function () {}, addEventListener: function () {}, classList: {} }; },
    },
    // fetch 永远失败 = 网络不可用
    fetch: function () { return Promise.reject(new Error('ECONNREFUSED')); },
        URLSearchParams: URLSearchParams,
    encodeURIComponent: encodeURIComponent,
  };
  sandbox.globalThis = sandbox;
  sandbox.window = sandbox;
  sandbox.M4K = {};
  vm.createContext(sandbox);
  vm.runInContext(onlineSrc, sandbox, { filename: 'online.js' });

  await sandbox.M4K.online.search('测试');
  check('搜索失败时状态栏给出提示', /搜索失败/.test(statusEl.textContent), statusEl.textContent);
  check('失败文案指向网络/镜像原因', /镜像|网络|稍后/.test(statusEl.textContent), statusEl.textContent);

  // 公开镜像返回的数据能正确映射成统一结构（网页版走的就是这条）
  const meting = sandbox.M4K.online._fromMeting([
    { title: '晴天', author: '周杰伦', url: 'https://api.i-meto.com/meting/api?server=netease&type=url&id=123456&auth=abc' },
    { title: '没有 id 的条目', author: 'x', url: 'https://api.i-meto.com/x' },
  ]);
  check('meting 结果能解析出 id', meting.length === 1 && meting[0].id === '123456', meting);
  check('meting 标题/艺人映射正确', meting[0].name === '晴天' && meting[0].artists === '周杰伦', meting[0]);

  const vk = sandbox.M4K.online._fromVkeys({ data: [{ id: 999, song: '雨爱', singer: 'Ben', album: '钢琴' }] });
  check('vkeys 结果能映射', vk.length === 1 && vk[0].id === '999' && vk[0].name === '雨爱', vk);
}

noProxy().then(function () {
  /* 搜索页推荐词是 osu 曲名 */
{
  for (const seed of ['PRAGMATISM -RESURRECTION-', 'DESTRUCTION 3,2,1', '靈', 'NceS']) {
    check('推荐词包含 ' + seed, onlineSrc.includes(seed));
  }
}

console.log('');
  console.log((fail === 0 ? 'ALL PASS' : 'FAILED') + '  ' + pass + ' passed, ' + fail + ' failed');
  process.exit(fail === 0 ? 0 : 1);
}).catch(function (e) {
  console.log('THREW: ' + e.stack);
  process.exit(1);
});
