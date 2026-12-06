/**
 * 无头页面冒烟示例（以「图片拖拽上传」页为例）
 *
 * 用途：不启动 pywebview，也能验证页面的三种状态——没有 api 的禁用态、原生路径回调、
 * 未选目录时拒绝落盘。pywebview 注入的 api 用 evaluateOnNewDocument 伪造。
 *
 * 用法：
 *   npm i puppeteer-core            # 在任意临时目录装，不要加进本项目依赖
 *   node page-smoke.mjs [url] [outDir]
 * 默认 url=http://localhost:4173/#/ImageDrop，需先 `npx vite preview --port 4173`。
 * Edge 路径可用 EDGE_PATH 覆盖。
 */
import puppeteer from 'puppeteer-core';
import { mkdirSync } from 'node:fs';

const EDGE = process.env.EDGE_PATH || 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const URL = process.argv[2] || 'http://localhost:4173/#/ImageDrop';
const OUT = process.argv[3] || './shots';
mkdirSync(OUT, { recursive: true });

// 在页面里执行；native 通过 puppeteer 参数注入，不能靠闭包（会被序列化丢掉）
function injectFakeApi(native) {
  const dir = 'D:\\tmp\\uploads';
  const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
  const ok = (name, path) => ({ ok: true, name, path, size: 2048, width: 800, height: 600, format: 'PNG', thumb: png });
  window.pywebview = { api: {
    getUploadDir: async () => 'D:\\Pictures\\pyflow-uploads',
    supportsNativeDrop: async () => native,
    getTable: async () => ({ dir }),
    listUploadImages: async () => ({ dir, files: [] }),
    saveLocalImages: async (d, paths) => ({ dir: d, results: paths.map((p) => ok(p.split('\\').pop(), p)) }),
    saveDroppedImages: async (d, items) => ({ dir: d, results: items.map((it) => ok(it.name, d + '\\' + it.name)) }),
    chooseUploadDir: async () => dir,
    openUploadDir: async () => dir,
    openPicFiles: async () => [],
    upsertTable: async () => true,
  } };
}

const errors = [];
const browser = await puppeteer.launch({ executablePath: EDGE, headless: true, args: ['--disable-gpu'] });

async function open(withApi, native) {
  const page = await browser.newPage();
  await page.setViewport({ width: 1100, height: 950 });
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
  if (withApi) await page.evaluateOnNewDocument(injectFakeApi, native);
  await page.goto(URL, { waitUntil: 'networkidle2' });
  await new Promise((r) => setTimeout(r, 900));
  return page;
}

const p0 = await open(false, false);
console.log('A 无 api:', JSON.stringify(await p0.evaluate(() => ({
  disabled: document.querySelector('.drop')?.classList.contains('drop-disabled'),
  title: document.querySelector('.drop-title')?.textContent?.trim(),
}))));
await p0.screenshot({ path: OUT + '/1-locked.png' });

const p1 = await open(true, true);
console.log('B 原生模式:', JSON.stringify(await p1.evaluate(() => ({
  tag: document.querySelector('.arco-tag')?.textContent?.trim(),
  disabled: document.querySelector('.drop')?.classList.contains('drop-disabled'),
  hook: typeof window.__pyflowNativeDrop,
}))));
console.log('B 原生回调:', JSON.stringify(await p1.evaluate(async () => {
  await window.__pyflowNativeDrop([
    { name: '拖入A.png', path: 'D:\\Desktop\\拖入A.png' },
    { name: '拖入B.jpg', path: 'D:\\Desktop\\拖入B.jpg' },
  ]);
  await new Promise((r) => setTimeout(r, 600));
  return {
    names: [...document.querySelectorAll('.item-name')].map((n) => n.textContent.trim()),
    thumbs: document.querySelectorAll('.thumb:not(.thumb-empty)').length,
  };
})));
await p1.screenshot({ path: OUT + '/2-native.png' });

const p2 = await browser.newPage();
await p2.setViewport({ width: 1100, height: 950 });
await p2.evaluateOnNewDocument(() => {
  window.__calls = 0;
  window.pywebview = { api: {
    getUploadDir: async () => 'D:\\Pictures\\pyflow-uploads',
    supportsNativeDrop: async () => true,
    getTable: async () => null,                       // 没选过目录
    listUploadImages: async () => ({ dir: '', files: [] }),
    saveLocalImages: async () => { window.__calls++; return { dir: '', results: [] }; },
    chooseUploadDir: async () => null,
    openUploadDir: async () => null,
    openPicFiles: async () => [],
    upsertTable: async () => true,
  } };
});
await p2.goto(URL, { waitUntil: 'networkidle2' });
await new Promise((r) => setTimeout(r, 800));
console.log('C 未选目录守卫:', JSON.stringify(await p2.evaluate(async () => {
  await window.__pyflowNativeDrop([{ name: 'x.png', path: 'D:\\x.png' }]);
  return {
    disabled: document.querySelector('.drop')?.classList.contains('drop-disabled'),
    calls: window.__calls,
  };
})));
await p2.screenshot({ path: OUT + '/3-guard.png' });

console.log('错误:', errors.length ? errors.join(' | ') : '无');
await browser.close();
