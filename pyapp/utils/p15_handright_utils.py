import os
import re

from PIL import Image, ImageFont

from handright import Template, handwrite


def _safe_name(text):
    '''文本直接当文件名会带 ? * : 等非法字符，截前 10 个字后清洗'''
    name = re.sub(r'[\\/:*?"<>|\s]+', '_', (text or '').strip())[:10]
    return name or 'handwrite'


def handwrite_target(text, output_dir=None):
    '''这张文本会落到哪个文件：AI 能力要在动手前判断会不会覆盖已有图。'''
    directory = output_dir or os.path.join(os.path.expanduser('~'), 'Desktop')
    return os.path.join(directory, '{}.webp'.format(_safe_name(text)))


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

    img_out_path = handwrite_target(text, outputPath)
    for im in images:
        assert isinstance(im, Image.Image)
        im.save(img_out_path)
        break

    return img_out_path
