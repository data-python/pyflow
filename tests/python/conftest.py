import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
PYAPP = ROOT / 'pyapp'

# api.py 运行时以 pyapp 为工作目录，用例这里补齐同样的导入路径
for path in (ROOT, PYAPP):
    if str(path) not in sys.path:
        sys.path.insert(0, str(path))
