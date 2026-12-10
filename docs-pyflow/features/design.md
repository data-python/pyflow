# [6] 设计素材

<span class="n">6-1</span> Icon · <span class="n">6-2</span> 图片拖拽上传 · <span class="n">6-3</span> 图片像素化 · <span class="n">6-4</span> 手写字体 · <span class="n">6-5</span> 图片压缩 · <span class="n">6-6</span> 去背景 · <span class="n">6-7</span> 视频 · <span class="n">6-8</span> 海报 · <span class="n">6-9</span> 城市流量

九个页面里三个有后端实现。

## 6-2 图片拖拽上传

演示 pywebview 里怎么拿到拖进来的文件的**真实路径**——浏览器里拿不到，只有桌面端能拿。后端在 `p62_image_upload_utils.py`，处理的是本机文件而不是上传流。

## 6-4 模拟手写字体

给一段文本和一份字体文件，生成手写效果的图片。可以选字体路径、指定输出目录（默认桌面）。后端在 `p61_handright_utils.py`。

助手和 MCP 也能调：桌面端 `handwrite_render` 走弹窗（确认文本、选字体和目录，生成后可打开），MCP 端 `handwrite_render_confirm` 走确认页。两边都不覆盖同名图，也都只输出第一页——长文后面的页会被裁掉，这是引擎现状，不是 bug。

## 6-6 去背景

抠掉图片背景。走 remove.bg 的接口，**需要自己去注册拿 API key** 填进去；没有 key 就用不了，页面会说明而不是转圈。

## 其余入口

| 页面 | 指向 |
| --- | --- |
| 6-1 Icon | iconfont 图标库 |
| 6-3 图片像素化 | 像素风转换 |
| 6-5 图片压缩 | 在线压图 |
| 6-7 视频 | 视频处理工具 |
| 6-8 海报 | GitHub 风格海报生成 |
| 6-9 城市流量 | 城市人流热力 |
