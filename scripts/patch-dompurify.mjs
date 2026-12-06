// 把 monaco 内置的 DOMPurify 副本换成当前 npm 上的安全版本。
//
// 背景：monaco-editor 0.58.0 并不 import 依赖里的 dompurify，而是自带一份
// vendored 副本（esm/vs/base/browser/dompurify/dompurify.js，3.4.17）。
// 3.4.x 有 SAFE_FOR_TEMPLATES 绕过类公告（GHSA-qm7q-q8h9-jg8q 等），
// 只加 overrides 只能让 npm audit 归零，打进包的还是旧副本。
//
// 两份文件结构一致（同为 createDOMPurify() 的默认导出），可以直接整文件替换。
// 每次 install 后自动跑，已是最新则跳过。
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const monacoCopy = join(root, 'node_modules/monaco-editor/esm/vs/base/browser/dompurify/dompurify.js');
const freshPkg = join(root, 'node_modules/dompurify/package.json');
const freshEs = join(root, 'node_modules/dompurify/dist/purify.es.mjs');

if (!existsSync(monacoCopy) || !existsSync(freshEs)) {
  console.log('[patch-dompurify] 未安装 monaco-editor 或 dompurify，跳过');
  process.exit(0);
}

const freshVersion = JSON.parse(readFileSync(freshPkg, 'utf8')).version;
const current = readFileSync(monacoCopy, 'utf8');
const vendored = (current.match(/DOMPurify\.version = "([\d.]+)"/) || [])[1];

if (vendored === freshVersion) {
  console.log(`[patch-dompurify] monaco 内置副本已是 ${vendored}，跳过`);
  process.exit(0);
}

const replacement = readFileSync(freshEs, 'utf8')
  .replace(/\n\/\/# sourceMappingURL=.*$/m, '\n');

if (!replacement.includes('export { purify_default as default }')) {
  console.error('[patch-dompurify] 新版 dompurify 的导出形态变了，停止替换');
  process.exit(1);
}

writeFileSync(monacoCopy, replacement, 'utf8');
console.log(`[patch-dompurify] monaco 内置 DOMPurify ${vendored ?? '未知'} -> ${freshVersion}`);
