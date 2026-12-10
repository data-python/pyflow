# -*- coding: utf-8 -*-
'''MCP 侧手写图工具：两阶段确认、字体/目录校验、不覆盖、缺依赖降级。'''

import os
import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'pyapp'))

import p30_mcp as mcp  # noqa: E402


@pytest.fixture()
def tool():
    instance = mcp.CapabilityTool()
    yield instance
    instance.close()


@pytest.fixture()
def font(tmp_path):
    path = tmp_path / 'fake.ttf'
    path.write_bytes(b'\x00\x01\x00\x00')
    return str(path)


class FakeEngine:
    '''真渲染要手写算法，这里只验证状态机：目标路径按文本命名，写个小文件冒充。'''

    def __init__(self, name='假手写.webp'):
        self.name = name

    def handwrite_target(self, text, output_dir=None):
        directory = output_dir or os.path.expanduser('~')
        return os.path.join(directory, self.name)

    def get_handwrite(self, text, font_path, output_dir):
        path = self.handwrite_target(text, output_dir)
        Path(path).write_bytes(b'RIFFxxxxWEBPVP8 ')
        return path


@pytest.fixture()
def fake_engine(monkeypatch):
    engine = FakeEngine()
    monkeypatch.setattr(mcp, '_handwrite_engine', lambda: engine)
    monkeypatch.setattr(mcp, '_saved_handwrite_settings', lambda: {})
    return engine


def _approve(tool, confirm_id):
    found = tool.store.inspect(confirm_id)
    assert found['ok']
    return tool.store.decide(confirm_id, found['record']['token'], 'approve')


def test_missing_deps(monkeypatch, tool, tmp_path, font):
    monkeypatch.setattr(mcp, '_handwrite_engine', lambda: None)
    result = tool.dispatch('handwrite_render_confirm', {
        'text': '你好', 'outputDir': str(tmp_path), 'fontPath': font,
    })
    assert result['code'] == 'MISSING_DEPS'


def test_text_validation(tool, fake_engine, tmp_path, font):
    empty = tool.dispatch('handwrite_render_confirm', {'text': '  ', 'outputDir': str(tmp_path)})
    assert empty['code'] == 'INVALID_INPUT'
    long_text = '字' * (mcp.MAX_HANDWRITE_TEXT + 1)
    too_long = tool.dispatch('handwrite_render_confirm', {
        'text': long_text, 'outputDir': str(tmp_path), 'fontPath': font,
    })
    assert too_long['code'] == 'TEXT_TOO_LONG'
    assert too_long['limit'] == mcp.MAX_HANDWRITE_TEXT


def test_output_dir_must_be_absolute(tool, fake_engine, font):
    result = tool.dispatch('handwrite_render_confirm', {
        'text': '你好', 'outputDir': 'out', 'fontPath': font,
    })
    assert result['code'] == 'INVALID_INPUT'


def test_font_must_exist_and_be_font(tool, fake_engine, tmp_path, font):
    missing = tool.dispatch('handwrite_render_confirm', {
        'text': '你好', 'outputDir': str(tmp_path), 'fontPath': str(tmp_path / 'nope.ttf'),
    })
    assert missing['code'] == 'INVALID_FONT'
    wrong_ext = tool.dispatch('handwrite_render_confirm', {
        'text': '你好', 'outputDir': str(tmp_path), 'fontPath': font,
    })
    # .ttf 通过；再试一个非字体扩展名
    assert wrong_ext['code'] == 'NEED_CONFIRM'
    other = tmp_path / 'note.txt'
    other.write_text('x', encoding='utf-8')
    not_font = tool.dispatch('handwrite_render_confirm', {
        'text': '你好', 'outputDir': str(tmp_path), 'fontPath': str(other),
    })
    assert not_font['code'] == 'INVALID_FONT'


def test_font_falls_back_to_saved_settings(monkeypatch, tool, tmp_path, font):
    engine = FakeEngine()
    monkeypatch.setattr(mcp, '_handwrite_engine', lambda: engine)
    monkeypatch.setattr(mcp, '_saved_handwrite_settings', lambda: {'fontPath': font, 'outPath': str(tmp_path)})
    result = tool.dispatch('handwrite_render_confirm', {'text': '你好', 'outputDir': str(tmp_path)})
    assert result['code'] == 'NEED_CONFIRM'


def test_no_saved_font_asks_for_one(tool, fake_engine, tmp_path):
    result = tool.dispatch('handwrite_render_confirm', {'text': '你好', 'outputDir': str(tmp_path)})
    assert result['code'] == 'NEED_FONT'


def test_refuses_to_overwrite(tool, fake_engine, tmp_path, font):
    (tmp_path / fake_engine.name).write_bytes(b'exists')
    result = tool.dispatch('handwrite_render_confirm', {
        'text': '你好', 'outputDir': str(tmp_path), 'fontPath': font,
    })
    assert result['code'] == 'OUTPUT_EXISTS'
    assert Path(result['path']).read_bytes() == b'exists'


def test_two_phase_writes_image(tool, fake_engine, tmp_path, font):
    first = tool.dispatch('handwrite_render_confirm', {
        'text': '你好', 'outputDir': str(tmp_path), 'fontPath': font, 'purpose': '便签',
    })
    assert first['code'] == 'NEED_CONFIRM'
    assert first['confirmId']
    assert first['chars'] == 2
    target = Path(first['path'])
    assert target.exists() is False

    pending = tool.dispatch('handwrite_render_confirm', {
        'text': '你好', 'outputDir': str(tmp_path), 'fontPath': font, 'confirmId': first['confirmId'],
    })
    assert pending['code'] == 'CONFIRM_PENDING'

    assert _approve(tool, first['confirmId'])['ok']
    done = tool.dispatch('handwrite_render_confirm', {
        'text': '你好', 'outputDir': str(tmp_path), 'fontPath': font, 'confirmId': first['confirmId'],
    })
    assert done['ok'] is True
    assert done['path'] == str(target)
    assert target.exists()
    assert done['pages'] == 1
    assert done['bytes'] > 0


def test_confirm_is_bound_to_text(tool, fake_engine, tmp_path, font):
    first = tool.dispatch('handwrite_render_confirm', {
        'text': '你好', 'outputDir': str(tmp_path), 'fontPath': font,
    })
    assert _approve(tool, first['confirmId'])['ok']
    forged = tool.dispatch('handwrite_render_confirm', {
        'text': '换一句', 'outputDir': str(tmp_path), 'fontPath': font, 'confirmId': first['confirmId'],
    })
    assert forged['code'] == 'CONFIRM_MISMATCH'
    assert Path(fake_engine.handwrite_target('换一句', str(tmp_path))).exists() is False


def test_confirm_page_mentions_text_and_output(tool, fake_engine, tmp_path, font):
    first = tool.dispatch('handwrite_render_confirm', {
        'text': '明天开会', 'outputDir': str(tmp_path), 'fontPath': font, 'purpose': '便签',
    })
    record = tool.store.inspect(first['confirmId'])['record']
    html = mcp.render_confirm_page(record)
    assert '确认生成手写图片' in html
    assert '明天开会' in html
    assert '便签' in html


SYSTEM_FONT = '/usr/share/fonts/truetype/arphic-gkai00mp/gkai00mp.ttf'


@pytest.mark.skipif(not os.path.isfile(SYSTEM_FONT), reason='本机没有可用的中文字体')
def test_real_render_with_handright(tool, monkeypatch, tmp_path):
    pytest.importorskip('handright', reason='handright 按独立 requirements 安装')
    monkeypatch.setattr(mcp, '_saved_handwrite_settings', lambda: {})
    first = tool.dispatch('handwrite_render_confirm', {
        'text': '你好', 'outputDir': str(tmp_path), 'fontPath': SYSTEM_FONT,
    })
    assert first['code'] == 'NEED_CONFIRM'
    assert _approve(tool, first['confirmId'])['ok']
    done = tool.dispatch('handwrite_render_confirm', {
        'text': '你好', 'outputDir': str(tmp_path), 'fontPath': SYSTEM_FONT, 'confirmId': first['confirmId'],
    })
    assert done['ok'] is True, done
    image = Path(done['path'])
    assert image.exists() and image.suffix == '.webp'
    assert image.stat().st_size > 0
