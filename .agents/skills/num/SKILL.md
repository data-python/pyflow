---
name: num
description: 给 pyflow 功能页定两位编号时用。编号不是自造的「功能组」，而是从 note 仓库 idx 目录借来的 9×9 分类号：`[大类-小类]` 两个数字直接拼，办公=17、电影=86、爬虫=54。含全量分类表、三步判定、现有 48 页的归属和改名连带清单。用户说「这个页面该编几」「排序规则不对」「换编号」时读它。
---

# 功能页编号

编号的唯一来源是 `luo0412/note` 的 `idx/` 目录：9 个一级大类、每类 9 个二级小类。
`[N-M]` 的两个数字直接拼成两位，就是功能页序号。

原规则见 note 仓库 `.agents/skills/idx-map/SKILL.md`，本文件是它在 pyflow 的落地版。

## 算法

- `[1-7]office-media-办公媒介` → `17`
- `[8-6]movie-poster-电影剧作` → `86`
- `[5-4]bigdata-hadoop-数据分析`（收爬虫）→ `54`

固定两位，N 和 M 都只取 1–9，**不得出现 `101-` 这类三位前缀**。
同一分类下的多个页面共用同一个编号，**序号允许重复，不要求唯一**。
Python 侧加 `p`：`p<两位序号>_原名.py`，例如 `p17_rename.py` 对应 `[1-7]`。

## 三步判定

给一个页面找编号，按顺序问：

1. **计算机 / 工程专业内容？** 编程语言、框架、算法、OS、网络、数据库、安全、图形学 → `0`~`5`，再按语言或领域细分。
2. **终端 / 硬件 / 产业？** PC、手机、跨端、游戏引擎、可穿戴、无人机、机器人、智慧城市、技术浪潮 → `6`。
3. **剩下两类二分**：认知、思想、心理、历史、社会、科普 → `7`；生活、爱好、艺术、运动、饮食、旅行 → `8`。

工具类页面（本仓库绝大多数）按「**它服务的领域**」归，不按「它自己是不是软件」归。
所以图片压缩进 `1-5` 产品设计，而不是 `1-6` 软件套装。

## 一级（9 个）

| 代号 | 目录 | 定位 |
| --- | --- | --- |
| `0` | 【灵】cssci-stone | 计算机基础与底层 |
| `1` | 【兵】tools-rapier | 工具、资源与技能 |
| `2` | 【斗】model-nut | 模型与算法 |
| `3` | 【者】service-java | Java 与服务端 |
| `4` | 【皆】ui-javascript | 前端与 JavaScript |
| `5` | 【数】data-python | Python 与数据 |
| `6` | 【组】cstech-wave | 终端与硬件生态 |
| `7` | 【前】thought-sparks | 思想与认知 |
| `8` | 【行】hobby-mobius | 生活与爱好 |

## 二级（81 个）

**`0` 计算机基础**

| 代号 | 目录 | 收什么 |
| --- | --- | --- |
| `0-1` | core-compute-基础理论 | 计算机科学导论、计算模型、可计算性 |
| `0-2` | lang-program-编程语言 | 语言阵营、编译原理、汇编、语言演进 |
| `0-3` | hardware-cpu-硬件结构 | 计算机组成、CPU、编码、CSAPP |
| `0-4` | software-eng-软件工程 | 工程化方法论、项目过程 |
| `0-5` | os-linux-操作系统 | 操作系统原理、Linux、调度、内核 |
| `0-6` | storage-db-数据存储 | 数据库原理、检索、存储引擎 |
| `0-7` | senses-vision-人机交互 | 图形学、图像、GLSL、视觉硬件 |
| `0-8` | net-protocol-网络协议 | OSI、TCP/IP、HTTP、网络原理 |
| `0-9` | security-crypto-信息安全 | 网络安全、密码学、攻防、DevSecOps |

**`1` 工具与资源**

| 代号 | 目录 | 收什么 |
| --- | --- | --- |
| `1-1` | core-roadmap-技能谱图 | 资源导航、搜索文库、**资讯热榜、指数榜单** |
| `1-2` | lang-translate-语言翻译 | 语言本体、外语学习、翻译 |
| `1-3` | origin-library-图书阅读 | 图书馆学、出版社、论文、书单 |
| `1-4` | ecology-expert-专家论坛 | 政府、组织、论坛社区、业界大佬 |
| `1-5` | design-styles-产品设计 | 设计原则、灵感图库、视觉风格 |
| `1-6` | studio-devtools-软件套装 | 桌面软件、App、浏览器插件、编辑器/IDE |
| `1-7` | office-media-办公媒介 | 办公技能、文档写作、职场心法 |
| `1-8` | materials-daily-日常物品 | 购物指南、断舍离、日用物品 |
| `1-9` | skills-improve-技能提升 | 匠人精神、生活技能、方法类提升 |

**`2` 模型与算法**

| 代号 | 目录 | 收什么 |
| --- | --- | --- |
| `2-1` | core-standard-标准规范 | 编程规范、开放标准、文档规范、整洁代码 |
| `2-2` | lang-paradigm-编程范式 | 伪代码、多语言范式、函数式/面向过程 |
| `2-3` | design-pattern-设计模式 | GoF、模式实践与重构 |
| `2-4` | data-structure-数据结构 | 线性表、树、图、散列 |
| `2-5` | algo-nutlet-算法模型 | 算法资源、经典算法、程序设计艺术 |
| `2-6` | sorting-search-排序查找 | 排序、查找、复杂度 |
| `2-7` | contest-ladder-刷题竞赛 | LeetCode、竞赛、题阶 |
| `2-8` | scenario-biz-领域算法 | 分布式/大数据/安全等领域算法 |
| `2-9` | brain-storming-头脑风暴 | 面试算法资源、经典题解 |

**`3` Java 与服务端**

| 代号 | 目录 | 收什么 |
| --- | --- | --- |
| `3-1` | core-oop-面向对象 | JDK、Java 语法、面向对象思想 |
| `3-2` | utils-crud-增删改查 | Java 兵器库、配置、缓存、校验、通讯 |
| `3-3` | webdev-ssm-Web开发 | Servlet/JSP、SSH、SSM、前后端分离 |
| `3-4` | micro-soarpc-分布式 | CAP、SOA/MSA、Spring Cloud、RPC |
| `3-5` | devops-cntr-容器化 | 虚拟化、Docker、CI/CD、K8s |
| `3-6` | cloud-xaas-云原生 | 云原生架构、开放 API、服务商 |
| `3-7` | perf-jvm-性能优化 | JVM、GC、性能调优、重构 |
| `3-8` | arch-pmp-架构管理 | 架构模式、演进史、架构师、项目管理 |
| `3-9` | code-interview-Java面试 | Java 面试、源码导读、进阶路线 |

**`4` 前端**

| 代号 | 目录 | 收什么 |
| --- | --- | --- |
| `4-1` | core-prototype-原型链 | JS/ECMA、原型、TS |
| `4-2` | component-mvc-组件库 | UI 组件、表单表格、动画排版、布局导航 |
| `4-3` | webapp-html5-浏览器 | 渲染、缓存、HTML5、jQuery、polyfill |
| `4-4` | service-nodejs-服务端 | Node/Deno、框架、服务端方案 |
| `4-5` | devops-scaffold-工程化 | 构建、微前端、脚手架、前端架构 |
| `4-6` | hybrid-minapp-混合开发 | H5 容器、小程序、Web2Native |
| `4-7` | datav-charts-gis-可视化 | 图表、大屏、GIS |
| `4-8` | webgl-game3d-交互式 | WebGL、3D、渲染引擎、TS 图形 |
| `4-9` | code-interview-前端面试 | 前端面试、手写题、源码阅读 |

**`5` Python 与数据**

| 代号 | 目录 | 收什么 |
| --- | --- | --- |
| `5-1` | core-csmath-程序员数学 | Python 语法书、程序员数学、离散/线代用于编程 |
| `5-2` | utils-dataset-工具框架 | Python 兵器库、数据集、办公脚本 |
| `5-3` | webdev-flask-Web开发 | Flask、Django、Tornado |
| `5-4` | bigdata-hadoop-数据分析 | 大数据、Hadoop、**爬虫**、分析 |
| `5-5` | devops-autosre-自动化运维 | SRE、自动化运维、测试 |
| `5-6` | ai-mach-nlpkgs-人工智能 | 机器学习、深度学习、TF/PyTorch、NLP、知识图谱 |
| `5-7` | vision-cvgame-视觉游戏 | OpenCV、CV、PyQt 客户端 |
| `5-8` | iotrpa-embed-嵌入式设备 | IoT、RPA、嵌入式、硬件联动 |
| `5-9` | code-interview-Python面试 | Python 面试与进阶 |

**`6` 终端与硬件生态**

| 代号 | 目录 | 收什么 |
| --- | --- | --- |
| `6-1` | core-market-技术浪潮 | 浪潮之巅、市场与战略、技术演进 |
| `6-2` | pc-windows-个人终端 | PC、Windows/macOS、桌面应用 |
| `6-3` | mobile-android-移动端 | Android/iOS、移动互联网 |
| `6-4` | hybrid-flutter-跨端技术 | Flutter、跨端渲染、WebKit |
| `6-5` | game-unity3d-虚拟资产 | Unity/Unreal、游戏开发与游戏文化 |
| `6-6` | wearables-watch-可穿戴 | 手表、眼镜、医疗穿戴 |
| `6-7` | remote-uav-远程无人机 | 无人机类型、操控与应用 |
| `6-8` | assembly-robot-生产机器 | 机器人、Arduino、产线设备 |
| `6-9` | smart-autopilot-智慧城市 | 自驾、智能家居、城市智能化 |

**`7` 思想与认知**

| 代号 | 目录 | 收什么 |
| --- | --- | --- |
| `7-1` | core-learning-学习思考 | 逻辑学、学习方法、思维模型 |
| `7-2` | world-science-科学科普 | 数学/物理/化学/生物/天文通识、科学史 |
| `7-3` | culture-history-历史文化 | 文明史、全球通史、国别史 |
| `7-4` | society-cake-社会科学 | 社会学、经济、法律、制度与群体结构 |
| `7-5` | values-relife-哲学信仰 | 哲学、价值观、宗教、伦理 |
| `7-6` | mind-island-心灵沟通 | 心理学、情绪、亲密关系、说服与群体心理 |
| `7-7` | manage-habit-习惯管理 | 习惯养成、自驱、健康作息 |
| `7-8` | trend-future-趋势报告 | 未来学、趋势、简史类 |
| `7-9` | planning-career-人生规划 | 职业规划、原则、远见、理财决策 |

**`8` 生活与爱好**

| 代号 | 目录 | 收什么 |
| --- | --- | --- |
| `8-1` | core-lifestyle-生活方式 | 极简生活、审美、杂项兴趣 |
| `8-2` | sports-dance-运动舞蹈 | 健身、跑步、瑜伽、舞蹈、人体理论 |
| `8-3` | crafts-paint-视觉绘画 | 绘画理论、中国画、建筑雕塑、教程 |
| `8-4` | music-poem-音乐诗歌 | 音乐理论、乐器、诗集 |
| `8-5` | writing-novel-小说创作 | 小说分类、严肃/通俗小说、作家 |
| `8-6` | movie-poster-电影剧作 | 电影理论、影单影评、动漫动画、电影标签 |
| `8-7` | cooking-food-美食营养 | 菜系、做饭、营养师、世界美食 |
| `8-8` | garden-pets-田园萌宠 | 田园、盆栽、昆虫、宠物与养殖 |
| `8-9` | travel-driving-旅游摄影 | 旅游攻略、自驾、摄影、游记 |

## 现有 48 页归属

「现」是旧的自造组号，「新」是分类号。多个页面同一个新号是正常的。

| 现 | 页面 | 做什么 | 新 | 依据 |
| --- | --- | --- | --- | --- |
| 11 | Settings | 应用设置 | 16 | 软件套装 |
| 12 | SysInfo | 系统信息 | 62 | 个人终端 |
| 13 | DeskApi | 桌面能力 | 62 | 个人终端 |
| 14 | AliyunOss | 阿里云 OSS | 36 | 云原生服务商 |
| 15 | DeployFe | 前端部署 | 45 | 前端工程化 |
| 16 | RPACmd | RPA 命令 | 58 | IoT/RPA |
| 21 | CsvQuery | SQL 查 CSV | 06 | 数据存储 |
| 22 | MybatisSqlFillPage | MyBatis 参数填充 | 33 | SSM Web 开发 |
| 23 | BeetlSqlFillPage | BeetlSQL 参数填充 | 33 | SSM Web 开发 |
| 31 | BlindWatermark | 盲水印 | 09 | 信息安全 |
| 32 | GithubMonitor | GitHub 监控 | 45 | 前端工程化 |
| 41 | TranslDeep | 翻译 | 12 | 语言翻译 |
| 42 | NlpJieba | 结巴分词 | 56 | NLP |
| 43 | TextFilter | 文本过滤 | 17 | 办公文档 |
| 51 | TopHub | 热榜 | 11 | 资讯热榜 |
| 52 | RSSFeed | RSS 订阅 | 11 | 资讯聚合 |
| 53 | DataIndex | 指数榜单 | 11 | 指数榜单 |
| 54 | ExtractUrl | 提取 URL | 54 | 爬虫 |
| 55 | ExtractNews | 提取新闻 | 54 | 爬虫 |
| 56 | ArchiveBox | 网页归档 | 54 | 爬虫 |
| 57 | SpiderWeibo | 微博爬虫 | 54 | 爬虫 |
| 58 | DownloadBilibili | B站下载 | 54 | 爬虫 |
| 61 | IconPick | 图标库 | 15 | 产品设计 |
| 62 | ImageDrop | 图片上传 | 15 | 产品设计 |
| 63 | PicTiler | 图片拼接 | 15 | 产品设计 |
| 64 | HandWrite | 手写体 | 15 | 产品设计 |
| 65 | PicMin | 图片压缩 | 15 | 产品设计 |
| 66 | RemoveBg | 去除背景 | 15 | 产品设计 |
| 67 | VideoEdit | 视频编辑 | 17 | 办公媒介/media |
| 68 | PosterGithub | 海报生成 | 15 | 产品设计 |
| 69 | CityTraffic | 城市交通 | 89 | 旅游出行 |
| 71 | MdEditor | Markdown 编辑 | 17 | 文档写作 |
| 72 | JSONEditor | JSON 编辑 | 16 | 编辑器 |
| 73 | ExecPython | 执行 Python | 52 | Python 兵器库 |
| 74 | MathExpr | 数学表达式 | 16 | 桌面小工具 |
| 81 | QrCode | 二维码 | 17 | 办公 |
| 82 | GameNav | 游戏导航 | 65 | 游戏 |
| 83 | EstatePrice | 房价 | 81 | 生活方式 |
| 84 | LocalLife | 本地生活 | 81 | 生活方式 |
| 85 | CoinNav | 币价 | 79 | 理财决策 |
| 86 | QuanTrade | 量化交易 | 79 | 理财决策 |
| 87 | MusicNoice | 白噪音 | 84 | 音乐 |
| 88 | PlaylistSync | 歌单同步 | 84 | 音乐 |
| 91 | BatchFileRenamePage | 批量重命名 | 17 | 办公 |
| 92 | ExcelSheetMergePage | Excel 合并 | 17 | 办公 |
| 93 | PdfOutline | PDF 大纲 | 17 | 办公/文档 |
| 94 | MdCoolma | Markdown 版式 | 17 | 办公/文档 |
| 95 | JSON2CSV | JSON 转 CSV | 17 | 办公 |

分布：`17` 9 个、`15` 7 个、`54` 5 个、`11` 3 个、`16` 3 个、`62`/`45`/`33`/`81`/`79`/`84` 各 2 个，其余各 1 个。

## 改编号要连带改什么

一次改号不是重命名一个文件，下面这些地方都要跟着走，漏一处就有一条测试挂掉：

1. `src/pages/NN-Name.vue` 文件名
2. `src/menu.js` 的 `[组-页]分类名` 标题
3. `src/pages/README.md` 的台账表
4. `tests/unit/menu.test.js`、`router.test.js` 里的断言
5. `pyapp/samples/pNN_*.py` 脚本名
6. `pyapp/api.py` 的 import 别名
7. `pyapp/p30_mcp.py` 的 `SAMPLE_ACTIONS`
8. `pyapp/spec/*.spec` 的 `hiddenimports`
9. `docs-pyflow/` 里提到旧路径的段落
10. 跑 `pytest tests/python`、`vitest run` 对应子集、`pnpm run build`

**批量改之前先把映射表打出来确认，禁止一把梭全仓改名。** 2026-11-30 note 仓库就因为这个误改过 3492 个文件名。

## 敏感边界的处理

- 分类名只写「代号 + 英文 slug + 中性中文」，不抄 note 里的具体笔记标题，也不展开敏感主题。
- 主题落在边界上（社会、制度、群体这类），按最近的一类归，不新造分类，也不在文档里解释为什么。
- 拿不准的页面先归到最接近的目录并在台账标 `?`，不硬凑一个精确号。
