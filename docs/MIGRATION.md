# Quiet.md → myWorkStation 网页端迁移

## 确认的范围

用户源码 `../quiet-md`，工作区 `.`。个人使用、本机访问、独立存储，沿用文档树与简洁写作布局。前端 React/TypeScript/Tiptap；后端按用户要求采用 Go。

这是一阶段功能迁移，浏览器编辑层重新实现，尚未达到原桌面版本全部功能对等。

## 架构映射

| Quiet.md | 网页版 |
|---|---|
| GPUI Workspace / sidebar / home | React 工作空间、文档卡片和文件夹树 |
| Rust `editor::Core` 与自绘文本 | Tiptap / ProseMirror 管理编辑、选区、撤销 |
| Rust `store` 与实际文档目录 | Go 标准库 API、原子 JSON 存储、进程锁 |
| Markdown / DocxXML 转换 | 浏览器转换为 Tiptap JSON，复杂 XML 原件单独保留 |
| 500ms 延迟保存与错误处理 | 600ms 延迟保存、串行请求、版本检查、浏览器草稿恢复 |
| 文档库与本地附件 | `data/library.json` + `assets/` + `originals/` |

## 可靠性约束

1. 文档更新携带 revision；服务端只接受当前版本，冲突返回 409。
2. 写入成功后才发布新内存状态。临时文件完整写入并同步后，原子替换文档库。
3. 保存失败时保留草稿并阻止页面内文档切换；关闭页面提供未保存提示。
4. 未保存草稿写入浏览器 localStorage；版本一致时重开恢复，版本不一致时单独归档，支持下载恢复 JSON。
5. XML 原文件与转换副本分开保存，网页编辑仅修改副本。
6. 文档库受进程锁保护，避免两个服务同时写入；当前锁实现面向 macOS/Linux。
7. 后端仅绑定回环地址，并校验 Host/Origin；上传图片限制格式与体积。
8. 测试仅使用临时文档库，原始源码和桌面端用户数据保持原状。

## 项目结构

- `server/main.go`：本机 HTTP 服务、存储与 API。
- `server/main_test.go`：数据持久化、冲突、恢复、写入失败、来源限制测试。
- `web/src/main.tsx`：工作空间 UI、编辑器与保存队列。
- `web/src/formats.ts`：Markdown / DocxXML 转换和 Markdown 导出。
- `web/src/style.css`：布局、配色、编辑器样式与明暗主题。
- `tests/workspace.spec.ts`：浏览器功能与故障恢复测试。
- `tests/fixtures/quiet-all-blocks.xml`：原项目全块格式兼容性样本。
- `scripts/start.sh`：一键构建与启动。

## 验收与边界

验证生产构建、Go race 测试、Go vet、Chrome 端到端流程，具体结果见交付说明。测试覆盖中文及 emoji 内容，但自动输入测试不等于真实操作系统输入法测试。没有沿用原生应用的百万字性能指标。

下阶段优先：XML 复杂块兼容和附件迁移、整库导入导出、Safari/Edge/真实输入法测试，再决定是否增加同步和账号。大型文档场景需要进一步测量与优化；当前 JSON 文档库每次保存重写整份索引和正文。
