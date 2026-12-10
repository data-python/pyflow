#!/usr/bin/env python3
# -*- coding: utf-8 -*-
'''
把 pyapp/capabilities.py 的能力契约导出成 mcp/contract.json。

- MCP 服务只读这份快照，运行时不依赖 Python；
- `--check` 供 CI / 测试核对快照是否过期，过期返回 1。

用法：
    ./pyenv/bin/python scripts/export-capabilities.py
    ./pyenv/bin/python scripts/export-capabilities.py --check
'''

import argparse
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'pyapp'))

import capabilities  # noqa: E402

OUT = ROOT / 'mcp' / 'contract.json'


def dump(contract):
    return json.dumps(contract, ensure_ascii=False, indent=2, sort_keys=False) + '\n'


def main():
    parser = argparse.ArgumentParser(description='导出能力契约快照')
    parser.add_argument('--check', action='store_true', help='只核对，不改文件')
    args = parser.parse_args()

    text = dump(capabilities.export_contract())
    if args.check:
        current = OUT.read_text(encoding='utf-8') if OUT.exists() else ''
        if current != text:
            print('mcp/contract.json 已过期，请运行 scripts/export-capabilities.py', file=sys.stderr)
            return 1
        print('mcp/contract.json 与契约一致')
        return 0

    OUT.write_text(text, encoding='utf-8')
    print(f'已写入 {OUT.relative_to(ROOT)}（{len(text)} 字符）')
    return 0


if __name__ == '__main__':
    sys.exit(main())
