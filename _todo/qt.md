# Linux 端 Qt 绑定换 PySide6（待办）

背景、实测数据、踩坑记录与验收命令见 [`.agents/skills/pack/SKILL.md`](../.agents/skills/pack/SKILL.md) 的「Linux（onedir，Qt 后端）」一节；本文件只留没做完的。

已完成：绑定切换（PyQt5 → PySide6）、spec 的 hiddenimports 与 excludes、xcb-cursor 守卫与 CI 预装、LGPL 物料随包（`pyapp/licenses/`）、无用 Qt 组件裁剪（706 → 639 MB）、xvfb 启动 + 截图验收。

## 未完成

- [ ] **真机验证**
  - Wayland 会话（Qt 默认走 wayland 插件，与 xcb 是两条路径，xvfb 覆盖不到）
  - 无 GPU / 纯软件渲染环境（`LIBGL_ALWAYS_SOFTWARE`、`QT_QUICK_BACKEND=software`）
  - 老发行版边界：Ubuntu 22.04 / Debian 12 / RHEL 9 各起一次；20.04 上确认报错文案可读
- [ ] **JS bridge 回归**：`create_file_dialog`（OPEN / FOLDER / SAVE）、拖拽 `_native_drop` 绑定、cookie 与自签证书。Qt5 → Qt6 的 `QWebEngineProfile` / `QWebChannel` 行为差异冒烟测不到
- [ ] **体积再评估**（Qt 内部收益上限约 10 MB，优先级低）：`libQt6WebEngineCore.so.6` 仍占 196 MB；剩余候选是 `libQt6QuickControls2*` 的多套样式与 `Qt/qml/QtQuick/Controls/*`，需逐个验证 QML 加载路径
  - 已评估"改用系统 WebKitGTK"备选：实测 179 MB，但 JS 性能与构建机门槛不划算，**决定继续走 PySide6**。数据与切换代价见 pack skill 的「备选后端：系统 WebKitGTK」一节，勿重复调研
- [ ] **Windows / macOS 复测**：PySide6 只装在 `sys_platform == "linux"`，两端 spec 未动；Windows 本机 pyenv 若残留 PyQt5 要先清掉，再确认 `npm run build` 通过
