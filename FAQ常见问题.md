# FAQ常见问题

# 待解决

- Python脚本同时运行多个上传任务的时候报错 @tofix
- 导航里有不少页面还是空壳（menu.js 里 `isOk: false`），得逐个补实现
- monaco 走全量入口，`editor.worker` chunk 有 4MB，后续可以换成 `editor.api` + 按需注册语言

# 已解决

- cef兼容模式下打包, monaco-editor报错 -- ReferenceError: queueMicrotask is not defined @fixed
  - 2.0.0 起直接移除 CEF 兼容模式：pywebview 4+ 不再支持 CEF，cefpython3 也停更了
  - 现在统一走 EdgeChromium（WebView2）

- pip安装paramiko失败 -- Could not build wheels for pycuda which use PEP 517 and cannot be installed directly @fixed
  - 2.0.0 起 pyenv 是单层目录（`pyenv/`），paramiko 已有 3.13 轮子，正常 `pnpm run init` 即可

```
旧方案（pip 版本过低时）：

python -m pip install -U --force-reinstall pip

pip install paramiko --target=./pyenv/Lib/site-packages

===
// 其他
cryptography
rust环境
Microsoft Visual C++ 14.0 is required. Get it with "Microsoft Visual C++ Build Tools"
```

- `pnpm run init` 报找不到 `pyapp/spec/getSpec.py` @fixed
  - `pyapp/spec` 之前被 .gitignore 忽略，spec 没有入库。现在 spec 文件已提交，`init` 也不再调用 getSpec.py

- 打包报错 `option(s) not allowed: --console/--windowed` @fixed
  - pyinstaller 6 下给 `.spec` 传 `-w` 会直接报错，窗口/控制台改由 spec 里的 `console` 控制

- 打包后启动窗口空白 / 找不到 index.html @fixed
  - 之前用相对路径 `./web` 找前端，依赖启动时的 cwd；现在用 `sys._MEIPASS` 定位

---

# 参考 @ref
