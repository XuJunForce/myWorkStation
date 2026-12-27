# 在其他设备上接收工作站通知

## 配对与使用

1. 在运行工作站的电脑上打开 [通知设置](http://127.0.0.1:47821/agents?notifications=settings)，也可以从多 Agent 右上角的铃铛进入。在「其他设备」下点「添加设备」。
2. 在要接收通知的设备上扫码，或打开界面里的 HTTPS 地址，填写电脑显示的 12 位配对码。每个码只能提交一份订阅，有效期为 10 分钟。请勿分享二维码或链接。
3. 对于 iPhone 和 iPad，先在 Safari 里把接收页添加到主屏幕，再从主屏幕图标打开，手动输入 12 位配对码。系统需要支持 [主屏幕 Web Push](https://webkit.org/blog/13878/web-push-for-web-apps-on-ios-and-ipados/)。
4. 核对来源，填写设备名，点「允许通知并配对」。将设备上显示的 6 位确认码输入电脑，点「确认配对」。看到陌生设备名时请取消配对。
5. 点该设备旁的「发送测试通知」。此操作会先保存当前通知偏好。推送服务接受请求后，接收页的后台服务会在调用系统通知接口成功后回传一次性回执。它无法判断用户是否亲眼看到了通知。系统专注模式或权限仍会影响显示。
6. 在电脑上「移除」可立即取消后续投递和仍在排队的消息。也可在接收页选「停止在此设备接收」撤销浏览器订阅。已经提交给推送网关的通知可能仍会到达。

工作站需要开机、联网，并保持服务运行。接收页可以关闭。电脑处于睡眠状态时，CVM 无法替它生成新消息。点击通知打开接收页，回电脑查看原消息。普通浏览器的本机通知功能仍可独立使用。

### 隐私和投递范围

- 每个新设备默认只显示通用消息提示。在设备列表单独打开「允许内容预览」后，可以看到发送者和摘要。勾选工作区「隐藏内容预览」会覆盖所有设备的预览选择。
- 工作区和频道的通知范围、暂停、安静时段和已读状态照常生效。派发前会复查未读、撤回、静音以及设备是否仍在列表中。已提交的系统推送无法撤回。
- 浏览器把订阅地址、设备名和六位确认码用一次性公钥加密后提交。CVM 只暂存配对码、公钥、密文和短期的测试回执。会话过期或服务重启后需要重新配对，已在工作站确认的设备不受影响。配对服务不接收工作区消息。
- 工作站保存 VAPID 私钥和已确认的订阅，直接向浏览器厂商的 HTTPS 推送服务发送加密负载。接收设备的通知不带本机地址、内部消息链接或会话 ID。测试回执仅有随机标识，不含正文。请保护工作站的数据目录和备份。
- 一个工作站同一时间仅保留最近一次配对，已配对和本机浏览器合计最多 32 份订阅。关掉电脑的配对面板会尝试取消当前配对。

### 排查

| 现象 | 处理 |
| --- | --- |
| 电脑没有「其他设备」 | 检查本机配置文件是否存在，重开通知设置。未配置的工作站仍可使用本机通知。 |
| 浏览器提示不支持 | 用系统浏览器打开 HTTPS 接收页，避免内嵌浏览器。iOS 或 iPadOS 从主屏幕图标打开。 |
| 配对已结束 | 重新点「添加设备」。配对码已使用、确认码连续错误五次、服务重启、超时或主动取消都会结束本次会话。 |
| 订阅已失效 | 在接收页先选择「停止在此设备接收」，再重新配对。网关返回 404 或 410 后，旧订阅会从工作站移除。 |
| 网关已接受但没有设备回执 | 等待设备联网。检查浏览器的后台运行、站点和系统通知权限。回执连接失败时也可能收到通知。 |
| 已确认显示但没有横幅 | 查看系统通知中心、专注模式及允许通知的应用列表。 |

## 运维

### 组件和边界

接收页和 API 只使用 `/mws-push/`，Service Worker 仅注册在同一路径。浏览器的通知权限按来源管理，宜使用专用 HTTPS 来源。若与其他应用共用域名或公网 IP，只与可信应用共用。同一来源的路径不构成浏览器安全边界。禁止把工作站的 `127.0.0.1:47821`、数据库或任何管理路由直接转发到公网。

Linux 端只需要 Nginx、有效且能自动续期的 HTTPS 证书和 systemd。示例 socket 的拥有者是 Ubuntu 的 `www-data`。确认和 Nginx worker 的用户匹配。服务由 systemd 按需启动，只接受 Unix socket，使用动态用户，禁用对外网络连接。公网服务没有数据库，重启会丢弃未完成的配对和测试回执。普通推送不依赖配对服务转发。

### 首次部署到新主机

现有部署请勿覆盖密钥。工作站读取数据目录下的 `web-push.json`，该文件应为当前用户所有、权限 0600 的常规文件。下面的命令从仓库根目录运行，需要先替换 HTTPS 来源。将 owner 配置留在本机，服务器只需令牌的 SHA-256 摘要。不要把令牌写入网页、二维码、提交记录或 URL。

```sh
umask 077
mkdir -p data work/push-deploy
MWS_PUSH_ORIGIN=https://push.example.org python3 - <<'PY'
import hashlib, json, os, pathlib, secrets
origin = os.environ['MWS_PUSH_ORIGIN']
token = secrets.token_urlsafe(32)
with pathlib.Path('data/web-push.json').open('x') as f:
    json.dump({'origin': origin, 'token': token}, f)
with pathlib.Path('work/push-deploy/service.env').open('x') as f:
    f.write('MWS_PUSH_ORIGIN=' + origin + '\n')
    f.write('MWS_PUSH_OWNER_SHA256=' + hashlib.sha256(token.encode()).hexdigest() + '\n')
PY
CGO_ENABLED=0 GOOS=linux GOARCH=amd64 go build -trimpath -ldflags '-s -w' -o work/push-deploy/mws-push ./cmd/mws-push
```

- `origin` 只接受公网 HTTPS 来源，使用标准端口，无末尾斜杠、查询参数和路径。可选的 `fcmProxy` 仅支持明确配置的本机回环 HTTP CONNECT 代理，仅用于 `fcm.googleapis.com`。正常可直连时省略。配对服务始终通过 HTTPS 直连。
- VAPID 联系地址默认取接收页地址。可用工作站环境变量 `MWS_WEBPUSH_CONTACT` 指定运维邮箱或有效的 HTTPS 联系地址。
- 将 Linux 可执行文件、`service.env` 和本仓库的 `deploy/mws-push/` 中四份配置通过已验证的 SSH 连接传到主机。请勿传输工作站的数据目录。

| 文件 | 服务器路径和权限 |
| --- | --- |
| mws-push | `/usr/local/lib/mws-push/mws-push`，0755 |
| service.env | `/etc/mws-push/service.env`，0600，仅 root |
| mws-push.socket 和 mws-push.service | `/etc/systemd/system/`，0644 |
| mws-push-limits.conf | `/etc/nginx/conf.d/`，0644；在 http 块中先于站点加载 |
| mws-push.conf | `/etc/nginx/snippets/`，0644 |

备份目标站点配置。在指定的 HTTPS server 块内加入一行 `include /etc/nginx/snippets/mws-push.conf;`，保留原有证书和其他路径。执行以下命令检查后启用。

```sh
sudo systemctl daemon-reload
sudo systemctl enable --now mws-push.socket
sudo nginx -t && sudo systemctl reload nginx
curl --fail --retry 3 -I https://push.example.org/mws-push/sw.js
sudo systemctl is-active mws-push.socket mws-push.service
```

检查脚本返回 HTTP 200、正确的 JavaScript 类型和 `Service-Worker-Allowed: /mws-push/`。从未授权的浏览器无法创建配对。初次启用工作站代码后，仍按统一入口 `npm start` 启动。重复启动只会复用运行中的实例。

### 更新和撤回

更新接收页时需要重新构建 Linux 二进制，它内嵌了前端文件。先备份可执行文件，原子替换后只重启 `mws-push.service`。Nginx 配置未修改时不必重载。配对页或回执故障可恢复该可执行文件再重启。撤下入口时只移除新增的 include 与限流定义，检查并重载 Nginx，停止 `mws-push.socket` 和 `mws-push.service`。如需停止普通通知，先在工作站上移除订阅。移除配对服务本身不会清空已保存在工作站的订阅。

[Web Push 订阅](https://developer.mozilla.org/en-US/docs/Web/API/PushManager/subscribe) 与 [推送服务状态码](https://web.dev/articles/push-notifications-web-push-protocol) 说明了权限、用户手势及过期订阅的处理。
