# 第三方组件与许可声明（Linux 打包版）

本目录随 Linux 打包产物一起分发（位于 `_internal/LICENSES/`）。pyflow 自身的代码不在此列，仅声明随包分发的第三方组件。

## Qt / PySide6（LGPL-3.0）

| 组件 | 版本 | 许可 | 二进制位置 |
| --- | --- | --- | --- |
| PySide6 / PySide6-Essentials / PySide6-WebEngine / shiboken6 | 6.12.1 | LGPL-3.0-only（或商业授权，本项目按 LGPL 使用） | `_internal/PySide6/*.abi3.so` |
| Qt 6 基础库（Core / Gui / Widgets / Network / Quick / Qml 等） | 6.12.1 | LGPL-3.0-only | `_internal/PySide6/Qt/lib/libQt6*.so.6` |

全文见同目录 `LGPL-3.0-only.txt` 与 `GPL-3.0-only.txt`（LGPLv3 以 GPLv3 为基础，两份需一并提供）。

对应版本源码：

- Qt 6.12.1 子模块源码：https://download.qt.io/official_releases/qt/6.12/6.12.1/submodules/
- PySide6 6.12.1 源码：https://download.qt.io/official_releases/QtForPython/pyside6/PySide6-6.12.1-src/

## Qt WebEngine（LGPL-3.0 + Chromium 第三方许可）

QtWebEngine 由 Qt 自身部分与 Chromium 组成。Qt 部分按 **LGPL-3.0** 使用（Qt 官方在商业 / LGPLv3 / GPLv3 / GPLv2 之间四选一，本项目选 LGPLv3）；Chromium 部分的最严许可为 LGPL-2.1，其余第三方许可清单见 Qt 官方 `qtwebengine-licensing` 文档。

二进制：`_internal/PySide6/Qt/lib/libQt6WebEngineCore.so.6`、`_internal/PySide6/Qt/libexec/QtWebEngineProcess`、`_internal/PySide6/Qt/resources/*.pak`。

## 其它随包运行的第三方库

| 组件 | 许可 |
| --- | --- |
| pywebview | BSD-3-Clause |
| qtpy | MIT |
| paramiko | LGPL-2.1 |
| Pillow | MIT-CMU |
| pypdf | BSD-3-Clause |
| beautifulsoup4 | MIT |
| requests | Apache-2.0 |
| cryptography | Apache-2.0 OR BSD-3-Clause |
| tinydb | MIT |
| tinyaes | MIT |
| removebg | MIT |
| gne | MIT |

paramiko 为纯 Python 库，以模块形式存放于产物内，未与 pyflow 代码合并；如需替换，直接覆盖 `_internal/` 下的同名模块即可，不影响其它部分。

## PyInstaller bootloader（GPL-2.0+ 附特例）

产物可执行文件的前导部分（bootloader）来自 PyInstaller，许可是 **GPLv2-or-later with a special exception**。该特例明文允许分发由 PyInstaller 打包的专有/商业程序，因此它不会使 pyflow 自身代码受 GPL 约束。bootloader 的源码与版本见 PyInstaller 仓库。

## pyflow 自身代码

不在本文件范围内。归属与使用条件见仓库根目录 `LICENSE`（MIT 许可）。

## 替换 Qt 库的说明（LGPL-3.0 第 4 条 (d)(1) / 第 6 条）

本产物未修改 Qt 或 PySide6 源码，Qt 库以独立 `.so` 文件形式存放，未与 pyflow 自身代码静态合并。用户可以：

1. 用自行编译或第三方提供的、接口兼容的 `libQt6*.so.6` 替换 `_internal/PySide6/Qt/lib/` 下的同名文件；
2. 替换后仍需满足 Qt 依赖的同名符号（ABI 兼容），否则程序可能无法启动——这是 ABI 兼容性的技术限制，不是许可限制；
3. pyflow 不阻止、也不附加任何条件于上述替换行为（不得反向工程的要求不适用于对 Qt 库本身的替换）。

替换后运行 `_internal/pyflow-<版本>` 即可验证；若因替换导致异常，属替换库自身问题。
