# [9] 办公文档

<span class="n">9-1</span> 批量重命名 · <span class="n">9-2</span> Excel 汇总 · <span class="n">9-3</span> 生成 PDF 目录大纲 · <span class="n">9-4</span> MD 显示增强 · <span class="n">9-5</span> JSON2CSV

这一组是整套工具里最"干活"的部分，四个有后端实现，且都遵守同一条规矩：**动手之前先把要改什么列清楚**。

## 9-1 批量重命名

1105 行的页面，后端在 `p91_rename.py`。功能边界写得很死：

- 只改同一目录下的**基本名**，扩展名保留
- 不移动文件、不改内容、不跟随符号链接
- 先出计划（原名 → 新名对照表），用户确认后才分两拍执行

序号、模板、起始值、步长、大小写、首尾去空格这些都在面板上调。同一个功能在 MCP 通道上叫 `rename_plan`，只给预览不给执行——跨进程拿不到内存里的计划。

## 9-2 Excel 汇总

后端在 `p92_excel_merge.py`。只做一件事：把多份**同模板**的表纵向接成一张明细。

拒绝的比接受的多：表头必须逐项一致（不补列）、公式格、错误值、合并单元格、隐藏行列——任意一项出现就整批拒绝，不做部分成功。宁可让你先改源文件，也不产出一张看起来对、实际错位的表。

助手和 MCP 都能调这个引擎：桌面端是 `excelmerge_preview` → 汇总弹窗（选输出、看进度）→ `excelmerge_merge`；MCP 通道是 `excelmerge_preview` → 确认页 → `excelmerge_merge_confirm`。预检只读，`planId` 存在进程内存里，过期就重新预检。

## 9-3 生成 PDF 目录大纲

后端在 `p93_pdf_outline_utils.py`。读出 PDF 的章节结构，生成可跳转的大纲。

助手和 MCP 只调只读那一半：`pdfoutline_read` 直接把书签还原成 Markdown 标题返回，不落盘、不改原 PDF；没有书签就回空列表，不会替你想章节。写 `.txt` 仍走页面上的 `genPdfOutlines`。

生成完**交给系统默认程序打开**——应用内不内嵌 PDF 阅读器。页面里也标了「打本地会白屏」，别在当前窗口里试。

## 9-4 MD 显示增强

iframe 嵌的 Coolma 演示站，看 Markdown 渲染增强效果。

## 9-5 JSON2CSV

后端在 `p95_convert_json_to_csv_utils.py`。选 JSON 文件、选输出路径、转成 CSV。

编码可以设成 GBK——给 Excel 用的时候必须这么设，否则中文乱码。分隔符支持逗号以外的字符，这一点有单测盯着。
