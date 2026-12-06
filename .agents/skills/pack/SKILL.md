---
name: pack
description: 用 pyinstaller spec 把 pyflow 打成 Windows 单文件 exe、文件夹版或带控制台的预览版，并验收产物（进程存活、内置 http server 静态资源可访问、可选全路由冒烟）。
---

# pyflow 打包与产物验收

打包 = 前端 `vite build` 出 `dist` + pyinstaller 按 spec 把 `dist` 塞进 `web/`。**spec 必须留在仓库里**（历史事故：`.gitignore` 忽略 `pyapp/spec`，打包链断了好几年）。

## 命令与产物

| 命令 | spec | 产物 | 用途 |
| --- | --- | --- | --- |
| `npm run build` | `pyapp/spec/windows.spec` | `build\pyflow-<版本>.exe` | 单文件正式版（2026-12 实测 40.7MB） |
| `npm run build:folder` | `windows-folder.spec` | `build\pyflow-<版本>\` | 文件夹版，启动快，整目录分发 |
| `npm run pre` | `windows-pre.spec` | `build\pyflow-<版本>.exe` | 单文件 + 控制台，排错用 |
| `npm run pre:folder` | `windows-folder-pre.spec` | `build\pyflow-<版本>\` | 文件夹 + 控制台 |

`build` / `build:folder` 自己会先 `shx rm -rf build && vite build`；`pre` / `pre:folder` 同样。macOS 对应 `macos*.spec`，但**本仓库尚未在 mac 上验证过**，别照搬 Windows 结论。

## 打包前的三条硬约束

1. **不要给 spec 传 `-w` / `--windowed`**。pyinstaller 6 对 spec 直接报 `option(s) not allowed: --console/--windowed`。窗口/控制台由 spec 里的 `console=` 决定，改行为就改对应那个 spec。
2. **必须带 `--distpath build --workpath build\.tmp`**。默认 distpath 也叫 `dist`，会跟前端产物撞车；`build` 已忽略，`.tmp` 中间目录别入库。
3. **版本号只改 `pyapp/config.py` 的 `appVersion`**。spec 用正则读它拼 `pyflow-<版本>`，`appName` 也跟着变；不要在 spec 或 package.json 里写第二份版本号。

spec 内部要点：`datas=[(ROOT_DIR/dist, 'web')]`（运行时 `_MEIPASS/web`），`hiddenimports` 含 `webview.platforms.winforms` / `edgechromium`（mac 是 `cocoa`），`excludes=['tkinter','matplotlib','numpy','pandas']` 压体积。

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

## 分发

- 只交付 `build\` 下的产物；`build/`、`dist/`、`pyenv/`、`public/vditor/` 都是生成物，不入库。
- 文件夹版必须整目录压缩分发，单独发 exe 会因为缺 `_internal` 起不来。
