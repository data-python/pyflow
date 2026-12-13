#!/usr/bin/env python3
# -*- coding: utf-8 -*-
'''
FilePath: pyapp/utils/p15_image_upload_utils.py
Description: 图片拖拽/选择上传的落盘逻辑（纯本地，无远端服务）
usage: 前端把文件内容转成 base64 传进来，或直接传本地路径，统一落到指定目录
'''

import base64
import io
import os
import re
import shutil
from pathlib import Path

from PIL import Image, ImageOps, UnidentifiedImageError

# 固定默认目录：~/Pictures/pyflow-uploads（Windows/macOS 都有 Pictures）
DEFAULT_DIR = Path.home() / 'Pictures' / 'pyflow-uploads'

# base64 解出来超过这个大小就不收，避免前端一次性塞爆内存
MAX_BYTES = 50 * 1024 * 1024

# 预览：原图不超过这个大小就直接发原始字节（gif 才保得住动画），超了才缩图
PREVIEW_RAW_MAX = 12 * 1024 * 1024
# 缩图后的最长边（viewer 里再放大就是糊的了，够看细节即可）
PREVIEW_MAX_EDGE = 1600

# 浏览器能直接画的格式，才走原图直发；tiff 之类只能先转 JPEG
RAW_MIME = {
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.gif': 'image/gif',
    '.webp': 'image/webp',
    '.bmp': 'image/bmp',
    '.ico': 'image/x-icon',
}

# Pillow 识别出的格式 -> 落盘扩展名
EXT_BY_FORMAT = {
    'PNG': '.png',
    'JPEG': '.jpg',
    'GIF': '.gif',
    'WEBP': '.webp',
    'BMP': '.bmp',
    'TIFF': '.tiff',
    'ICO': '.ico',
}

_ILLEGAL = re.compile(r'[<>:"/\\|?*\x00-\x1f]')

# 只收静态图片。扩展名先挡一道，省得把 mp4/pdf 拖进来时抛 Pillow 的原始异常
IMAGE_EXTS = ('.png', '.jpg', '.jpeg', '.gif', '.webp', '.bmp')
NOT_IMAGE_MSG = '不是图片文件（只收 png / jpg / jpeg / gif / webp / bmp）'


def _check_ext(name):
    ext = os.path.splitext(name or '')[1].lower()
    if ext not in IMAGE_EXTS:
        raise ValueError(NOT_IMAGE_MSG)


def default_dir():
    return str(DEFAULT_DIR)


def ensure_dir(dir_path):
    target = Path(dir_path).expanduser() if dir_path else DEFAULT_DIR
    target.mkdir(parents=True, exist_ok=True)
    return target


def safe_name(name, ext):
    '''清掉非法字符、限长，并保证扩展名和真实格式一致'''
    stem = os.path.splitext(os.path.basename(name or 'image'))[0]
    stem = _ILLEGAL.sub('_', stem).strip(' .')[:80] or 'image'
    return stem + ext


def unique_path(target_dir, filename):
    candidate = target_dir / filename
    if not candidate.exists():
        return candidate
    stem, ext = os.path.splitext(filename)
    for i in range(1, 1000):
        candidate = target_dir / f'{stem}-{i}{ext}'
        if not candidate.exists():
            return candidate
    raise RuntimeError(f'{target_dir} 下同名文件过多: {filename}')


def _decode_payload(payload):
    '''接受 data URL 或裸 base64；返回 bytes'''
    if isinstance(payload, str) and payload.startswith('data:'):
        payload = payload.split(',', 1)[-1]
    return base64.b64decode(payload, validate=False)


def _jpeg_data_url(img, limit, quality):
    '''把 Pillow 图压到白底 JPEG data URL：缩略图和预览共用一套处理'''
    img = img.convert('RGBA')
    img.thumbnail(limit)
    canvas = Image.new('RGBA', img.size, (255, 255, 255, 255))
    canvas.alpha_composite(img)
    buf = io.BytesIO()
    canvas.convert('RGB').save(buf, 'JPEG', quality=quality, optimize=True)
    return 'data:image/jpeg;base64,' + base64.b64encode(buf.getvalue()).decode()


def _thumb_data_url(raw):
    '''给前端返回一个小缩略图：file:// 被 WebView 拦截，只能走 data URL'''
    with Image.open(io.BytesIO(raw)) as img:
        return _jpeg_data_url(img, (96, 96), 70)


def preview_data_url(image_path, max_edge=PREVIEW_MAX_EDGE):
    '''预览用的大图 data URL。

    页面里的 <img> 只能用 data URL（file:// 被 WebView 拦），但缩略图只有 96px，
    直接拿去预览就是糊的。原图小于 PREVIEW_RAW_MAX 时直发原始字节（gif 动画、
    png 透明都原样保留），超了才等比缩到 max_edge 转 JPEG —— 50MB 的原图
    转成 base64 塞给渲染进程会直接卡死。
    '''
    path = Path(image_path or '').expanduser()
    if not path.is_file():
        raise ValueError('文件不存在或无权访问')
    ext = path.suffix.lower()
    raw = path.read_bytes()
    mime = RAW_MIME.get(ext)
    try:
        # 直发前只读文件头验真，不解码像素，大图也是毫秒级
        with Image.open(io.BytesIO(raw)) as img:
            width, height = img.size
        if mime and len(raw) <= PREVIEW_RAW_MAX:
            return {'ok': True, 'src': f'data:{mime};base64,' + base64.b64encode(raw).decode(),
                    'name': path.name, 'path': str(path), 'width': width, 'height': height,
                    'size': len(raw), 'scaled': False}
        with Image.open(path) as img:
            img = ImageOps.exif_transpose(img)
            width, height = img.size
            src = _jpeg_data_url(img, (max_edge, max_edge), 88)
    except UnidentifiedImageError:
        raise ValueError(NOT_IMAGE_MSG) from None
    except OSError as ex:
        raise ValueError(f'图片已损坏或读取失败：{ex}') from None
    return {'ok': True, 'src': src, 'name': path.name, 'path': str(path),
            'width': width, 'height': height, 'size': len(raw), 'scaled': True}


def _save_bytes(raw, original_name, target_dir):
    _check_ext(original_name)
    if len(raw) > MAX_BYTES:
        raise ValueError(f'超过 {MAX_BYTES // 1024 // 1024}MB 限制')
    # 用 Pillow 验真并拿到真实格式，避免把改名后的 txt 当图片存进去
    try:
        with Image.open(io.BytesIO(raw)) as img:
            img.verify()
        with Image.open(io.BytesIO(raw)) as img:
            fmt = (img.format or '').upper()
            width, height = img.size
    except UnidentifiedImageError:
        raise ValueError(NOT_IMAGE_MSG) from None
    except OSError as ex:  # 截断/损坏的图片
        raise ValueError(f'图片已损坏或读取失败：{ex}') from None
    if fmt not in EXT_BY_FORMAT:
        raise ValueError(f'不支持的图片格式: {fmt or "未知"}')
    path = unique_path(target_dir, safe_name(original_name, EXT_BY_FORMAT[fmt]))
    path.write_bytes(raw)
    return {'ok': True, 'name': path.name, 'path': str(path), 'size': len(raw),
            'width': width, 'height': height, 'format': fmt, 'thumb': _thumb_data_url(raw)}


def save_base64_images(dir_path, items):
    '''items: [{'name': 'a.png', 'data': 'data:image/png;base64,...'}]'''
    target = ensure_dir(dir_path)
    results = []
    for item in items or []:
        name = (item or {}).get('name') or 'image'
        try:
            results.append(_save_bytes(_decode_payload(item.get('data')), name, target))
        except Exception as ex:  # 单个失败不影响其它文件
            results.append({'ok': False, 'name': name, 'error': str(ex)})
    return {'dir': str(target), 'results': results}


def save_local_images(dir_path, paths):
    '''items 来自文件选择器，已经有本地路径，直接复制'''
    target = ensure_dir(dir_path)
    results = []
    for src in paths or []:
        src_path = Path(src)
        try:
            if src_path.is_dir():
                raise ValueError('这是一个文件夹，请拖具体图片文件')
            if not src_path.is_file():
                raise ValueError('文件不存在或无权访问')
            raw = src_path.read_bytes()
            results.append(_save_bytes(raw, src_path.name, target))
        except Exception as ex:
            results.append({'ok': False, 'name': src_path.name or str(src),
                            'error': str(ex)})
    return {'dir': str(target), 'results': results}


def list_images(dir_path, with_thumb=True, thumb_limit=20):
    '''列出目录里已有的图片，给页面做"已经上传过什么"的展示'''
    target = ensure_dir(dir_path)
    allowed = {e.lstrip('.') for e in EXT_BY_FORMAT.values()}
    files = []
    for p in sorted(target.iterdir(), key=lambda x: x.stat().st_mtime, reverse=True):
        if not (p.is_file() and p.suffix.lstrip('.').lower() in allowed):
            continue
        stat = p.stat()
        item = {'name': p.name, 'path': str(p), 'size': stat.st_size,
                'mtime': int(stat.st_mtime)}
        # 顺带生成缩略图，页面里才能真的看到图，而不是一排 "IMG" 占位
        if with_thumb and len(files) < thumb_limit and stat.st_size <= MAX_BYTES:
            try:
                item['thumb'] = _thumb_data_url(p.read_bytes())
            except Exception:  # 单张读失败不影响整个列表
                pass
        files.append(item)
    return {'dir': str(target), 'files': files}


def open_dir(dir_path):
    '''在资源管理器 / Finder 里打开目录'''
    target = ensure_dir(dir_path)
    if os.name == 'nt':
        os.startfile(str(target))  # noqa: S606  Windows 专用
    elif os.uname().sysname == 'Darwin':
        os.system(f'open "{target}"')
    else:
        os.system(f'xdg-open "{target}"')
    return str(target)
