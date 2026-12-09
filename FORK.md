# Fork 前提示

pyflow 不是纯 MIT 代码：自身代码的授权以根目录 [LICENSE](LICENSE) 为准，二进制产物还叠加 Qt / PySide6 的 LGPL-3.0。本文件只汇总第三方组件的合规注意点，不构成额外授权。

只 fork 源码、不再分发二进制时，通常只需保留版权与许可声明；一旦分发产物，下面的 LGPL 义务就要一并满足。

## 会随产物分发的 LGPL 组件

- Qt / PySide6 / QtWebEngine：LGPL-3.0-only。产物中以独立 `.so` 存放，未与 pyflow 代码静态合并；再分发二进制时，保留 LGPL-3.0 / GPL-3.0 全文与版权声明，并确保接收方可以替换 Qt 库。
- paramiko：LGPL-2.1，纯 Python 模块，可直接覆盖替换。

## 不传染 pyflow 代码的组件

- PyInstaller bootloader：GPL-2.0-or-later with a special exception。该特例允许分发由 PyInstaller 打包的程序。

## 其它

- 完整清单、版本、二进制位置和替换步骤见 [pyapp/licenses/THIRD-PARTY.md](pyapp/licenses/THIRD-PARTY.md)。
- 分发产物时不要删除 `pyapp/licenses/THIRD-PARTY.md`、`LGPL-3.0-only.txt`、`GPL-3.0-only.txt`。
- 如果你修改并分发 pyflow 代码本身，先确认 [LICENSE](LICENSE) 是否允许；第三方许可不会替代 pyflow 代码授权。
