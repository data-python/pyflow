import os
import re

from PIL import Image, ImageFont

from handright import Template, handwrite


def _safe_name(text):
    '''文本直接当文件名会带 ? * : 等非法字符，截前 10 个字后清洗'''
    name = re.sub(r'[\\/:*?"<>|\s]+', '_', (text or '').strip())[:10]
    return name or 'handwrite'


def get_handwrite(text, fontPath, outputPath):
    if not outputPath:
        outputPath = os.path.join(os.path.expanduser('~'), 'Desktop')
    os.makedirs(outputPath, exist_ok=True)

    # text = "我能吞下玻璃而不伤身体。"
    template = Template(
        background=Image.new(mode='1', size=(1024, 2048), color=1),
        font=ImageFont.truetype(fontPath, size=100),
    )
    images = handwrite(text, template)

    img_out_path = os.path.join(outputPath, '{}.webp'.format(_safe_name(text)))
    for im in images:
        assert isinstance(im, Image.Image)
        im.save(img_out_path)
        break

    return img_out_path
