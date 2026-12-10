# 02 · 客户端全部配置字段超详细填写教程

本教程对应正式契约 [`contract/host-profile.schema.json`](../../contract/host-profile.schema.json)，把你在向导和「配置与设置」里见到的**每一个字段**都讲清楚：**它是什么、去哪里查自己的真实值、怎么填最稳妥、填错了会报什么错**。

---

## 一、基础身份字段

| 字段 | 是否必填 | 填什么 | 示例值 |
| :--- | :---: | :--- | :--- |
| `name` | 必填 | 让你一眼区分机器的名称 | `"Home Lab Mini-PC"` / `"Singapore VPS"` |
| `description` | 可选 | 备注用途或所在位置 | `"Ubuntu 24.04 · Docker + Agent"` |
| `preset` | 必填 | 初始预设模板，可选：`minimal-vps`、`docker-systemd`、`resident-os`、`panel-only`、`custom` | `"docker-systemd"` |
| `avatarLabel` | 必填 | 1–2 个字符角标，用于多主机快速识别 | `"HL"` / `"SG"` |
| `accentColor` | 必填 | 十六进制强调色（仅影响本地卡片标识） | `"#E2A458"` |

---

## 二、SSH 传输路线 (`routes[]`) 逐字段详解

一台主机可以配置 **1 条或多条有序路线**（例如：优先走局域网 `lan`，出门时自动故障切换到 `tailscale`）。

### 1. 路线模式 (`mode`) 二选一

- **`explicit`（手动填写，适合绝大多数用户）**：直接在界面里填 IP、端口、用户名和认证方式。
- **`sshConfig`（复用 `~/.ssh/config` 别名，适合已有复杂 SSH 配置的进阶用户）**：
  - 只需填 `sshConfigAlias`（例如 `my-prod-box`），Canto 会直接调用原生 `ssh` 继承你在 `C:\Users\<你的用户名>\.ssh\config` 里写好的 `HostName`、`User`、`Port`、`IdentityFile`、甚至 `ProxyJump` 跳板机！

### 2. `explicit` 模式每一项去哪里查？

| 字段 | 含义 | 去哪里查自己的真实值 | 合法示例 |
| :--- | :--- | :--- | :--- |
| `kind` | 路线类型 | `tailscale`（异地组网）/ `lan`（同局域网或网线直连）/ `direct`（公网 IP 或域名） | `"tailscale"` |
| `host` | 目标主机 IP 或域名 | Tailscale 在宿主机跑 `tailscale ip -4`；局域网跑 `hostname -I`；云服务器看控制台公网 IP | `"100.64.0.10"` / `"192.0.2.10"` / `"ops.example.internal"` |
| `port` | SSH 服务端口 | 默认 `22`；若宿主机改过 `/etc/ssh/sshd_config` 的 `Port` 则填修改后的端口 | `22` 或 `2222` |
| `username` | Linux 登录用户名 | 在宿主机终端输入 `whoami` 即可看到（**不要填 `root` 除非你确认允许 root 密钥登录**） | `"opsuser"` |
| `auth.kind` | 认证方式 | 推荐 `keyFile`（私钥文件）或 `agent`（Windows/macOS/Linux 已托管的 `ssh-agent`） | `"keyFile"` |
| `auth.keyPath` | 本机私钥路径（仅 `keyFile`） | Windows 默认是 `C:\Users\<你的用户名>\.ssh\id_ed25519`（支持写 `~/.ssh/id_ed25519`） | `"~/.ssh/id_ed25519"` |
| `autoBindTailscale` | 自动绑定本机 Tailscale 源 IP（`-b`） | **强烈建议**：如果你电脑上同时开着系统代理 / 透明 TUN VPN，常常会劫持 `100.64.0.0/10` 网段导致连不上；勾选后 Canto 会自动查出本机 Tailscale IP 并传给 `ssh -b` 绕过黑洞 | `true` |
| `bindSourceIp` | 手动指定绑定源 IP（可选） | 多网卡机器需要强制走某张网卡时填写；普通用户留空即可 | `"192.0.2.55"` |
| `expectedHostKeyFingerprint` | 预期主机公钥指纹（可选，强烈推荐） | 防止中间人劫持，在宿主机本地执行 `ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub` 取得 `SHA256:...` 字符串填入 | `"SHA256:47DEQpj8HBSa+/TImW+5JCeuQeRkm5NMpJWZG3hSuFU"` |

### 3. 零基础生成并配置 SSH 免密私钥（Windows PowerShell）

如果你之前一直用密码登 SSH，只需 3 条命令即可升级为更安全、免输密码的 Ed25519 密钥：

```powershell
# 1. 在你的 Windows 电脑生成 Ed25519 密钥（一路回车即可，也可设置口令配合 ssh-agent）
ssh-keygen -t ed25519 -C "canto-ops-desktop"

# 2. 查看公钥内容并复制，粘贴追加到 Linux 宿主机的 ~/.ssh/authorized_keys 文件末尾
Get-Content "$HOME\.ssh\id_ed25519.pub"

# 3. 测试免密登录（首次会提示确认 fingerprint，核对后输入 yes）
ssh -i "$HOME\.ssh\id_ed25519" opsuser@192.0.2.10 "whoami && hostname"
```

> **预期结果**：不弹密码框，直接输出你的 Linux 用户名和主机名。这一步通了，Canto 的 SSH 路线就 100% 能通。

---

## 三、宿主机运维守护进程 (`ops`) 字段详解

| 字段 | 含义 | 推荐填法 |
| :--- | :--- | :--- |
| `ops.enabled` | 是否连接宿主机 `canto-ops` 守护进程 | 常规使用填 `true`；仅用 SSH 转发打开远端 WebUI 时填 `false`（Panel-Only 模式） |
| `ops.remoteHost` | 守护进程在宿主机上绑定的监听地址 | **永远保持默认 `127.0.0.1`**（绝不对外网暴露） |
| `ops.remotePort` | 守护进程在宿主机上的监听端口 | 默认 `18090`；若宿主机已有别的程序占用 `18090`，安装时传 `--port 18190` 并在这里改成 `18190` |
| `ops.tokenSource` | Bearer 鉴权令牌获取方式 | 推荐 `session-bootstrap`：每次建好 SSH 隧道自动通过宿主机脚本握手获取令牌，本机无需明文抄写 Token；若无权跑握手脚本可选 `stored-token` |
| `ops.bootstrapCommand` | 握手脚本路径（仅 `session-bootstrap`） | 安装脚本默认安装在 `/usr/local/libexec/canto-ops-session`，保持默认即可 |
| `ops.storedTokenRef` | 本地安全存储引用名（仅 `stored-token`） | 仅在手动令牌模式下填写，实际令牌使用操作系统 `safeStorage` 加密存放 |
| `ops.expectedHostId` | 预期宿主机 ID（可选防串机校验） | 对应宿主机 `/etc/canto-ops/config.yaml` 或安装输出里的 `hostId`，防止连错机器 |

> **为什么不需要填写本地转发端口？**
> Canto 每次建立隧道都会向操作系统动态申请 `49152–65535` 之间的空闲回环端口（`loopbackEphemeral`），即使你同时开多台主机或本机跑着其他运维软件，也绝不会发生端口冲突。

---

## 四、模块开关 (`modules`) 与自定义 Web 面板 (`panels[]`)

### 1. 模块开关 (`modules`)
九大模块全部独立布尔开关：`services`、`documents`、`memory`、`model`、`media`、`messaging`、`logs`、`backups`、`panels`。
- 只要**客户端关闭**或**宿主机未启用**任意一项，侧边栏就会自动隐藏该入口，保证界面极简。

### 2. 自定义 Web 面板 (`panels[]`)

你可以把宿主机上任意 Web UI 接进 Canto 的隔离内嵌视图（或一键跳外置浏览器）：

| 字段 | 含义 | 示例 |
| :--- | :--- | :--- |
| `name` | 面板标签名 | `"Grafana"` / `"Agent Console"` / `"noVNC Desktop"` |
| `kind` | 访问方式 | `ssh-forward`（经 SSH 隧道转发宿主机本地端口，最安全）或 `https-direct`（直接打开受信任的 HTTPS 地址） |
| `remoteHost` | 远端地址（仅 `ssh-forward`） | `"127.0.0.1"` |
| `remotePort` | 远端服务端口（仅 `ssh-forward`） | `3000`（Grafana）、`6080`（noVNC）、`18082`（Resident Console） |
| `path` | 默认打开路径 | `"/"` 或 `"/vnc.html"` |
| `embeddable` | 是否允许在软件内嵌打开 | `true`（切离页面或最小化时会自动卸载节省流量）；若目标网页禁止内嵌或你想纯外置打开则设 `false` |

---

## 五、自定义护栏 (`guardrails[]`) 与时区提醒 (`reminders[]`)

### 1. 自定义护栏规则（完全开放，零内置私货）
你可以为文档保存和消息发送添加任意数量的客户端实时校验规则：
- `forbidden-substring`：文本包含指定关键词时阻止保存/发送（如防止不小心把 `PRIVATE KEY`、`sk-` 或测试占位符写进生产提示词）；
- `regex-block`：使用正则表达式拦截（例如 `sk-[A-Za-z0-9]{20,}` 拦截泄露的 API Key）；
- `max-length`：限制最大字符数（按 Unicode 码点准确计数）；
- `require-approval`：命中关键词或任意内容时先弹出二次确认。

### 2. 时区定时提醒 (`reminders[]`)
默认列表为空。需要夜间维护提醒、定时备份提醒或定时关机提醒的用户可按需添加：
- `timeHHMM`：24 小时制时间，如 `"22:30"`；
- `timezone`：标准 IANA 时区名，如 `"Asia/Shanghai"`、`"UTC"`、`"America/New_York"`、`"Europe/London"`；
- `daysOfWeek`：星期数组，`0` 表示周日，`1`–`6` 表示周一至周六（每天填 `[0,1,2,3,4,5,6]`）；
- 即使电脑睡眠唤醒，同一自然日也不会重复轰炸通知。

---

## 六、完整脱敏 JSON 示例（可直接导入测试）

仓库 [`examples/`](../../examples/) 目录下已提供 4 份通过 Schema 严格校验的完整示例，你可以直接复制到 Canto 中导入后按需修改：
- [`examples/profile-minimal-vps.json`](../../examples/profile-minimal-vps.json)
- [`examples/profile-docker-systemd.json`](../../examples/profile-docker-systemd.json)
- [`examples/profile-resident-os.json`](../../examples/profile-resident-os.json)
- [`examples/profile-panel-only.json`](../../examples/profile-panel-only.json)
