'''预览大图的 data URL：能直发的原图直发（保住 gif 动画），超限或浏览器画不了的格式才转 JPEG。'''

import base64
import io
import os
import sys

import pytest
from PIL import Image

sys.path.insert(0, os.path.join(os.path.dirname(__file__), '..', '..', 'pyapp'))

import utils.p15_image_upload_utils as upload_utils


def _png(path, size=(120, 80), color=(220, 40, 40)):
    Image.new('RGB', size, color).save(path, 'PNG')
    return path


def test_small_image_sent_as_original_bytes(tmp_path):
    src = _png(tmp_path / 'a.png')
    res = upload_utils.preview_data_url(str(src))

    assert res['ok'] is True
    assert res['scaled'] is False
    assert res['name'] == 'a.png'
    assert (res['width'], res['height']) == (120, 80)
    assert res['src'].startswith('data:image/png;base64,')
    # 直发就是原字节，不是重新编码的
    assert base64.b64decode(res['src'].split(',', 1)[1]) == src.read_bytes()


def test_gif_keeps_its_own_mime(tmp_path):
    '''gif 走原图直发，动画才不会被 JPEG 重编码抹掉'''
    src = tmp_path / 'a.gif'
    Image.new('P', (60, 60)).save(src, 'GIF')
    res = upload_utils.preview_data_url(str(src))
    assert res['src'].startswith('data:image/gif;base64,')


def test_oversized_image_is_scaled_to_jpeg(tmp_path, monkeypatch):
    monkeypatch.setattr(upload_utils, 'PREVIEW_RAW_MAX', 512)
    src = _png(tmp_path / 'big.png', (400, 300))

    res = upload_utils.preview_data_url(str(src), max_edge=100)

    assert res['scaled'] is True
    # 报的是原图尺寸，前端标题栏要显示这个，不是缩完的尺寸
    assert (res['width'], res['height']) == (400, 300)
    assert res['src'].startswith('data:image/jpeg;base64,')
    with Image.open(io.BytesIO(base64.b64decode(res['src'].split(',', 1)[1]))) as img:
        assert max(img.size) == 100
        # 等比缩放，不能把 4:3 拉成别的比例
        assert img.size == (100, 75)


def test_tiff_is_converted_because_browsers_cannot_draw_it(tmp_path):
    src = tmp_path / 'a.tiff'
    Image.new('RGB', (50, 40), (10, 10, 10)).save(src, 'TIFF')

    res = upload_utils.preview_data_url(str(src))

    assert res['scaled'] is True
    assert res['src'].startswith('data:image/jpeg;base64,')


def test_missing_file_raises(tmp_path):
    with pytest.raises(ValueError, match='文件不存在'):
        upload_utils.preview_data_url(str(tmp_path / 'nope.png'))


def test_broken_image_raises(tmp_path):
    broken = tmp_path / 'broken.png'
    broken.write_bytes(b'not an image at all')
    with pytest.raises(ValueError):
        upload_utils.preview_data_url(str(broken))
