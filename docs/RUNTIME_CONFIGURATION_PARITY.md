# Agent 运行时配置核对与验收

核对范围：用户提供的 Raft「创建 Agent / Codex CLI」完整表单，以及同一设置在工作站创建和编辑入口的闭环。参考截图：`589de1b3-94eb-4649-ab78-3770fe8dcb4d/image-1.png`。核对时间：2026-11-15。

参考依据：该截图、此前在已登录 Raft 页面观察到的 Claude/Codex 表单，以及参考站公开的 `reasoningEffortOptions`、`RuntimeConfigFields`、`runtimeConfigForm` 和模型目录组件。当前一轮 Chrome 接管多次中断，因此没有把未成功的浏览器操作记为验证通过。

## 截图中每个入口的对应实现

| 项目 | 工作站行为 | 验收依据 |
|---|---|---|
| 计算机 | 默认本机。选择已配对的在线设备后，按设备 ID 路由标准 Codex 文字请求 | `computers.spec.ts`、`device_runner_test.go` |
| 名称与骰子 | 随机名称、手动输入、空名禁用 | `raft-create-agent.spec.ts` |
| 描述与计数 | 可选，最多 3000 字符，实时计数 | `raft-create-agent.spec.ts` |
| 运行时 | 区分本机已安装与已接入的全部执行器；切换时重置模型、推理、快速模式和专有配置 | `runtime-models.spec.ts` |
| 模型 | 目录、默认值、搜索、自定义 ID、保留当前自定义模型 | `runtime-models.spec.ts` |
| 模型刷新 | 重新读取本机目录，失败显示建议，支持重试 | `runtime-configuration.spec.ts` |
| 推理强度 | 创建与编辑共用控件；按模型读取选项和默认值，包含模型实际支持的 Max/Ultra | `runtime-models.spec.ts`、`TestReasoningCapabilitiesPersistenceAndValidation` |
| 推理强度刷新 | 独立入口刷新同一能力目录；不支持的旧选择会回退 | `runtime-configuration.spec.ts` |
| 快速模式及成本说明 | 随模型能力显示；开关明确传递给 CLI，关闭时不继承宿主的快速档位 | `TestSharedRuntimeConfigurationReachesCLI` |
| 高级设置 | 折叠/展开环境变量；添加、修改、删除、重复与无效名称校验 | `runtime-configuration.spec.ts` |
| 取消与创建 | 焦点约束、取消、提交中禁用、失败保留草稿并可重试 | `runtime-configuration.spec.ts` |
| 对应编辑入口 | 读取已保存设置、修改、恢复默认、同样的能力与校验规则 | `runtime-configuration.spec.ts` |
| 键盘、小窗口与主题 | 方向键、Home/End、Enter、Escape、浮层避让、可见固定页脚、浅深色无描边表面 | `runtime-configuration.spec.ts`、`surfaces.spec.ts` |

## 配置实际如何执行

- Codex：模型缓存仅提取可列出的模型、`supported_reasoning_levels`、`default_reasoning_level` 与 `service_tiers`。不输出账户身份或凭据。所选推理通过 `model_reasoning_effort` 传递；快速模式通过 `features.fast_mode` 和 `service_tier` 设置。
- Claude：参考站使用的 Low/Medium/High/XHigh/Max；创建、编辑共用模型选择、默认/自定义提供方、API Key/Auth Token 和高级启动命令。推理传入 `--effort`，快速模式传入 `--settings`，提供方仅通过此 Agent 的环境变量生效。启动命令解析为 argv，不执行 shell 插值或运算符。
- Doubao：本机 `--help` 明确提供 `--model` 和 `--effort`，现已传递；没有档位目录时允许填写受运行时支持的推理值，留空使用其默认值。
- Hermes：本机 `--help` 提供 `--model`，现已传递；没有推理强度或快速模式入口时不显示这两项。
- DeepSeek Harness 使用工作站构建的 CLI、本机 dsh 或 macOS 桌面版内置 CLI。模型按全局、headless、Web、桌面配置的优先级从 `$DSH_HOME`（默认 `~/.dsh`）下的 `cordis.patch.yml` 读取。模型目录展示默认模型和当前提供方本地配置的模型，不查询远程账户。选择「默认」会在执行时重新读取配置，旧的 deepseek-chat 和 deepseek-reasoner 同样跟随默认值。任务通过标准输入交给只读的 `dsh headless`，使用临时配置指定提供方和模型，登录由 Harness 管理。
- 环境变量结构统一为 key/value 映射；同名变量覆盖继承值，不生成重复环境键。
- 服务端拒绝不支持的模型/推理组合、快速模式、无效环境变量与无效命令。配置写入失败会回退，不向前端报告虚假的保存成功。

## 范围与来源限制

模型缓存反映本地可选名称。刷新目录不会重新登录，也无法证明特定账户能使用某个模型。标准本机 Codex 的用量卡片通过 [Codex App Server](https://developers.openai.com/codex/app-server/) 读取账户返回的时间窗口、已用比例和重置时间。自定义命令、额外环境变量及其他设备的运行时不共享这一份账户统计。

支持在本机与已批准的配对设备之间切换标准 Codex 文字执行。限制和故障处理见[工作站协作指南](AGENT_COLLABORATION.md)。未复用 Raft 云端表单协议。Pi 和 Kimi 执行器仍未接入。

## 结果

生产构建通过；Go 服务端测试通过，包括实际启动无联网的模拟 CLI 来核对模型、推理强度、快速模式、提供方、启动命令和环境变量；浏览器检查覆盖创建/编辑与本次相关的成员、Computer 和表面回归。这些自动回归使用独立文档库与临时 Agent。真实模型验证单独记录，按执行轨迹确认调用、时延和结果。

截图：`work/runtime-config-light.png`、`work/runtime-config-dark.png`、`work/runtime-config-small.png`。
