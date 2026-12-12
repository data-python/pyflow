// 菜单的组与编号来自 note 仓库 idx 目录的 9×9 分类，不是自造的「功能组」。
// 规则与归属见 .agents/skills/num/SKILL.md。
// 编号 = `[大类-小类]` 两个数字直接拼接，多个页面同号是正常的。
export default [
  {
    name: 'CS',
    title: '[0]计算机基础',
    children: [
      {
        name: 'FlowPage',
        title: '[0-4]流程编排',
      },
      {
        name: 'CsvQuery',
        title: '[0-6]SQL形式查询CSV',
      },
      {
        name: 'FileShare',
        title: '[0-8]文件分享',
        isOk: false,
      },
      {
        name: 'Decode',
        title: '[0-9]编解码',
        isOk: false,
      },
    ],
  },

  {
    name: 'Tools',
    title: '[1]工具资源',
    children: [
      {
        name: 'TopHub',
        title: '[1-1]今日热榜',
      },
      {
        name: 'RSSFeed',
        title: '[1-1]RSS订阅',
      },
      {
        name: 'DataIndex',
        title: '[1-1]数据指数',
      },
      {
        name: 'TranslDeep',
        title: '[1-2]翻译',
      },
      {
        name: 'Dict',
        title: '[1-2]词典',
        isOk: false,
      },
      {
        name: 'IconPick',
        title: '[1-5]Icon',
      },
      {
        name: 'ImageDrop',
        title: '[1-5]图片拖拽上传',
      },
      {
        name: 'PicTiler',
        title: '[1-5]图片像素化',
      },
      {
        name: 'HandWrite',
        title: '[1-5]模拟手写字体',
      },
      {
        name: 'PicMin',
        title: '[1-5]图片压缩',
      },
      {
        name: 'RemoveBg',
        title: '[1-5]去除背景',
      },
      {
        name: 'PosterGithub',
        title: '[1-5]海报生成',
      },
      {
        name: 'WallPaper',
        title: '[1-5]壁纸',
        isOk: false,
      },
      {
        name: 'EmojiFight',
        title: '[1-5]表情包',
        isOk: false,
      },
      {
        name: 'RandomAvatar',
        title: '[1-5]随机头像',
        isOk: false,
      },
      {
        name: 'Settings',
        title: '[1-6]应用设置',
      },
      {
        name: 'JSONEditor',
        title: '[1-6]JSON编辑器',
      },
      {
        name: 'MathExpr',
        title: '[1-6]数学表达式',
      },
      {
        name: 'JsonTypeGeneratePage',
        title: '[1-6]JSON转类型',
      },
      {
        name: 'BatchFileRenamePage',
        title: '[1-7]批量重命名',
      },
      {
        name: 'ExcelSheetMergePage',
        title: '[1-7]Excel汇总',
      },
      {
        name: 'ExcelToCsvPage',
        title: '[1-7]Excel转CSV',
      },
      {
        name: 'PdfOutline',
        title: '[1-7]PDF目录大纲',
      },
      {
        name: 'PdfPageOperatePage',
        title: '[1-7]PDF页面操作',
      },
      {
        name: 'MdEditor',
        title: '[1-7]Markdown编辑器',
      },
      {
        name: 'MdCoolma',
        title: '[1-7]MD显示增强',
      },
      {
        name: 'MarkdownImageLocalizePage',
        title: '[1-7]MD图片本地化',
      },
      {
        name: 'JSON2CSV',
        title: '[1-7]JSON转CSV',
      },
      {
        name: 'QrCode',
        title: '[1-7]二维码',
      },
      {
        name: 'TextFilter',
        title: '[1-7]文本过滤',
      },
      {
        name: 'VideoEdit',
        title: '[1-7]视频编辑',
      },
      {
        name: 'Zip',
        title: '[1-7]解压缩',
        isOk: false,
      },
      {
        name: 'SendEmail',
        title: '[1-7]邮件群发',
        isOk: false,
      },
      {
        name: 'MdSlidev',
        title: '[1-7]MD生成PPT',
        isOk: false,
      },
      {
        name: 'PinMemo',
        title: '[1-7]备忘录',
        isOk: false,
      },
      {
        name: 'CountStat',
        title: '[1-7]字数统计',
        isOk: false,
      },
      {
        name: 'TextDiff',
        title: '[1-7]文本比对',
        isOk: false,
      },
      {
        name: 'TodoList',
        title: '[1-9]待办清单',
        isOk: false,
      },
    ],
  },

  {
    name: 'Server',
    title: '[3]服务端',
    children: [
      {
        name: 'MybatisSqlFillPage',
        title: '[3-3]MyBatis参数填充',
      },
      {
        name: 'BeetlSqlFillPage',
        title: '[3-3]BeetlSQL参数填充',
      },
      {
        name: 'HttpRequestDebugPage',
        title: '[3-3]HTTP调试',
      },
      {
        name: 'AliyunOss',
        title: '[3-6]阿里云OSS',
      },
    ],
  },

  {
    name: 'Frontend',
    title: '[4]前端',
    children: [
      {
        name: 'DeployFe',
        title: '[4-5]前端部署',
      },
      {
        name: 'GithubMonitor',
        title: '[4-5]Github密码泄露监控',
      },
    ],
  },

  {
    name: 'Data',
    title: '[5]数据',
    children: [
      {
        name: 'ExecPython',
        title: '[5-2]Python执行器',
      },
      {
        name: 'ExtractUrl',
        title: '[5-4]提取URL',
      },
      {
        name: 'ExtractNews',
        title: '[5-4]提取新闻',
      },
      {
        name: 'ArchiveBox',
        title: '[5-4]网页归档',
      },
      {
        name: 'SpiderWeibo',
        title: '[5-4]微博爬虫',
      },
      {
        name: 'DownloadBilibili',
        title: '[5-4]B站下载',
      },
      {
        name: 'NlpJieba',
        title: '[5-6]结巴分词',
      },
      {
        name: 'RPACmd',
        title: '[5-8]RPA命令',
      },
    ],
  },

  {
    name: 'Device',
    title: '[6]终端',
    children: [
      {
        name: 'SysInfo',
        title: '[6-2]系统信息',
      },
      {
        name: 'DeskApi',
        title: '[6-2]桌面能力',
      },
      {
        name: 'GameNav',
        title: '[6-5]游戏导航',
      },
    ],
  },

  {
    name: 'Thought',
    title: '[7]认知',
    children: [
      {
        name: 'CoinNav',
        title: '[7-9]币价',
      },
      {
        name: 'QuanTrade',
        title: '[7-9]量化交易',
      },
      {
        name: 'Coin',
        title: '[7-9]汇率换算',
        isOk: false,
      },
      {
        name: 'Lottery',
        title: '[7-9]抽奖',
        isOk: false,
      },
    ],
  },

  {
    name: 'Life',
    title: '[8]生活',
    children: [
      {
        name: 'EstatePrice',
        title: '[8-1]房价',
      },
      {
        name: 'LocalLife',
        title: '[8-1]本地生活',
      },
      {
        name: 'MusicNoice',
        title: '[8-4]白噪音',
      },
      {
        name: 'PlaylistSync',
        title: '[8-4]歌单同步',
      },
      {
        name: 'CityTraffic',
        title: '[8-9]城市交通',
      },
    ],
  },

  {
    name: 'PluginHost',
    title: '插件',
  },
]
