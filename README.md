# README

![](https://luo0412.oss-cn-hangzhou.aliyuncs.com/1655816632094-ar3Y7TQpWfyb-image.png)

![](https://luo0412.oss-cn-hangzhou.aliyuncs.com/1655554208030-tmEMTBPnJxPa-image.png)

![](https://luo0412.oss-cn-hangzhou.aliyuncs.com/1655739959000-YkeRskXaafmy-image.png)

---

# 技术选型 @stack

- pywebview + pyinstaller（Python 3.13 已验证）
  - https://pywebview.flowrl.com/guide/
  - Windows 走 EdgeChromium（WebView2），CEF 兼容模式已移除

```
pywebview -- JavaScript的界面+Python的脚本, 同时薅两个生态的羊毛
```

- vue3 + vite + arco-design-vue
  - https://arco.design/vue/docs/start

```
arco -- 设计风格沉稳中又带着些许风骚
```

- tinydb
  - https://tinydb.readthedocs.io/en/latest/usage.html

```
tinydb -- 本地json数据的增删改查(但它不抗揍)

=== 数据文件位置
~/.pyflow/pyflow_data.json
```

# 本地启动 @run

```bash
npm run init        # npm install + 建 pyenv 虚拟环境 + 装 Python 依赖
npm run dev         # 启动前端（固定 3000 端口）
npm run start       # 另开一个终端启动客户端，开发模式自动连 localhost:3000
```

`npm run init` 做的事：`npm install` → `python -m venv pyenv` → 按 `pyapp/requirements.txt` 装依赖 →
再按 `pyapp/requirements-handright.txt` 用 `--no-deps` 补装 handright（它的元数据还钉着 `pillow<11`，装之前会把 Pillow 拖回 10.x）。
`npm run initfix` 可在 paramiko 等个别包装不上时单独补装。

# 软件打包 @build

```bash
npm run build             # 单文件 exe -> build/pyflow-<版本>.exe
npm run build:folder      # 文件夹版 -> build/pyflow-<版本>/
npm run pre               # 预览版（带控制台，方便看报错）
npm run pre:folder        # 预览版文件夹版
```

打包脚本先 `vite build`，再由 pyinstaller 按 `pyapp/spec/*.spec` 把 `dist` 打进去（运行时映射为 `web/`）。

# 运行环境 @env

打包版需要机器装有 [EdgeWebView2Runtime](https://developer.microsoft.com/en-us/microsoft-edge/webview2/)（Win10/11 一般自带）。

CEF 兼容模式已移除：pywebview 4 起不再支持 CEF，cefpython3 也没有新版 Python 的轮子，`mainCEF.py`、`hook-cefpython3.py` 与相关脚本一并删除。

---

# 参考 @ref

- https://github.com/pangao1990/vue-pywebview-pyinstaller
