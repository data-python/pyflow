import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
PYAPP = ROOT / 'pyapp'

# api.py 运行时以 pyapp 为工作目录，用例这里补齐同样的导入路径
for path in (ROOT, PYAPP):
    if str(path) not in sys.path:
        sys.path.insert(0, str(path))

import pytest

import p00_home


@pytest.fixture(autouse=True)
def isolated_pyflow_home(tmp_path):
    '''所有用例把配置根目录指到 tmp_path，不碰开发者真实的 ~/.pyflow。'''
    p00_home.set_home(str(tmp_path))
    yield
    p00_home.reset()
