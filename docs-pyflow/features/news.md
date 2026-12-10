# [5] 新闻资讯

<span class="n">5-1</span> 今日热榜 · <span class="n">5-2</span> RSS 订阅 · <span class="n">5-3</span> 数据指数 · <span class="n">5-4</span> 提取 URL · <span class="n">5-5</span> 提取新闻 · <span class="n">5-6</span> ArchiveBox · <span class="n">5-7</span> 微博 · <span class="n">5-8</span> B 站

八个页面里两个有后端实现，其余是入口。

## 5-4 提取 URL

从一段文本里把链接抠出来，去重、规整。后端在 `p54_extract_urls_utils.py`。

## 5-5 提取新闻

给一个地址，抽出正文与标题存下来。后端在 `p55_extract_news_utils.py`。适合把要留档的文章从网页里剥出来。

## 其余入口

| 页面 | 指向 |
| --- | --- |
| 5-1 今日热榜 | tophub.today 与 buzzing.cc，看各平台热搜 |
| 5-2 RSS 订阅 | RSS 阅读器 |
| 5-3 数据指数 | 指数与榜单数据 |
| 5-6 ArchiveBox | 自建网页存档 |
| 5-7 微博 | 微博采集工具 |
| 5-8 B 站 | B 站视频下载 |
