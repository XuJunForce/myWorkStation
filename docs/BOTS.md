# agec Bots

在工作台的「多 Agent」旁选择 [Bots](http://127.0.0.1:47821/bots)。点击左上角的 agec 字样可返回工作台，也可以按 `⌘⌥Home` 或 `Ctrl+Alt+Home`。

## 使用

- **关闭当前标签**　在 Mac 的普通 Chrome 标签页里，点击 Bots 内容区。左上角出现 `⌘W` 后，按 `⌘W` 可关闭当前内部标签，保留主聊天和浏览器标签页。仍按原有规则处理未保存的修改。切到其他网页、地址栏或应用后，快捷键恢复原行为。未显示 `⌘W` 时请点内部标签上的 ×，此时按键仍可能关闭 Chrome 标签页。

- **创建和切换**　在侧栏 Bots 旁点「＋」创建 Bot，按向导选头像、名称和智能体。需要模型回复时，请使用已安装且已登录的本机智能体。展开 Bot 可回到「主聊天」。选择会话、发送消息、观察进度和停止运行都由 agec 处理。
- **主页**　这里显示最新状态、事项和自动化。「巡视」依照 Bot 的设置和运行记录显示下次时间。今天、明天、即将到点时的格式不同。移入鼠标或用键盘聚焦这一行时，操作按钮会占用时间的位置。
- **连接器**　点「添加连接器」，可按名称搜索、按类别筛选，或点「通过 URL 添加」。应用、可用工具和授权范围由当前 agec 版本、登录状态及所在团队决定。添加本地命令前应核对命令来源。外部应用的登录、授权和写操作需按应用提示确认。
- **Google 应用密钥**　在第 7 步点击「导入密钥文件」，选择从 Google Cloud 下载的桌面应用 OAuth 客户端 JSON（最多 64 KB）。取消后可重选。请勿将文件发到聊天中。网页版不会自动查看浏览器的下载目录。
- **聊天和成员**　切换右栏的「聊天」查看 Bot 的会话。团队共享取决于 agec Cloud 账号和团队权限。尚未登录时，「成员」中没有可用的共享授权。
- **文件**　右栏的「文件」打开 Bot 目录。可以搜索、折叠、刷新，双击文件打开编辑器，按 `⌘S` 或 `Ctrl+S` 保存。角色、长期记忆和技能保存在 `SOUL.md`、`MEMORY.md` 和 `skills/`，其他文件和隐藏目录也由原版文件管理器展示。
- **直达**　`/bots/<名称>` 进入指定 Bot 的工作区。打开群聊或群内话题时，地址中的 `room` 标识当前会话，刷新页面及浏览器前进、后退都会按此标识恢复。可以在链接末尾添加 `?tab=connectors`、`?tab=files`、`?tab=chats` 或 `?tab=people`。默认打开主页。

## 命令行

在相邻的 `work-cli` 项目中执行 `make install`。只需 `work-cli` 一个入口。

```sh
work-cli agec status --json
work-cli agec bot list
work-cli bot list
work-cli agec --bot list
work-cli --bot list --json
work-cli bot chats --bot '泡泡' --json
work-cli agec skills get agec-cli --reference bots
```

`work-cli agec --help` 列出当前工作站支持的命令，`work-cli bot --help` 查看 Bot 子命令。Bot 列表加 `--json` 后可从 `result.bots` 读取。`--dry-run` 仅预览参数。工作站使用自定义路径时，将 `WORK_CLI_AGEC_DATA` 设为该实例中包含 `cli/bin/` 的配置目录绝对路径。

Bot 启动指令、工作目录的 `AGENTS.md`、巡视和记忆整理提示、工作分派及内置指南中的工作站命令统一使用 `work-cli agec`。请确保启动工作站的环境能在 `PATH` 中找到 `work-cli`。工作站为本地会话设置 `WORK_CLI_AGEC_DATA`，让这些命令使用当前实例的数据和原有调用者权限。旧会话在下一轮收到更新后的规则，确认接收后不再重复附加。历史消息、个人角色和记忆保留原文。

## 启动与源码

从项目根目录运行 `npm start`。工作站取得本机入口和数据目录锁后，启动并监护自己的 `agecd`。重复启动复用现有工作站。更新代码时先正常退出旧进程，再执行 `npm start`。无需单独启动 agec、Harness 或知识问答。

正式入口将 [上游源码](https://github.com/stablyai/orca/tree/2d453896686ed0827213756f6a9d89f286877d68) 的 Web 渲染器和 `agecd` 一起构建，版本固定为 `2d453896`。工作站使用本机浏览器配对和同源 WebSocket 转发。聊天、文件、任务、工具权限和调度使用 agec 自己的组件、接口及存储。浏览器的系统快捷键、窗口、设备访问和桌面集成受 Web 客户端及浏览器权限限制。

- 首次构建需要 Git、tar、Node.js 24、pnpm 和原生模块编译环境。agec 锁定 pnpm 12.18.0。`npm run build:bots` 可单独预构建，不启动服务。
- 构建脚本优先从项目同级的 `orca` Git 仓库提取固定提交。使用其他本地路径时设置 `MWS_AGEC_SOURCE`。未指定路径且同级仓库缺少该提交时，脚本从上游获取这一提交。
- [构建脚本](../scripts/build-agec-bots.mjs) 只在 `.tools/` 中解包和应用[工作站适配](../integrations/agec-bots/)。源码仓库和独立桌面应用 的数据目录保持独立。版本产物按内容缓存，运行中的服务继续使用启动时的版本。[上游许可](../web/public/licenses/Orca-LICENSE.txt) 随产物保留。

工作站通过 `/agec-bots/web-index.html` 提供界面。`/api/bots/agec/session` 和 `/api/bots/agec/socket` 只接受同源配对和连接。更新后刷新旧标签页即可继续使用已有浏览器身份。构建时会更新内置显示文案、品牌图案、工作站入口和 Bot 指令模板，保留用户文本、Bot 头像、第三方应用标识、文件格式和协议名称。

## 数据与迁移

新安装使用 `data/bots/agec/`，使用 `-data` 时跟随工作站数据目录。已有安装继续使用 `data/bots/orca/`，保留已记录的绝对路径。两处都有数据时，启动会提示先核对目录，不会自动合并或覆盖。Bot 文件位于其下的 `bots/<目录名>/`。配对信息、聊天日志、凭据和配置随独立的主机配置保存。不要公开工作站入口或提交数据目录。备份时先正常关闭工作站，再复制完整的数据目录。模型登录仍使用相应 CLI 的配置。工作站不替用户改写全局智能体钩子或更新目录信任列表。

首次启动从旧版工作站数据读取未归档 Bot 的名称、头像、模型、推理强度、暂停状态、角色、记忆、技能和主聊天文本。可用的消息时间、运行耗时和已经发出的提醒回复随历史保留。导入不触发首次问候，不重发消息，也不重新执行提醒。导入进度记录在 `workstation-progress-v1.json`，完成后写入 `workstation-imported-v1.json`，后续启动跳过导入。

旧 MySQL 和旧文件保留作备份。已归档 Bot、群聊、其他会话、外部事件、附件、工具凭据和旧计划不自动导入。需要继续执行的计划或外部授权请在 agec 中核对后启用。聊天历史导入也不会恢复原 CLI 的远端会话标识。旧版 Bot 任务执行器和外部事件回调在正式模式下停用。

## 验证

`GET /api/bots/engine` 返回本机引擎的模式、状态和构建标识。正式环境就绪时为 `mode=agec`、`state=ready`。配对或运行失败会显示错误或等待恢复，不会切换到离线数据。

`npm run test:bots-native` 在临时目录启动工作站和真实的 agec 前后端，使用隔离的模拟 Codex 进程及本地 MCP 测试工具。先安装项目依赖和 Playwright Chromium。测试覆盖旧记录导入、CLI 与浏览器一致性、巡视时间与暂停恢复、五个侧栏标签、应用目录和本机工具授权、文件保存、发送与中断、新建 Bot、模型选择、群聊及浏览器历史、主题、重启重连及子进程清理。可通过 `MWS_BOTS_SHOTS` 指定截图目录。

原生测试还会生成并检查启动、恢复、巡视、记忆整理、连接器和工作分派提示。运行 `WORK_CLI_BINARY="$(command -v work-cli)" npm run test:bots-native`，可同时验证四种 Bot 入口及内置技能指南，并从隔离的 Bot 会话执行真实的 `work-cli agec bot list`、`work-cli agec skills get agec-cli --reference bots` 和 `work-cli agec bot connectors`。

`npm run test:e2e -- tests/bots.spec.ts` 验证旧版离线样例，使用 `-agents mock`。正式 agec 集成的回归测试应单独运行 `npm run test:bots-native`。
