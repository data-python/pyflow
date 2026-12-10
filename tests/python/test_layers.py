"""分层守卫：依赖方向错了，这里先红。

规则只有两条：

1. `pyapp/core/` 里的任何文件都不许出现 samples —— 地基不认识示例。
2. 顶层入口（api.py、p30_mcp.py）引用 samples 必须包在 try/except 里，
   这样删掉 samples 整包时它们靠 Missing 降级，而不是 import 就崩。

反向（samples 引用 core）是允许的，不用检查。
"""

import ast
from pathlib import Path

import pytest

PYAPP = Path(__file__).resolve().parents[2] / 'pyapp'


def parse(path):
    return ast.parse(path.read_text(encoding='utf-8'), filename=str(path))


def module_names(tree):
    """这份文件 import 了哪些模块名（含 from X import Y 里的 X）。"""
    names = set()
    for node in ast.walk(tree):
        if isinstance(node, ast.Import):
            names.update(alias.name for alias in node.names)
        elif isinstance(node, ast.ImportFrom):
            if node.module:
                names.add(node.module)
    return names


def test_core_不认识_samples():
    offenders = []
    for path in sorted((PYAPP / 'core').glob('*.py')):
        bad = {name for name in module_names(parse(path)) if name.split('.')[0] == 'samples'}
        if bad:
            offenders.append(f'{path.name}: {sorted(bad)}')

    assert not offenders, 'core 里出现了对 samples 的引用：' + '; '.join(offenders)


def _sample_imports_outside_try(tree):
    """找出裸写在模块顶层的 samples 引用（没被 try 包住的）。"""
    bare = []

    for node in tree.body:
        if isinstance(node, ast.Try):
            continue  # try 里的放过：那是刻意做的降级

        for child in ast.walk(node):
            if isinstance(child, ast.Import):
                bare += [alias.name for alias in child.names if alias.name.split('.')[0] == 'samples']
            elif isinstance(child, ast.ImportFrom) and child.module:
                if child.module.split('.')[0] == 'samples':
                    bare.append(child.module)

    return bare


@pytest.mark.parametrize('entry', ['api.py', 'p30_mcp.py'])
def test_入口引用_samples_必须可降级(entry):
    tree = parse(PYAPP / entry)
    bare = _sample_imports_outside_try(tree)
    assert not bare, (
        f'{entry} 顶层裸引用了 {bare}，删掉 samples 后 import 阶段就会崩；'
        '应该包进 try/except 并降级成 core.registry.Missing'
    )


def test_删除samples后核心模块仍可导入():
    """真删不了（跑测试时还在），改为验证降级路径本身可用。"""
    from core.registry import MISSING_CODE, Missing

    fake = Missing('samples.demo')
    assert not fake, 'Missing 应该判假，方便调用点写 if module:'

    result = fake.anything({'x': 1})
    assert result['ok'] is False
    assert result['code'] == MISSING_CODE
