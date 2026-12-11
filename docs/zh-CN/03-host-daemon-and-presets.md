# 03 · Linux 宿主机守护进程安装与 `config.yaml` 详解

Canto 的宿主机守护进程 `host/ops-daemon.py` 是一个**轻量、零公网暴露、声明式驱动**的 Python 回环服务。它支持 Python 3.10+ 标准库零依赖运行（若环境装有 `aiohttp` / `PyYAML` / `Pillow` 会自动启用异步并发与 WebP 缩略图加速）。

---

## 一、一键安装与三大预设对比

将仓库的 `host/` 目录上传（或 `git clone`）到你的 Linux 宿主机后，按需选择以下任一预设运行安装脚本：

```bash
# 场景 A：极简云 VPS（只读监控 + 受限日志 + 备份）
sudo bash host/install.sh --preset minimal-vps --port 18090

# 场景 B：Docker + Systemd 自托管节点
sudo bash host/install.sh --preset docker-systemd --port 18090

# 场景 C：Resident Agent OS / AI 智能体全功能工作站
sudo bash host/install.sh --preset resident-os --port 18090
```

### 安装脚本做了什么？
1. 创建专用低权限系统账号 `canto-ops`（无登录 Shell、无 sudo 提权能力）；
2. 将守护进程安装到 `/usr/local/libexec/canto-ops-daemon.py`，握手辅助脚本安装到 `/usr/local/libexec/canto-ops-session`；
3. 生成 64 位随机 Bearer 令牌保存到 `/etc/canto-ops/token`（权限 `0640`，仅 `root` 与授权组可读）；
4. 拷贝你选择的预设模板到 `/etc/canto-ops/config.yaml`（若已存在旧配置会自动备份，不盲目覆盖）；
5. 安装并启动硬化后的 systemd 服务 `canto-ops.service`（开启 `NoNewPrivileges=yes`、`ProtectSystem=strict`）；
6. 自动本机请求 `http://127.0.0.1:<port>/v1/health` 验证启动成功。

### 验证安装成功的预期输出

```bash
systemctl status canto-ops --no-pager
curl -s http://127.0.0.1:18090/v1/health
# 预期返回 JSON：
# {"apiVersion":"v1","daemonVersion":"1.0.0","hostId":"...","status":"ok"}
```

---

## 二、`/etc/canto-ops/config.yaml` 逐项填写详解

正式 Schema 见 [`contract/host-config.schema.json`](../../contract/host-config.schema.json)。修改完 `/etc/canto-ops/config.yaml` 后执行 `sudo systemctl restart canto-ops` 即刻生效。

### 1. 受管服务白名单 (`services[]`)

只有在白名单里显式列出的服务，才会出现在客户端界面中，并且**每个动作（启动 / 停止 / 重启）单独授权**：

```yaml
services:
  - id: web-api                 # 唯一 ID（仅限字母数字连字符）
    name: "Core API Service"    # 界面展示名称
    provider: systemd           # systemd | docker | command
    unit: example-api.service   # provider=systemd 时填真实 unit 名称
    allowStart: true
    allowStop: false            # 不想误停核心服务可直接设为 false
    allowRestart: true
    cooldownSeconds: 60         # 可选：两次重启间的冷却保护秒数

  - id: worker-container
    name: "Background Worker"
    provider: docker
    container: example-worker   # provider=docker 时填容器名（推荐配合 rootless Docker）
    allowStart: true
    allowStop: true
    allowRestart: true
```

> **去哪里查自己机器的真实服务名？**
> - Systemd 单元名：`systemctl list-units --type=service --state=running`
> - Docker 容器名：`docker ps --format "{{.Names}}"`

### 2. 工作区文档白名单 (`documents[]`)

允许客户端在线阅读或编辑的配置文件（支持 `markdown` / `yaml` / `json` / `text`），绝不会让客户端越权遍历宿主机任意文件：

```yaml
documents:
  - id: persona
    title: "Agent Persona"
    path: "/srv/agent/workspace/persona.md"
    format: markdown
    writable: true              # 设为 false 则仅允许在界面只读查看
```

### 3. 记忆目录与 Git 历史 (`memory`)

```yaml
memory:
  enabled: true
  rootDir: "/srv/agent/workspace/memory"   # 文件树根目录（强制防 ../ 路径穿越）
  gitRepoDir: "/srv/agent/workspace"       # 可选：Git 仓库根目录，用于展示提交日志与 Diff
```

### 4. 模型预设与参数文件 (`model`)

```yaml
model:
  enabled: true
  configPath: "/srv/agent/config/agent.yaml"
  providerPresets:
    - id: openai-gpt
      name: "OpenAI Compatible"
      provider: "openai"
      model: "gpt-4.1-mini"
      baseUrl: "https://api.openai.com/v1"
    - id: local-ollama
      name: "Local Ollama"
      provider: "ollama"
      model: "qwen2.5:14b"
      baseUrl: "http://127.0.0.1:11434/v1"
```

### 5. 可选媒体资源库 (`media`)、消息桥接 (`messaging`)、备份 (`backups`) 与日志 (`logs[]`)

```yaml
media:
  enabled: false                           # 不需要图片/素材管理直接设 false，客户端自动隐藏
  dir: "/srv/agent/workspace/media"
  # manifestFormat: list                   # 可选：canto（默认可读写）或 list（只读数组清单，如表情包库）
  # mountPrefix: "/app/media"              # 可选：若清单内路径为容器挂载前缀，指定前缀以便宿主机安全映射

messaging:
  enabled: false                           # 默认关闭；支持 none | onebot-ws | webhook | command
  adapter: none
  # tokenFile: "/etc/canto-ops/onebot.tok" # onebot-ws 可选 Bearer 令牌文件
  # allowCustomTarget: true                # 允许输入任意目标 ID 直达发送
  # supportsMedia: true                    # 启用表情包/图片素材发送
  # supportsReply: true                    # 启用引用消息 ID
  # supportsMention: true                  # 启用 @ 提及
  # supportsProactive: true                # 启用群聊主动发言开关

shortcuts:                                 # 可选：宿主机趣味指令台 / 参数化快捷指令白名单
  - id: host-check
    name: "Host Quick Check"
    description: "Run an allowlisted read-only status script"
    category: "Diagnostics"
    icon: "heart"
    command: ["/usr/bin/python3", "/usr/local/libexec/example-check.py"]
    requiresApproval: false
    cooldownSeconds: 5
    params:
      - id: target
        label: "Target label"
        type: string
        required: false

backups:
  enabled: true
  dir: "/var/lib/canto-ops/backups"        # 归档目录，下载时自动计算 SHA-256
  createCommand: "/usr/local/bin/create-host-backup.sh"

logs:
  - id: ops-daemon
    label: "Canto Daemon"
    provider: systemd
    target: "canto-ops.service"
  - id: app-file
    label: "Application Log"
    provider: file
    target: "/var/log/example-app/runtime.log"

actions:
  allowHostShutdown: false                 # 默认关闭远程关机；确有需要再改为 true 并指定安全关机脚本
```

---

## 三、完整卸载与回滚步骤

如果不再需要宿主机守护进程，以下命令可干净回滚，不残留系统服务或权限配置：

```bash
sudo systemctl disable --now canto-ops.service
sudo rm -f /etc/systemd/system/canto-ops.service
sudo rm -f /usr/local/libexec/canto-ops-daemon.py /usr/local/libexec/canto-ops-session
sudo rm -rf /etc/canto-ops
sudo systemctl daemon-reload
# 如需连同账号与备份目录一并删除：
# sudo userdel canto-ops && sudo rm -rf /var/lib/canto-ops
```
