// 把 vditor 的运行时资源（lute / i18n / icons / 主题）落到 public 下，
// 让编辑器离线可用，不再去 unpkg 拉资源。pnpm run dev / build 前自动执行。
import { cp, rm, access } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const src = join(root, 'node_modules', 'vditor', 'dist');
const dest = join(root, 'public', 'vditor', 'dist');

try {
  await access(src);
} catch {
  console.error('[prepare-vditor] 没找到 node_modules/vditor，先执行 pnpm install');
  process.exit(1);
}

await rm(dest, { recursive: true, force: true });
await cp(src, dest, { recursive: true });
console.log('[prepare-vditor] 已同步 vditor 资源到 public/vditor/dist');
