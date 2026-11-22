# 运行时与模型目录

2026-11-15 在已登录的 Raft `cloudagent` 中打开创建 Agent 弹窗，并比较 Claude Code / Codex CLI：

- 切换运行时会重新载入表单与模型目录，模型/默认值随运行时变化。
- Claude Code 显示 Claude 系列模型；Codex CLI 显示这台 Computer 上 Codex 可用的模型。
- 模型控件允许填写自定义模型 ID，模型不是一份永久不变的全局枚举。
- 公开前端的 `useRuntimeModels` 请求 `/servers/{server}/machines/{machine}/runtime-models/{runtime}`；新版 `useRuntimeFormV2` 使用运行时表单与依赖选项源。存在 loading、缓存/过期、不可用和建议选项等状态。

本地实现：

- 创建与编辑共用按运行时加载的目录。`GET /api/agents/runtime-models/{runtime}` 返回模型 ID、显示名称、来源，以及该模型支持的推理档位、默认推理强度和快速模式能力。
- Codex 从本机 `CODEX_HOME/models_cache.json`（缺省 `~/.codex`）读取可列出的模型，过滤隐藏项、去重；不返回账户标识、配置或凭据。刷新列表重新读取缓存，不代表远端账户重新授权或实时探测。
- Claude 提供 opus/fable/sonnet/haiku 别名建议；DeepSeek 提供自身模型建议。其他运行时无已知目录时允许默认与自定义 ID。建议不是已验证可用性声明。
- 切换运行时清空原模型覆盖值；默认值存为空，不会把 `Claude Code`、`Codex CLI` 等运行时名字传作 `--model`。
- 修改时可清除模型恢复默认；仅修改运行时而不传模型时，后端也清空旧模型。已有自定义 ID 保持可编辑。

本地尚未实现 Raft 完整的运行时表单协议、所有 CLI 的实时目录探测，以及账户/提供方决定的模型权限查询。

推理强度、快速模式与高级设置的逐项核对及执行验证见 [RUNTIME_CONFIGURATION_PARITY.md](RUNTIME_CONFIGURATION_PARITY.md)。
