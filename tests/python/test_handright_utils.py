import pytest

pytest.importorskip('handright', reason='handright 按独立 requirements 安装，缺包时跳过')

from utils.p61_handright_utils import _safe_name


@pytest.mark.parametrize(
    'text, expected',
    [
        ('我的/文件 名', '我的_文件_名'),
        # 非法字符替换完按前 10 个字截断
        ('a:b*c?d"e<f>g|h\\i', 'a_b_c_d_e_'),
        ('  前后空格  ', '前后空格'),
        ('', 'handwrite'),
        ('   ', 'handwrite'),
        ('0123456789ABCDEF', '0123456789'),
    ],
)
def test_safe_name(text, expected):
    assert _safe_name(text) == expected
