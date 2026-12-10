export default [
  {
    name: 'Settings',
    title: '[1-1]应用设置',
  },
  {
    name: 'SysInfo',
    title: '[1-2]系统信息',
    // show: false,
  },
  {
    name: 'DeskApi',
    title: '[1-3]桌面能力',
  },
  {
    name: "SQL",
    title: "[2]SQL查询",
    children: [
      {
        name: "CsvQuery",
        title: "[2-1]SQL形式查询CSV"
      },
      {
        name: "MybatisSqlFillPage",
        title: "[2-2]MyBatis参数填充"
      },
      {
        name: "BeetlSqlFillPage",
        title: "[2-3]BeetlSQL参数填充"
      }
    ]
  },
  {
    name: "Network",
    title: "网络传输",
    children: [
      {
        name: "FileShare",
        title: "文件分享",
        isOk: false,
      }
    ]
  },
  {
    name: "Security",
    title: "[3]信息安全",
    children: [
      {
        name: "Decode",
        title: "编解码",
        isOk: false,
      },
      {
        name: "FileCrypt",
        title: "文件加解密",
      },
      {
        name: "BlindWatermark",
        title: "[3-1]图片盲水印"
      },
      {
        name: "GithubMonitor",
        title: "[3-2]Github密码泄露监控"
      }
    ]
  },
  {
    name: "Translate",
    title: "[4]语言翻译",
    children: [
      {
        name: "TranslDeep",
        title: "[4-1]翻译"
      },
      {
        name: "Dict",
        title: "词典",
      }
    ]
  },

  {
    name: "News",
    title: "[5]新闻资讯",
    children: [
      {
        name: "TopHub",
        title: "[5-1]今日热榜"
      },
      {
        name: "RSSFeed",
        title: "[5-2]RSS订阅",
      },
      {
        name: "DataIndex",
        title: "[5-3]数据指数",
      },
    ]
  },

  {
    name: "Design",
    title: "[6]设计素材",
    children: [
      {
        name: "IconPick",
        title: "[6-1]Icon"
      },
      {
        name: "ImageDrop",
        title: "[6-2]图片拖拽上传"
      },
      {
        name: "PicDesign",
        title: "图片设计",
        children: [
          {
            name: "PicTiler",
            title: "[6-3]图片像素化"
          },
          {
            name: "WallPaper",
            title: "壁纸",
          },
          {
            name: "EmojiFight",
            title: "表情包",
          },
        ]
      },

      {
        name: "FontDesign",
        title: "字体设计",
        children: [
          {
            name: "HandWrite",
            title: "[6-4]模拟手写字体"
          },
        ]
      },

    ]
  },

  {
    name: "EditorExec",
    title: "[7]代码执行器",
    children: [
      {
        name: "Editor",
        title: "编辑器",
        children: [
          {
            name: "MdEditor",
            title: "[7-1]Markdown编辑器",
          },
          {
            name: "JSONEditor",
            title: "[7-2]JSON编辑器",
          }
        ]
      },
      {
        name: "ExecPython",
        title: "[7-3]Python执行器",
      },

    ]
  },

  {
    name: "ImproveTools",
    title: "[8]效率工具",
    children: [
      {
        name: "TodoList",
        title: "待办清单",
      },
      {
        name: "PinMemo",
        title: "备忘录",
      },
      {
        name: "QrCode",
        title: "[8-1]二维码",
      },

      {
        name: "ShortUrl",
        title: "短地址",
      },
      {
        name: "Coin",
        title: "汇率换算",
      },
      {
        name: "RandomAvatar",
        title: "随机头像",
      },
      {
        name: "CountStat",
        title: "字数统计",
      },
      {
        name: "TextDiff",
        title: "文本比对",
      },
      {
        name: "Lottery",
        title: "抽奖",
      },
    ]
  },

  {
    name: "Office",
    title: "[9]办公文档",
    children: [
      {
        name: "Zip",
        title: "解压缩",
      },
      {
        name: "Batch",
        title: "批量操作",
        children: [
          {
            name: "BatchFileRenamePage",
            title: "[9-1]批量重命名",
          },
        ]
      },
      {
        name: "OfficeExcel",
        title: "Excel",
        children: [
          {
            name: "ExcelSheetMergePage",
            title: "[9-2]Excel汇总"
          }
        ]
      },
      {
        name: "OfficePdf",
        title: "Pdf",
        children: [
          {
            name: "PdfOutline",
            title: "[9-3]生成PDF目录大纲"
          }
        ]
      },
      {
        name: "Email",
        title: "邮件",
        children: [
          {
            name: "SendEmail",
            title: "邮件群发"
          }
        ]
      },

      {
        name: "Markdown",
        title: "Markdown",
        children: [
          {
            name: "MdSlidev",
            title: "MD生成PPT",
          },
          {
            name: "MdCoolma",
            title: "[9-4]MD显示增强",
          }
        ]
      }

    ]
  }, 


  {
    name: "PluginHost",
    title: "[10]插件",
  },
]
