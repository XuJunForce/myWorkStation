# 监控信源

全新数据目录的分组和监控项均为空。创建第一项时可以自动建立默认分组。监控配置、密钥、视图和历史由本机 MySQL 持久化。只有采集失败和超过阈值的指标计入告警。

每张卡片的「配置」和「新增监控项」均提供信源设置。指标模板只控制展示语义，采集由 `source` 配置决定，不再根据模板在后端偷偷选择探针或估算读数。

## 获取方式

- **本机 Bash**：在运行服务的机器上，以当前用户执行 `/bin/bash -o pipefail -c`。可设置工作目录；命令输出纯数值或 JSON。默认 PATH 包含 Homebrew 的常见安装目录。例：`sysctl -n vm.loadavg | awk '{print $2}'` 读取 macOS 的一分钟负载。命令保存后会反复执行，应使用读取数据的命令。
- **HTTP API**：配置 Base URL、API 相对路径（支持查询参数）、GET/POST、请求头、请求体、Bearer Token。URL 以 Base URL 加相对路径拼接，例如 `https://example.com/v1` + `/metrics` 得到 `https://example.com/v1/metrics`。自定义认证可放在 `X-API-Key` 等请求头；POST JSON 时应设置 `Content-Type: application/json`。请求由本机后端发送，不依赖浏览器 CORS。
- **手动数值**：显式选择后才填写固定数值，用于没有自动接口的读数。
- **待配置**：没有可靠信源，显示「—」，不会伪造读数。

JSON 字段路径支持 `data.balance`、`balance_infos[0].total_balance` 或 `$.balance_infos.0.total_balance`；支持数值字符串。它是简单对象/数组字段选择器，不支持 JSONPath 过滤器、通配符和带点的字段名。纯数值模式要求整个输出为一个有限数值。

## 测试、刷新与错误

「测试采集」会执行一次未保存的配置，显示提取值和耗时，不添加卡片、不修改历史。每项可设置 3–86400 秒采样间隔及 1–20 秒超时。服务运行期间，后台持续采集，即使关闭监控页面也会继续。画板刷新间隔控制浏览器同步频率；「立即采样」会触发后台采集，结果在下一次界面同步时显示。

最多同时采集四项；慢源不会锁住配置编辑。命令超时终止整个进程组，响应/输出限制为 1 MiB，HTTP 不自动跳转。非 2xx 状态、执行失败、缺失字段、无效数字等会显示错误。失败不追加历史、不更新时间；已有有效值会保留并注明是上次成功读数。更换信源会清空原源的趋势，避免混合无关数据。编辑中换源或删除卡片后，旧请求的结果不会覆盖新配置。

## 现有监控项迁移

旧配置首次加载时备份为数据目录中的 `monitor.before-sources.json`，再写入可编辑信源。未配置真实信源的旧内置数字和演示历史会清除。旧的用户自建手动项仍明确保留为手动信源，名称、分组、阈值和卡片布局保留。

- 内外置磁盘温度提供可编辑的 `smartctl -a -j` 命令和 `temperature.current` 字段。外接盘默认查找第一个外置物理盘，可修改为具体设备。需要已安装 smartmontools，并具备读取权限。
- CPU 温度提供 `osx-cpu-temp` 命令，需要安装兼容本机的工具；没有有效正温度时显示采集失败。该工具不保证支持所有 Apple Silicon 机器。
- 风扇转速、功耗及没有真实额度接口的订阅项默认标为待配置，需接入适配本机的工具或账户接口。不同服务的订阅额度不能假设等同于 API 余额。
- 外接盘可自行配置 `scripts/read-external-disk-power.sh '设备名称'`，JSON 取值为 `watts`。脚本按硬盘盒名称查找 HPM 物理端口，再通过控制器 UUID 对应 Apple SMC 的实际电压、电流通道，相乘得到端口输出功耗。它包含 SSD 与硬盘盒，不是裸 SSD 芯片功耗，也不是 NVMe 额定功耗。初次运行使用 Swift 编译读取工具；之后复用 `work/monitor-port-power`。设备未连接、同名硬盘盒匹配不唯一或遥测缺失时返回采集失败，绝不返回假零值。
- DeepSeek 余额使用可编辑的 `https://api.deepseek.com`、`/user/balance` 和 `balance_infos.0.total_balance`。旧密钥迁入该源；原 DeepSeek 密钥设置仍兼容。

数据库目录权限为 `0700`，本地连接凭据权限为 `0600`。Token 和敏感请求头不回传明文，编辑时留空 Token 或保留请求头的 `••••` 可保留原凭据；可显式清除 Token。测试错误不回显响应正文和命令 stderr，避免凭据随错误消息泄露。命令、URL 与请求体应避免直接嵌入密钥，优先使用专门的认证字段。

## 设计参考

沿用成熟采集器的命令/HTTP 输入、输出解析、独立周期与超时分离的方式：

- [Telegraf Exec 输入](https://github.com/influxdata/telegraf/blob/master/plugins/inputs/exec/README.md)
- [Telegraf HTTP 输入](https://docs.influxdata.com/telegraf/v1/input-plugins/http/)
- [Prometheus 采样周期与超时配置](https://prometheus.io/docs/prometheus/latest/configuration/configuration/)
- [osx-cpu-temp 支持的输出与参数](https://github.com/lavoiesl/osx-cpu-temp)
