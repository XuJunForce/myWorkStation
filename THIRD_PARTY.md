# 来源与第三方组件

Quiet.md（s1dashu，MIT）：设计、DocxXML 格式及保存流程参考；`web/src/SlashMenu.tsx` 的项目顺序、分组和搜索词改写自 `src/editor/menus.rs`；`tests/fixtures/quiet-all-blocks.xml` 为其测试 fixture。原许可：`docs/QUIET-MD-LICENSE`。

agec Bots 使用 [Orca](https://github.com/stablyai/orca/tree/2d453896686ed0827213756f6a9d89f286877d68) 的 Web 渲染器、`orcad` 后端和随附的界面资源。工作站适配层负责构建、品牌文案与图标适配、启动、设备配对、导航和旧版数据导入。源版本 `2d453896`，版权归 Lovecast Inc. 所有，见 [MIT 许可](web/public/licenses/Orca-LICENSE.txt)。界面使用原版 Geist 字体，见 [SIL OFL 1.1](web/public/licenses/Geist-OFL.txt)。旧版离线测试的计划解析使用 `github.com/robfig/cron/v3` v3.0.1 和 `github.com/teambition/rrule-go` v1.8.2。相关 MIT 许可见 [Bots 第三方许可](docs/BOTS-LICENSES.md)。

主要依赖：React（MIT）、Tiptap（MIT）、ProseMirror（MIT）、Lucide（ISC）、DOMPurify（Apache-2.0 或 MPL-2.0）、Marked（MIT）、Turndown 与 turndown-plugin-gfm（MIT）、Vite（MIT）、TypeScript（Apache-2.0）、Playwright（Apache-2.0）、Go（BSD-3-Clause）。详细版本见 package-lock.json，许可证原文随依赖分发在 node_modules 中。项目内 Go 工具链 LICENSE 见 `.tools/go/LICENSE`。

没有复制原应用品牌图标、字体资源或 Nucleo 商业图标。

主页移植：`web/src/homeMotion.ts`、`FolderCard.tsx`、`HomeView.tsx` 和 `DocumentPreview.tsx` 的几何参数、弹簧算法、预览与网格规则改写自 Quiet.md 的 `home.rs`、`home_folder.rs`、`home_preview_style.rs`、`sidebar_drag.rs`；`web/public/illus/blank-doc.svg`、`empty-list.svg` 复制自原项目 `assets/illus/`。均保留原 MIT 许可，见 `docs/QUIET-MD-LICENSE`。

侧栏拖动：`web/src/SidebarTree.tsx` 中的行距/缩进、投影落点算法、悬停展开阈值、弹簧与抽屉动画参数移植自 Quiet.md 的 `src/sidebar_drag.rs`，原 MIT 许可见 `docs/QUIET-MD-LICENSE`。

移动目标弹窗：`web/src/MoveDialog.tsx` 和 `moveDialog.css` 的双栏结构、尺寸、行距、搜索与目标过滤规则移植自 Quiet.md 的 `src/tree.rs`，原 MIT 许可见 `docs/QUIET-MD-LICENSE`。

文内查找替换与文档信息：`FindPanel.tsx` / `findPanel.css`、`DocumentInfo.tsx` / `documentInfo.css` 的布局、匹配与统计规则移植自 Quiet.md 的 `src/editor/find.rs`、`src/docinfo.rs`，原 MIT 许可见 `docs/QUIET-MD-LICENSE`。

文档布局、页宽与阅读模式：`DocumentLayout.tsx`、`documentLayout.css`、`PageWidthControl.tsx` 的布局算法、目录条目规则及交互参数移植自 Quiet.md 的 `src/editor/catalogue.rs`、`src/docmenu.rs`、`src/modes.rs`、`src/editor/reading.rs`，原 MIT 许可见 `docs/QUIET-MD-LICENSE`。

文档菜单与副本：`DocumentSubmenu.tsx`、置顶快捷区和复制逻辑的布局/行为参照 Quiet.md `src/docmenu.rs`、`src/sidebar.rs`、`src/folders.rs`、`src/editor/view.rs::copy_markdown`；原 MIT 许可见 `docs/QUIET-MD-LICENSE`。`printDocument.ts` 为浏览器打印适配，未移植原生打印管线。

设置与主题：`SettingsView.tsx` / `settingsView.css` 的布局和示例文字移植自 Quiet.md `src/settings.rs`；`web/public/themes/{feishu,craft,notion,obsidian}.css` 复制原项目 MIT 主题。`scripts/import-themes.py` 的深色转换改写自 `src/theme.rs`（保留 OKLab 矩阵与混合公式），生成 `web/src/nativeThemes.css`。原 MIT 许可见 `docs/QUIET-MD-LICENSE`。

快捷键：`shortcuts.ts`、`ShortcutSettings.tsx` / `shortcutSettings.css` 的分组、录制、冲突/恢复规则和布局参照 Quiet.md `src/shortcuts.rs`；`ShortcutHelp.tsx` / `shortcutHelp.css` 的抽屉结构参照 `src/modes.rs`。原 MIT 许可见 `docs/QUIET-MD-LICENSE`。

代码块：`CodeBlock.tsx` / `codeBlock.css` 的语言菜单、名称、折叠、换行和行号规则参照 Quiet.md `src/editor/render.rs`、`overlays.rs`、`caption.rs`；`codeSyntax.ts` 的扫描器移植自 `src/highlight.rs`，`scripts/import-code-syntax.py` 从该文件及 `crates/core/src/lang.rs` 提取语言配置，生成 `codeSyntaxData.json`。原 MIT 许可见 `docs/QUIET-MD-LICENSE`。

表格：`SourceTable.ts` / `TableControls.tsx` / `tableControls.css` 的选区工具栏、行列边缘控件、背景面板、对齐和标题开关参照 Quiet.md `src/editor/table.rs` / `overlays.rs`、`crates/core/src/editor/table_ops.rs`。`tableMovement.ts` 参照整行列移动的边界检查、选区映射和单次撤销语义，使用 ProseMirror 节点重新构造网格。`scripts/import-themes.py` 中的选色器色阶来源于 `core/palette.rs` 和 `theme.rs::hue`。原 MIT 许可见 `docs/QUIET-MD-LICENSE`。

聚焦适配：`SourceFocus.ts` 改写自 Tiptap 的 MIT `@tiptap/core/src/commands/focus.ts`，保留选择与滚动语义，增加用户转向其他输入框后取消延迟聚焦的处理。Tiptap 许可随依赖分发。

固定表头：`StickyTableView.ts` / `stickyTable.css` 参照 Quiet.md `src/editor/table.rs::Sticky` 的启用条件、26px 视口偏移、底部约束和顶部遮罩；DOM 表格视图继承 Tiptap MIT `TableView`。

插入面板与尺寸选择：`SlashMenu.tsx`、`insertMenu.css`、`InsertSizePicker.tsx`、`insertSizePicker.css` 参照 Quiet.md `overlays.rs::slash_menu_into` / `size_picker` 和 `view.rs::run_slash_with`；`scripts/import-themes.py` 中插入面板颜色来源为 `feishu_theme::ud`。保留 MIT 许可及上述原始来源说明。

通用块与结构缩进：`BlockControls.tsx` / `blockControls.css` 参照 Quiet.md `overlays.rs::handle` / `block_menu` 和 `menus.rs::TURN_ITEMS`；`SourceNesting.ts` 依据 `crates/core/src/editor/core.rs::can_indent` / `indent_one` / `outdent_one` 实现父子层级规则，使用 ProseMirror 节点/事务及列表命令。原项目 MIT 许可见 `docs/QUIET-MD-LICENSE`；图标使用 Lucide，未复制原项目商业图标。

块拖动与选区：`blockDrop.ts` / `BlockDrag.tsx` / `blockDrag.css` 对照 Quiet.md `src/editor/drag.rs::Walk`、`block_autoscroll` 和 `drag_ghost` 的落点、阈值、尺寸与取消规则；`blockMovement.ts` 对照 `core.rs::move_blocks`；`BlockSelection.ts` 对照 `block_sel_ids` / `block_sel_move`，使用 ProseMirror 自定义 Selection、Decoration 和历史书签。原 MIT 许可见上述许可文件。

折叠、文字拖选及历史：`SourceFolding.ts` / `BlockFolds.tsx` / `blockFolds.css` 对照 Quiet.md `core.rs::can_fold` / `toggle_fold` / `fold_end` / `unfold_to` / `keep_outside_history` 与 `render.rs::fold_button`；`SourceTextDrag.ts` 对照 `view.rs::drag_to` / `text_autoscroll`；`SourceHistory.ts` 对照 `app.rs::open` 的新编辑器历史边界并复用 ProseMirror MIT 历史插件。

块转换：`blockConversion.ts` / `SourceConversion.ts` 对照 Quiet.md `core.rs::turn_into` / `wrap_blocks` / `turn_one` / `lift_out_of_container` / `toggle_turn_into`；`codePreferences.ts` 对照 `view.rs::last_lang` / `set_lang`。原项目 MIT 许可见 `docs/QUIET-MD-LICENSE`。

公式：`Equation.ts` / `EquationEditor.tsx` / `equation.css` / `equationMath.ts` / `equationMarkdown.ts` / `EquationClipboard.ts` 参照 Quiet.md `math.rs`、`overlays.rs::equation_editor`、`view.rs` 的公式编辑与复制粘贴和 `core/paste.rs` / `core/markdown.rs` 的公式规则。KaTeX 0.19.1 及其打包字体为 MIT，原文许可见 node_modules/katex/LICENSE，并随网页分发于 web/public/licenses/katex-LICENSE.txt；保留 Quiet.md MIT 许可。错误提示的三角图形为本项目绘制，未使用 Nucleo 资源。

Emoji：`emoji.ts` 的 TSV 字段解析、分类、默认最近项、随机排除项和词首搜索排序参照 Quiet.md `src/editor/emoji.rs`，数据来自其 MIT 授权的 Emoji TSV；保留原项目许可，未引入 Nucleo 图标。

全选：`BlockSelection.ts` 的逐级全选与单元格内容选区参照 Quiet.md `crates/core/src/editor/core.rs::select_all / stop_chain`，绘制规则参照 `src/editor/render.rs::block_tint`；保留原 MIT 许可。

高亮块：`CalloutControls.tsx`、`calloutStyle.ts`、`callout.css` 的容器几何、表情首行对齐及三组配色面板参考 Quiet.md `src/editor/render.rs`、`emoji_picker.rs`、`overlays.rs`；原 MIT 许可见 `docs/QUIET-MD-LICENSE`。

写作编辑器顶栏和文档菜单：`writingEditor.css`、`PageWidthControl.tsx`、`DocumentSubmenu.tsx` 及文档操作逻辑参考 Quiet.md `src/app.rs::page_header`、`src/docmenu.rs` 和 `src/editor/render.rs`。保留原 MIT 许可；网页端使用已有 Lucide 图标，未复制 Nucleo 资源。

图片尺寸操作：`ImageControls.tsx` 的四角手柄几何、水平增量取整、最小 32px 与列宽约束参考 Quiet.md MIT `src/editor/image.rs`。`SourceImage.ts` 基于现有 MIT Tiptap Image 扩展保留原生 img 节点；未引入新增图标资源。

标题与图标布局：`DocumentTitle.tsx` 参考 Quiet.md `src/editor/render.rs::render_item` 的可换行标题文本；图标间距和顶偏移取自 `src/editor/cover.rs::doc_icon_el`。保留原 MIT 许可。

成员页：布局、交互、72 个像素头像图案依据用户指定的 https://app.raft.build/s/cloudagent/members 可见界面实现。原站服务端源码不可访问，本地接口为独立实现。
Space Grotesk / Space Mono 字体来自该页面的已加载字体资源，使用 SIL Open Font License 1.1，许可证分别随应用分发于 web/public/licenses/space-grotesk-OFL.txt 和 space-mono-OFL.txt。

外接磁盘端口功耗：`scripts/monitor-sensors/SMCPowerReader.swift` 改编自 [WhatPort](https://github.com/darrylmorley/whatport) 的同名文件，MIT，Copyright (c) 2025 Darryl Morley；具体上游提交记录在文件头。完整许可保留于 `scripts/monitor-sensors/WHATPORT-LICENSE`。本地修改使缺失的电压/电流传感器返回不可用，避免误报零功耗。`main.swift` 为本项目实现，按硬盘盒名称找到 HPM 端口，并通过 UUID 对应 SMC 通道，读取端口实际电压 × 电流；范围包括 SSD 与硬盘盒。

## Open WebUI（独立本地服务）

知识问答嵌入用户本机源码编译出的原版 Open WebUI，本次验证版本为 v0.13.3。上游前后端通过独立本机服务运行，没有将其代码复制进工作站构建产物。工作站维护独立的 ASGI 集成脚本，提供本地会话引导、主题同步和 RAG 上下文适配。安装脚本在上游源码目录创建独立 Python 环境并构建原版前端，运行数据保存在工作站 `data/openwebui`。

项目地址：https://github.com/open-webui/open-webui 。适用许可见该仓库的 `LICENSE`、`LICENSE_NOTICE` 和 `LICENSE_HISTORY`；当前版本使用带品牌条款的 Open WebUI License。工作站知识问答界面保留 Open WebUI 名称。Qwen/Ollama 模型由用户独立下载，适用各自模型许可。


## Open Terminal（独立本地 CLI 服务）

知识问答通过官方 Open Terminal 提供本机 Codex、Claude Code 等 CLI 的原生会话。本次验证版本为 0.17.17；源码独立位于`.tools/services/open-terminal`，使用独立 Python 环境，未复制其代码到工作站前端构建产物。项目地址：https://github.com/open-webui/open-terminal ，MIT 许可见该仓库 LICENSE。第三方 CLI、账户与模型服务遵循各自许可和使用条款。


## 本机数据库及可选服务

工作站使用 MySQL 8.4 独立进程和 Go 驱动 [go-sql-driver/mysql](https://github.com/go-sql-driver/mysql)（MPL-2.0）。驱动依赖 [filippo.io/edwards25519](https://github.com/FiloSottile/edwards25519)（BSD-3-Clause）。具体版本由 `go.mod` 和 `go.sum` 锁定。

[scripts/services.sh](scripts/services.sh) 从上游下载指定提交的 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness)、Open WebUI 和 Open Terminal，分别在本机构建。上游代码与二进制包均不纳入本仓库，各项目适用其各自许可。

画板中的图形文字使用 [Noto Sans SC 2.004](https://github.com/google/fonts/tree/main/ofl/notosanssc) 的本地可变字重子集。字体版权归 Adobe 所有，采用 SIL Open Font License 1.1。许可全文见 [OFL.txt](web/src/whiteboard/fonts/OFL.txt)，字体文件也保留了许可。使用 [build-board-fonts.py](scripts/build-board-fonts.py) 可重新生成两个 WOFF2 文件。

## 写作模板库

[模板封面](web/src/templateCovers)的八张横幅取自用户提供的飞书模板库截图，用于本机写作界面对照。素材权利归原权利人。对外分发前需确认授权或替换封面。卡片使用量取自同一张截图，属于静态参考值。模板正文和画板由本地编辑器生成，可独立编辑。
