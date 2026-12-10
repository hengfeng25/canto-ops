# 04 · 安全模型、权限隔离与常见报错排错大全

---

## 一、为什么 Canto 的架构对开源自托管更安全？

1. **绝不暴露公网管理端口**：宿主机 `canto-ops` 守护进程强制只绑定 `127.0.0.1`，所有 API 请求、日志流、备份下载与内嵌 Web 面板均经由你的原生 OpenSSH 加密隧道转发。
2. **动态高位回环端口（`49152–65535`）**：客户端每次建立隧道自动向系统申请高位空闲端口，仅在主进程内存中维护映射，既避免与其他本地软件端口冲突，也降低被固定端口探测的风险。
3. **非特权进程 + 声明式白名单**：`canto-ops.service` 开启 `NoNewPrivileges=yes`、`ProtectSystem=strict` 与 `PrivateTmp=yes`，守护进程本身**无法通过 `sudo` 提权**，只允许操作 `/etc/canto-ops/config.yaml` 中显式列出的资源 ID。
4. **手动维护 `sudoers` 模板（可选）**：如果你希望授权运维账号手动重启特定服务，可参考 [`host/canto-ops-sudoers.example`](../../host/canto-ops-sudoers.example)，按“每条规则精确到单个命令与单元名”的原则配置，并用 `sudo visudo -cf /etc/sudoers.d/canto-ops-maint` 校验语法。
5. **内嵌面板完全沙盒化**：每个自定义面板运行在独立的 Chromium 隔离 Partition 中，关闭 `nodeIntegration`、不注入 `window.canto` 桌面桥接，并严格限制导航与 WebSocket 源站。

---

## 二、Tailscale / DERP 弱网环境调优原理

校园网、双层 NAT 或跨国线路下，Tailscale 经常回退到 DERP 中继（延迟 200–700ms）：
- **路由黑洞问题**：如果你的 Windows 电脑同时运行全局代理或 TUN 网卡，可能导致 `100.64.0.0/10` 流量被错误劫持。在路由设置中勾选 **「自动绑定本机 Tailscale 源地址 (`-b`)」** 即可自动绕过。
- **不断联策略**：Canto 把 **SSH 隧道存活** 与 **Ops API 单次超时** 彻底解耦——即使某次 `/v1/status` 在高抖动下超时，绝不会粗暴杀掉正在运行的 SSH 隧道。
- **带宽保护**：媒体缩略图最大并发限制为 2；自定义 Web 面板（尤其是 noVNC）在切换到其他标签或最小化到托盘后会自动销毁隐藏视图释放带宽。

---

## 三、常见报错对照排错表

| 报错现象 | 常见原因 | 排查与解决步骤 |
| :--- | :--- | :--- |
| `Permission denied (publickey)` | 私钥路径填错、私钥未对应宿主机 `~/.ssh/authorized_keys`，或远端权限过宽 | 1. 确认本机路径存在；2. 在宿主机执行 `chmod 700 ~/.ssh && chmod 600 ~/.ssh/authorized_keys`；3. 先在终端跑 `ssh -i <key> user@host` 验证 |
| `Host key verification failed` | 首次连新主机未写入 `known_hosts`，或宿主机重装系统导致指纹变化 | 核对宿主机真实指纹 `ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub`，确认非中间人攻击后更新 `~/.ssh/known_hosts` |
| `Connection timed out` (Tailscale) | 本机代理/VPN 劫持了 Tailscale 网段，或宿主机 Tailscale 掉线 | 1. 勾选路线设置中的 `autoBindTailscale`；2. 终端跑 `tailscale ping <host>` 检查是否可达 |
| SSH 通了但 `Ops API 401 Unauthorized` | 客户端令牌与宿主机 `/etc/canto-ops/token` 不一致，或握手用户无权读取令牌文件 | 在宿主机确认你的 SSH 用户已加入 `canto-ops` 组：`sudo usermod -aG canto-ops <你的SSH用户>`，然后重连 SSH 生效 |
| SSH 通了但 `ECONNREFUSED 127.0.0.1:18090` | 宿主机 `canto-ops.service` 未运行，或端口与客户端填写不一致 | 在宿主机执行 `sudo systemctl status canto-ops` 与 `ss -tlnp \| grep 18090` 核对端口 |
| 侧边栏看不到「模型 / 记忆 / 媒体 / 消息」 | 这是正常的能力驱动行为：宿主机 `config.yaml` 中该模块 `enabled: false` 或客户端模块开关未勾 | 1. 编辑宿主机 `/etc/canto-ops/config.yaml` 设为 `enabled: true` 并重启 `canto-ops`；2. 在 Canto 的「配置与设置」勾选对应模块 |
| 保存文档提示 `revision_conflict` | 宿主机上的文件在你打开编辑后被外部进程修改过 | 重新点击左侧该文档刷新最新版本，合并修改后再保存 |
| 重启服务提示 `cooldown_active` | 该服务在 `config.yaml` 中设置了 `cooldownSeconds` 保护期 | 等待倒计时结束再操作，避免高频重启触发上游风控 |
| 导出配置给朋友时担心泄露密钥 | 需要分享脱敏模板 | 点击「配置与设置 → 导出脱敏 JSON」，软件会自动清除 `keyPath`、`passphraseNote` 与令牌引用 |
