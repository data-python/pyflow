# 方案：PySide6 替换 PyQt5（Linux 端 GPL 规避）

状态：已落地（代码已改、本机实测通过）；余量与合规物料见 §4

调研与实测时间 2026-12-07，环境：Ubuntu 22.04 / Python 3.14.10 / pywebview 6.2.1 / PyInstaller 6.22.3

## 1. 结论

| 判断 | 依据 |
| --- | --- |
| PyQt5 必须换掉 | PyQt 与 PyQt-WebEngine 只有 GPLv3 或 Riverbank 商业授权，**没有 LGPL**；把 .so 打进二进制即整包传染 GPL（Riverbank license FAQ 原文） |
| 换 PySide6 能解 | PySide6 是 Qt 官方 LGPLv3 绑定；Qt WebEngine 的 Qt 部分在商业 / LGPLv3 / GPLv3 / GPLv2 之间四选一，选 LGPLv3 即可，Chromium 部分最严只到 LGPL 2.1 |
| LGPL 剩余义务不高 | 动态链接（onedir 下 `.so` 分开存放，天然满足）、随包附 LGPLv3 文本与 Qt/PySide 声明、不阻止用户替换库 |
| 业务代码不用动 | `pyapp` 里只有 `api.py` / `main.py` 两处 `import webview`，没有一处直接调 Qt；pywebview 的 qt 后端全程走 qtpy，官方带 `pyside6` extra |

## 2. 实测数据（同一台机、同一份前端 dist）

| 项 | PyQt5（改前） | PySide6（改后） | 变化 |
| --- | --- | --- | --- |
| Linux onedir 体积 | 538 MB | 706 MB | **+168 MB（+31%）** |
| 其中 Qt 目录 | 377 MB | 517 MB | +140 MB |
| glibc 下限 | 2.17 | **2.34** | Ubuntu 20.04 / Debian 11 / RHEL 8 不再支持 |
| xcb 平台插件 | 不依赖 libxcb-cursor | **必需 libxcb-cursor.so.0** | 已随包打进 `_internal/` |
| xvfb 冒烟 | — | 起窗正常；`index.html` 200/417B、`lute.min.js` 200/3.74MB | 通过 |

体积为什么涨：Qt6 的 `libQt6WebEngineCore` 由 189 MB → 196 MB，且强制带 `libicudata` 30.6 MB、`libQt6Quick/Qml` 系列（WebEngineCore 直接 ldd 到，砍不掉）、`Quick3D*/ShaderTools/LabsStyleKit` 一批 hook 收进来的库。

## 3. 改动的文件

| 文件 | 改动 |
| --- | --- |
| `pyapp/requirements.txt` | `PyQt5` / `PyQtWebEngine` → `PySide6-Essentials==6.12.1` + `PySide6-WebEngine==6.12.1.140`（仍限 `sys_platform == "linux"`） |
| `pyapp/spec/linux.spec` | `hiddenimports` 换成 `PySide6.*`；`excludes` 加 `PyQt5/PyQt6/PySide2`；新增 `libxcb-cursor.so.0` 存在性守卫 |
| `.github/workflows/build.yml` | 打包前新增「安装 Linux 运行库」装 `libxcb-cursor0`（必须在打包前，PyInstaller 只收构建机上存在的 .so）；冒烟 apt 列表补同名包 |
| `README.md` | 运行环境补 Linux 三条：PySide6/LGPL、glibc 2.34、libxcb-cursor0 |
| `vite.config.js` | 注释里的 PyQt5 改 PySide6（watch 忽略 build/ 的理由） |

两个坑值得记：

1. **PyInstaller 会因 `multiple Qt bindings packages` 直接中断**。pywebview 的 qt 后端留着 `from PyQt5.QtNetwork ...` 的 QtWebKit 兜底分支；再加上 pip 卸载 PyQt5 后会残留一个空的 `site-packages/PyQt5/`（namespace package 还能 import 成功），hook-PyQt5 照跑。解法是 `excludes` 显式排除三个绑定名（已做），本地换环境时把残留目录删掉。
2. **`PySide6_Addons` 不能剥**。它虽然只被 `PySide6-WebEngine` 的元数据声明，但 `PySide6/__init__.py` 就在 Addons 轮子里，剥掉它 qtpy 直接 `QtBindingsNotFoundError`。所以默认安装即正确，产物里没 import 到的 Addons 模块 PyInstaller 不会收（实测 Qt3D 系列没进包）。

## 4. 余量 TODO

- [ ] **LGPL 合规物料**（分发前必须做）：仓库目前没有 LICENSE；要在安装包内附 LGPLv3 全文 + Qt/PySide6 第三方声明。PySide6 轮子里自带 `LICENSES/` 目录，可直接抄进 `_internal/`，再加一页"如何替换 Qt 库"的说明。
- [ ] **体积回收（可选，均需实测 dlopen 后 exclude）**：
  - `qtwebengine_devtools_resources.pak` 11.2 MB（只在开 DevTools 时用）
  - `libQt6Quick3DPhysics` 5.2 MB / `libQt6Quick3DRuntimeRender` 4.6 MB / `libQt6ShaderTools` 5.5 MB / `libQt6LabsStyleKit` 4.3 MB / `libQt6QuickControls2Imagine` 4.4 MB
  - 合计潜在 −25~35 MB（相对当前 706 MB 约 −5%），优先级低于合规
- [ ] 真机验证：Wayland 会话（Qt 默认走 wayland 插件，与 xcb 不同路径）、无 GPU / 纯软件渲染环境、`--no-sandbox` 老路径。
- [ ] 确认 Windows / macOS 矩阵不受影响：PySide6 只在 `sys_platform == "linux"` 装，两个平台的 spec 未动。

## 5. 验收方式

```bash
# 构建机：先装 Qt6 xcb 依赖，缺失时 spec 会直接报错退出
sudo apt-get install -y libxcb-cursor0

# 打包后应能在产物里看到 xcb-cursor
ls build/pyflow-*/_internal/libxcb-cursor.so.0

# 冒烟：xvfb 起窗 + 内置 server 两项 200（CI 同名步骤）
xvfb-run -a -s "-screen 0 1440x900x24" build/pyflow-*/pyflow-* &
curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:$PORT/index.html
```
