// 建 pyenv 虚拟环境并装 Python 依赖。
// 解释器挑选顺序：PYFLOW_PYTHON 环境变量 -> python3.14/py -3.14 -> python/python3
// 挑第一个版本 >= 3.11 的，避免被系统里残留的老解释器带偏。
import { spawnSync } from 'node:child_process';
import { existsSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const isWin = process.platform === 'win32';
const venv = join(root, 'pyenv');
const venvPython = isWin ? join(venv, 'Scripts', 'python.exe') : join(venv, 'bin', 'python');

const candidates = [
  process.env.PYFLOW_PYTHON && [process.env.PYFLOW_PYTHON],
  ['py', '-3.14'],
  ['python3.14'],
  ['py', '-3.13'],
  ['python'],
  ['python3'],
].filter(Boolean);

// 有 uv 的话优先用它管好的 3.14（uv python install 3.14）
const uvHit = spawnSync('uv', ['python', 'find', '3.14'], { cwd: root, encoding: 'utf8' });
if (uvHit.status === 0 && uvHit.stdout.trim()) {
  candidates.unshift([uvHit.stdout.trim()]);
}

function run(cmd, args, opts = {}) {
  // 不经过 shell，避免 Windows 下 cmd 把 -c 后面的引号吃掉
  return spawnSync(cmd, args, { cwd: root, stdio: 'inherit', ...opts });
}

function probe(cmd, args) {
  const r = spawnSync(cmd, [...args, '-c', 'import sys; print("%d.%d" % sys.version_info[:2])'], {
    cwd: root,
    encoding: 'utf8',
  });
  if (r.error || r.status !== 0) return null;
  const [major, minor] = (r.stdout || '').trim().split('.').map(Number);
  if (!major) return null;
  return { cmd, args, version: `${major}.${minor}`, ok: major === 3 && minor >= 11 };
}

let picked = null;
for (const c of candidates) {
  const [cmd, ...args] = c;
  const hit = probe(cmd, args);
  if (hit?.ok) {
    picked = hit;
    break;
  }
  if (hit) console.warn(`[init-python] 跳过 ${c.join(' ')}（Python ${hit.version} 太旧）`);
}

if (!picked) {
  console.error('[init-python] 没找到 Python >= 3.11。装一个 3.14 后重试，或用 PYFLOW_PYTHON 指定解释器。');
  process.exit(1);
}

console.log(`[init-python] 使用 ${[picked.cmd, ...picked.args].join(' ')}（${picked.version}）`);

if (existsSync(venv)) {
  console.log('[init-python] 删除旧 pyenv');
  rmSync(venv, { recursive: true, force: true });
}

if (run(picked.cmd, [...picked.args, '-m', 'venv', venv]).status !== 0) process.exit(1);
if (run(venvPython, ['-m', 'pip', 'install', '-U', 'pip', 'setuptools', 'wheel']).status !== 0) process.exit(1);
if (run(venvPython, ['-m', 'pip', 'install', '-r', join('pyapp', 'requirements.txt')]).status !== 0) process.exit(1);
// handright 的元数据还钉着 pillow<11，单独用 --no-deps 装
if (run(venvPython, ['-m', 'pip', 'install', '--no-deps', '-r', join('pyapp', 'requirements-handright.txt')]).status !== 0) {
  process.exit(1);
}

console.log(`[init-python] 完成：${venvPython}`);
