---
name: pack
description: 用 pyinstaller spec 把 pyflow 打成 Windows 单文件 exe、文件夹版或带控制台的预览版，以及 Linux onedir 版，并验收产物（进程存活、内置 http server 静态资源可访问、可选全路由冒烟）。也覆盖 Linux 的 Qt 绑定许可、glibc 门槛与 xcb 运行库问题，以及"改用系统 WebKitGTK 压体积"这一备选后端的实测数据与切换代价。
---

# pyflow 打包与产物验收

打包 = 前端 `vite build` 出 `dist` + pyinstaller 按 spec 把 `dist` 塞进 `web/`。**spec 必须留在仓库里**（历史事故：`.gitignore` 忽略 `pyapp/spec`，打包链断了好几年）。

## 走哪儿打：只走 GitHub Actions

**分发件只能由 CI 产出。** PyInstaller 不能跨平台编译，开发机（尤其 Linux 云主机）打不出 Windows exe；本机命令只用于排错。

| 目的 | 做法 |
| --- | --- |
| 自查产物 | `gh workflow run build.yml --ref master` → `gh run download <id> -n pyflow-windows`。artifact 14 天过期，不是交付通道 |
| 正式分发 | 先升 `appVersion`，提交后推 tag `v<版本>`；三端构建通过自动发到 `data-python/pyflow-releases` |

推 tag 前必须确认版本号没被用过：`git tag -l "v<版本>"` 有输出就说明这个号已经发过，新内容要 `-2`、`-3`。**同号不同内容是硬错误**，产物文件名只带版本号，下载的人没法区分。

禁止把 exe 传临时 CDN / 网盘 / 聊天附件当交付链接；拿到 artifact 只用于验证和本地试跑。

## 命令与产物

| 命令 | spec | 产物 | 用途 |
| --- | --- | --- | --- |
| `npm run build` | `pyapp/spec/windows.spec` | `build\pyflow-<版本>.exe` | 单文件正式版（2026-12 实测 40.7MB） |
| `npm run build:folder` | `windows-folder.spec` | `build\pyflow-<版本>\` | 文件夹版，启动快，整目录分发 |
| `npm run pre` | `windows-pre.spec` | `build\pyflow-<版本>.exe` | 单文件 + 控制台，排错用 |
| `npm run pre:folder` | `windows-folder-pre.spec` | `build\pyflow-<版本>\` | 文件夹 + 控制台 |
| `npm run build:windows`（CI 用） | `windows.spec` + `mcp.spec` | 主 exe + `build\pyflow-mcp-<版本>.exe` | 发布用，两个入口串着打 |

`build` / `build:folder` 自己会先 `shx rm -rf build && vite build`；`pre` / `pre:folder` 同样。macOS 对应 `macos*.spec`，但**本仓库尚未在 mac 上验证过**，别照搬 Windows 结论。

## 打包前的三条硬约束

1. **不要给 spec 传 `-w` / `--windowed`**。pyinstaller 6 对 spec 直接报 `option(s) not allowed: --console/--windowed`。窗口/控制台由 spec 里的 `console=` 决定，改行为就改对应那个 spec。
2. **必须带 `--distpath build --workpath build\.tmp`**。默认 distpath 也叫 `dist`，会跟前端产物撞车；`build` 已忽略，`.tmp` 中间目录别入库。
3. **版本号只改 `pyapp/config.py` 的 `appVersion`**。版本号按发布日期 `YYYYMMDD`；同一天第二个及以后构建依次加 `-1`、`-2`。spec 用正则读它拼 `pyflow-<版本>`，`appName` 也跟着变；不要在 spec 或 package.json 里写第二份版本号。

spec 内部要点：`datas=[(ROOT_DIR/dist, 'web')]`（运行时 `_MEIPASS/web`），`hiddenimports` 含 `webview.platforms.winforms` / `edgechromium`（mac 是 `cocoa`），`excludes=['tkinter','matplotlib','numpy','pandas']` 压体积。

## 一个仓库两个入口：桌面主程序 + MCP 服务

`pyflow` 有两个可执行入口：GUI（`main.py`）和 MCP stdio 服务（`p30_mcp.py`）。产物结构由平台的 stdio 行为决定：

| 平台 | 主程序能不能跑 `--mcp` | 产物 |
| --- | --- | --- |
| Windows | **不能**。`console=False` 即 `/SUBSYSTEM:WINDOWS`，没有标准输出句柄，`sys.stdin/stdout/stderr` 全是 `None` | 主 exe（排掉 mcp 依赖）+ 专用 `pyflow-mcp-<版本>.exe` |
| macOS | **能**。`console=False` 只是不开控制台窗口并打成 `.app`，stdio 照常 | 只有 `.app`，配 `Contents/MacOS/pyflow-<版本> --mcp` |
| Linux | **能**。本来就是 `console=True` | 只有 onedir 主程序 |

依据：PyInstaller 文档讲「`sys.stdout` 被设为 `None`」那一节，标题明确标着 **(Windows only)**。CI 有 `冒烟（macOS/Linux，主程序 --mcp 入口）` 钉住这个结论，真不行那条会红。

### 四条纪律

1. **两个 spec 的 workpath 必须分开**。`mcp.spec` 用 `build\.tmp-mcp`，主程序用 `build\.tmp`。`--clean` 会清空 workpath，串行跑时共用就把前一步的中间产物清了。
2. **Windows 主包要 excludes `p30_mcp` 和 `mcp`**。`main.py` 里那句 `import p30_mcp` 在 `--mcp` 分支，但 PyInstaller 的静态分析照样会顺着收进整条 mcp 依赖链——实测把主包从 43.4MB 顶到 50MB。
3. **`main.py` 的 `--mcp` 分支必须扛住模块缺失**。Windows 主包没有 mcp 依赖，`import p30_mcp` 直接 ImportError；而 windowed 下 `sys.stderr` 是 `None`，往它 `write` 会 `AttributeError`。先判空再写，然后 `sys.exit(2)`。
4. **选产物时过滤掉 mcp 那个**。Windows 冒烟里 `Get-ChildItem *.exe | Select -First 1` 会选中 `pyflow-mcp-*.exe`（名字排序在前），必须 `-notlike '*mcp*'`。

### 体积基线（2026-12 实测）

| 产物 | 大小 |
| --- | --- |
| Windows 主 exe（排 mcp 后） | 44 MB |
| `pyflow-mcp-<版本>.exe` | 25 MB |
| macOS `.app`（解压 / zip） | 118 MB / 41 MB |
| Linux onedir（解压 / tar.gz） | 706 MB / 245 MB |

mcp 依赖链本身约 6MB。macOS/Linux 把它背在主包里换来「不用第二个文件」，Windows 则拆出去（stdio 本来也用不了）。

## Linux（onedir，Qt 后端）

Linux 下 pywebview 只有 GTK / Qt 两个后端，GTK 要系统 PyGObject（CI 装不干净），固定走 Qt。因此 Linux 版**自带整套 Qt + QtWebEngine**，只能 onedir（`build/pyflow-<版本>/`），体积远大于 Windows 单文件，属预期。

```bash
./pyenv/bin/pyinstaller --clean --distpath build --workpath build/.tmp ./pyapp/spec/linux.spec
```

### 四条硬约束

1. **绑定只能是 PySide6，不能是 PyQt5**。PyQt 只有 GPLv3 或 Riverbank 商业授权，没有 LGPL；把 `.so` 打进产物等于整包 GPL，闭源分发不合规。PySide6 是 Qt 官方 LGPLv3 绑定，Qt WebEngine 的 Qt 部分可选 LGPLv3，Chromium 部分最严只到 LGPL 2.1。`requirements.txt` 写 `PySide6-Essentials` + `PySide6-WebEngine`（限 `sys_platform == "linux"`）。
2. **构建机必须有 `libxcb-cursor0`**。Qt6 的 xcb 平台插件硬依赖 `libxcb-cursor.so.0`（Qt 5.5 起）；PyInstaller 只收构建机上真实存在的 `.so`，缺了产物在用户机上直接 `Could not load the Qt platform plugin "xcb"`。`linux.spec` 开头有存在性守卫，缺失即报错退出；CI 在打包步之前单独装。
3. **glibc 下限 2.34**。PySide6 轮子是 manylinux_2_34（PyQt5 时代是 2.17）。产物只能在 Ubuntu 22.04+ / Debian 12+ / RHEL 9+ 上跑，更老的发行版直接放弃。`readelf --version-info` 查 `GLIBC_2.xx` 可复核。
4. **LGPL 物料必须随包**。`pyapp/licenses/` 经 spec 的 `datas` 映射到 `_internal/LICENSES/`，含 LGPLv3 全文、GPLv3 全文（LGPLv3 以 GPLv3 为基础）和 `THIRD-PARTY.md`（版本、许可、二进制位置、如何替换 Qt 库）。改动许可文本或版本号要同步更新这份声明。

### 两个必踩的坑

| 坑 | 表现 | 解法 |
| --- | --- | --- |
| `multiple Qt bindings packages` | PyInstaller 在 post-graph 阶段直接中断 | pywebview 的 qt 后端留着 `from PyQt5.QtNetwork` 的 QtWebKit 兜底分支；另外 `pip uninstall PyQt5` 会残留一个空的 `site-packages/PyQt5/`（namespace package 仍能 import），hook-PyQt5 照跑。解法：spec 的 `excludes` 显式排 `PyQt5/PyQt6/PySide2`，并确保 venv 里没有残留目录 |
| `QtBindingsNotFoundError` | 装了 PySide6 但 qtpy 认不出绑定 | `PySide6_Addons` 不能剥：`PySide6/__init__.py` 就在这个轮子里，只装 Essentials+WebEngine 不装 Addons 等于没有包根。默认安装即正确，没 import 到的 Addons 模块 PyInstaller 不会收 |

### 体积基线（2026-12 实测，同一份前端 dist）

| 版本 | onedir 体积 | 说明 |
| --- | --- | --- |
| PyQt5 / Qt5 | 538 MB | 已废弃，仅作对照 |
| PySide6 / Qt6 | 706 MB | Qt6 的 WebEngineCore 比 Qt5 大 7 MB，且强制带 `libicudata` 30 MB、ldd 直接依赖 `Qt6Quick/Qml` |

`linux.spec` 里有 `_DROP_LIB_PREFIXES` / `_DROP_QML_DIRS`，回收 hook-PySide6 顺带收进的 Qt3D / Charts / Graphs / Multimedia / Location / WebView / Quick3D / ShaderTools / LabsStyleKit 和 `qtwebengine_devtools_resources.pak`（11 MB，只在开 DevTools 用）。**每批裁剪后必须跑下面的启动+截图验收**，这些库删错了不一定立刻崩，可能只在特定页面白屏。

### Linux 验收（CI 同名步骤）

```bash
sudo apt-get install -y libxcb-cursor0    # 构建机自己也要（冒烟需要）
ls build/pyflow-*/_internal/libxcb-cursor.so.0   # 应该被打进产物
ls build/pyflow-*/_internal/LICENSES/            # 三份许可物料

APP=$(find build -maxdepth 2 -type f -name 'pyflow-*' -perm -u+x | head -1)
xvfb-run -a -s "-screen 0 1440x900x24" "$APP" > /tmp/app.log 2>&1 &
sleep 12
PORT=$(ss -ltnp | grep 'pyflow-' | sed -E 's/.*:([0-9]+) .*/\1/' | head -1)
curl -s -o /dev/null -w 'index %{http_code} %{size_download}B\n' "http://127.0.0.1:$PORT/index.html"
curl -s -o /dev/null -w 'lute %{http_code} %{size_download}B\n'  "http://127.0.0.1:$PORT/vditor/dist/js/lute/lute.min.js"
```

通过标准：`index.html` 200（约 417B）、`lute.min.js` 200（约 3.74MB）。**静态资源 200 只证明内置 server 活着，不证明 QtWebEngine 渲染成功**——裁剪过 Qt 库、换过绑定之后，必须再截一张图确认页面真的画出来了：

```bash
# 同一台 xvfb 里，进程起来后另开一条命令
import -window root /tmp/shot.png     # ImageMagick，缺则 apt install imagemagick
```

看得到侧栏 `[1-6]应用设置 / [6-2]桌面能力 / 插件` 与中文标题才算过（侧栏只列收藏项，默认就这三条）。Wayland 会话走 wayland 插件，与 xcb 是两条路径，本机 xvfb 覆盖不到，需要真机跑。

### Qt6 桥接的两个已知坑（2026-12-12 复核）

1. **下载落盘不能靠 pywebview 自带处理器**：6.2.1 的 `on_download_requested` 还在调 Qt5 的
   `download.setPath(path)`，而 PySide6 6.12 的 `QWebEngineDownloadRequest` 只剩
   `setDownloadDirectory/setDownloadFileName`（`hasattr(..., 'setPath')` 为 False），
   下载必然 AttributeError。`utils/qt_download_utils.py` 在窗口 `loaded` 事件里断开原处理器、
   换成按 Qt6 优先 / Qt5 兜底的实现；`ALLOW_DOWNLOADS=True` 只是放行开关，不算下载能用。
2. **cookie 清理必须搬回 GUI 线程**：`webview.start(func=...)` 把 func 放在**另一个线程**跑，
   在那里建 `QWebEngineProfile` / QObject 都拿不到 GUI 线程归属。`utils/qt_gui_invoker.py`
   用 QObject 的 queued 连接把调用投回 GUI 线程，`site_data_utils.set_gui_call(...)` 接上后
   Qt 才会当场清 cookie；装不上或超时仍如实报「重启生效」，不要凭「已排队」宣称清干净了。
   离屏验证：`QT_QPA_PLATFORM=offscreen` 起 profile 后从工作线程投
   `cookieStore().deleteAllCookies()`，返回 True 且进程不崩。

### 备选后端：系统 WebKitGTK（2026-12 实测，**当前未采用**）

不打包 QtWebEngine、改用用户系统自带的 WebKitGTK，能把 Linux 产物从 639 MB 压到 179 MB。**发布方案维持 PySide6/Qt**，本节是"将来要压体积"的备案与实测记录，切之前先读完代价再决定。

pywebview 6.2.1 的 GTK 后端已自带版本回退，不用自己兼容 4.0：

```python
try:
    gi.require_version('WebKit2', '4.1'); gi.require_version('Soup', '3.0')
except ValueError:
    gi.require_version('WebKit2', '4.0'); gi.require_version('Soup', '2.4')
```

**实测可行，链路如下**（Ubuntu 22.04 本机 + Python 3.14）：

1. 系统包缺一不可：`libwebkit2gtk-4.1-0` + `gir1.2-webkit2-4.1` + `gir1.2-gtk-3.0`。只装前者会报 `Namespace WebKit2 not available`，缺 GTK 的 gir 报 `Namespace Gtk not available`——报错不提示缺哪个包。
2. **PyGObject 必须钉 `==3.50.0`**。3.52+ 的 meson 要求 `girepository-2.0`（GLib 2.80 的新 API），Ubuntu 22.04 只有 `girepository-1.0`（GLib 2.72），`pip install pygobject` 在 metadata 阶段直接失败。3.50.0 能编出 `cp314` wheel。
3. `webview.start(gui='gtk')` 加载同一份 `dist` 渲染正常，与 Qt 版视觉一致（字体走系统，更贴原生）。

**体积构成（PyInstaller onedir，excludes 排掉 PySide6/shiboken6/QtPy）**：179 MB。`libpython3.14.so` 32 MB、`libicudata.so.70` 28 MB、`cryptography` 的 Rust 扩展 14 MB、`librsvg` 10 MB、`libgtk-3` 8 MB 是被顺带收进来的系统库。**WebKit 本体不进包**：运行时 `/proc/<pid>/maps` 里是 `/usr/lib/x86_64-linux-gnu/libwebkit2gtk-4.1.so.0.19.7`，这 93 MB 由用户系统提供。

**用户侧条件**：GNOME/KDE 桌面发行版自带上述三包，零安装；服务器版、最小化安装、WSL、CI 容器必须自行 `apt install`，属"必须安装才能解决"。

**切之前要认的代价**：

- WebKitGTK 是 Safari 引擎，JS 性能弱于 Chromium。SQL 大结果集、Vditor 大文本渲染会变慢，需实测对比后再定。
- PyGObject 只能从 24.04 构建机编（GLib 够新），glibc 门槛与 CI runner 版本随之上移；typelib 运行时从系统读，构建机比用户系统新时会崩。
- **`excludes` 必须显式排 `PySide6` / `shiboken6` / `QtPy`**，否则 pywebview 优先选 qt 后端，打出来还是 Qt 包。
- 切换前必做的回归：JS bridge 全量（`create_file_dialog` 三模式、拖拽 `_native_drop`、cookie 与自签证书）、10 万行结果集渲染对比、CI 换 runner 后重测体积。


## 验收

### 1. 静态检查

```powershell
Get-ChildItem build | Select-Object Name, Length
Test-Path build\pyflow-20261206\_internal\web\index.html   # 文件夹版才看这条
```

### 2. 启动 + 内置 server 探测（必做）

打包版不开前端服务，靠 pywebview 内置 http server 服务 `web/`，**端口每次随机**，只能从进程反查。注意**单文件 exe 的 bootloader 会再 spawn 一个子进程，监听端口挂在子进程上**，按 `Start-Process` 返回的父 PID 查不到端口：

```powershell
$exe = 'E:\pyflow\build\pyflow-20261206.exe'
$p = Start-Process -FilePath $exe -PassThru
Start-Sleep -Seconds 8
$kids = @(Get-CimInstance Win32_Process -Filter "ParentProcessId=$($p.Id)" | Select-Object -ExpandProperty ProcessId)
$port = (Get-NetTCPConnection -State Listen -ErrorAction SilentlyContinue |
         Where-Object { $kids -contains $_.OwningProcess } | Select-Object -First 1).LocalPort
"port=$port alive=$(-not $p.HasExited)"
'index.html','vditor/dist/js/lute/lute.min.js' | ForEach-Object {
  $r = Invoke-WebRequest "http://127.0.0.1:$port/$_" -UseBasicParsing -TimeoutSec 10
  "$_ -> $($r.StatusCode) $($r.RawContentLength)"
}
Get-ChildItem dist\assets\index-*.js | ForEach-Object {
  $r = Invoke-WebRequest "http://127.0.0.1:$port/assets/$($_.Name)" -UseBasicParsing -TimeoutSec 10
  "assets/$($_.Name) -> $($r.StatusCode) $($r.RawContentLength)"
}
Stop-Process -Id $kids -Force -ErrorAction SilentlyContinue
Stop-Process -Id $p.Id -Force -ErrorAction SilentlyContinue
```

文件夹版没有 bootloader 那一层，父进程自己就监听，`$kids` 为空时直接用 `$p.Id`。

通过标准：进程还在（没秒退）、`index.html` 与入口 JS 均 200、`vditor/.../lute.min.js` 200（否则 markdown 编辑器离线空白）。2026-12-06 实测：`index.html` 435B / `index-mPiJkT-k.js` 880633B / `lute.min.js` 3743299B。

### 3. 全路由冒烟（改动涉及页面/组件时做）

在 `_temp/` 下建临时工程装 `puppeteer-core`，指向本机 Edge（`C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe`）。要点：

- 先 `page.evaluateOnNewDocument` 伪造 `window.pywebview.api`（用 `Proxy` 兜底：`listTable`/`openFiles` 返回 `[]`，`readContent` 返回 `''`，`getTable` 返回 `null`），否则页面在纯浏览器里全崩。
- 逐条访问 `src/menu.js` 里的路由，收集 `pageerror` 与 console error；页面截图只作证据。
- 已知可豁免：`MdCoolma` 是外链 iframe，无网时内容为空；`isOk: false` 的页面本就未实现。

无头单页验证也可以直接 `msedge --headless=new --dump-dom <url>` 看渲染后的 DOM。

## 故障对照表

| 现象 | 原因 / 处理 |
| --- | --- |
| 启动弹窗 `未找到前端构建产物: ...\web\index.html` | 直接调了 pyinstaller 没跑 `vite build`，或 spec 的 `datas` 没映射到 `web` |
| exe 双击闪退、无任何提示 | 换 `npm run pre` 的控制台版看 traceback，别猜 |
| 按 `Start-Process` 的 PID 查不到监听端口 | 单文件版端口在子进程上，按 `ParentProcessId` 找子 PID 再查 |
| `option(s) not allowed: --console/--windowed` | 命令行给 spec 传了 `-w`，去掉 |
| 窗口起来但页面空白 | 先按上面第 2 步探测静态资源：404 说明 `dist` 是旧的或 `public/vditor` 没同步；200 还白就看 console |
| markdown 编辑器空白、其他页面正常 | `vditor` 资源没打进包。`public/vditor` 是 `prepare:vditor` 生成的，`prebuild` 会自动跑；手工跑 spec 前先 `npm run prepare:vditor` |
| SmartScreen 警告 / 杀软报毒 | pyinstaller 单文件未签名的正常现象，说明情况即可，不要为绕过告警改打包方式 |
| 单文件启动要几秒 | 正常：运行时解压到临时目录。要快就发文件夹版 |
| 打包版打不开页面且提示 WebView2 | 目标机缺 EdgeWebView2Runtime（Win10/11 一般自带），让用户装运行时而不是回退 CEF |
| `--mcp` 输出「这个构建不含 MCP 入口」并以 2 退出 | 打的是 Windows 主包，mcp 依赖已被 excludes | 改用 `pyflow-mcp-<版本>.exe` |
| macOS 上 `--mcp` 连上没反应 | 先单独跑 `<二进制> --mcp --selftest` 区分：导入失败还是 stdio 不通 | selftest 能出 JSON 就说明 stdio 没问题，问题在客户端配置 |

## 分发

- 只交付 `build\` 下的产物；`build/`、`dist/`、`pyenv/`、`public/vditor/` 都是生成物，不入库。
- 文件夹版必须整目录压缩分发，单独发 exe 会因为缺 `_internal` 起不来。
