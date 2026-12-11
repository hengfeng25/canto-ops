<p align="center">
  <img src="./assets/canto-banner.png" alt="Canto — 面向自托管 AI Agent 与 Linux 小主机的零暴露 SSH 桌面控制工作站" width="100%" />
</p>

<p align="center">
  <img src="https://img.shields.io/badge/license-MIT-e2a458?style=flat-square" alt="MIT License" />
  <img src="https://img.shields.io/badge/desktop-Electron%20%2B%20React%2019-6b88b8?style=flat-square" alt="Electron + React 19" />
  <img src="https://img.shields.io/badge/host%20daemon-Python%203.10%2B%20零强制依赖-34a88b?style=flat-square" alt="Python 3.10+ stdlib" />
  <img src="https://img.shields.io/badge/security-仅%20127.0.0.1%20经%20SSH%20加密隧道-1e293b?style=flat-square" alt="Loopback Only" />
</p>

<p align="center">
  <a href="./README.md">English</a> · <strong>简体中文</strong>
</p>

# Canto (`canto-ops`)

**Canto** 是一款完全开源、**零公网端口暴露**的 SSH 桌面控制工作站，专为**自托管 AI Agent 节点**（含 [Resident Agent OS](https://github.com/dongdongji-dev/Resident) 及各类自研 Linux Agent 服务）以及**家庭小主机、Docker 节点与极简云 VPS** 设计。

无需向公网暴露任何 Web 管理端口，也无需在黑框 SSH 终端、YAML 编辑器、日志窗口和 noVNC 浏览器标签之间来回切换——Canto 通过高韧性加密 SSH 隧道，把**宿主机运维层**与**AI Agent 工作区运维层**统一进同一个克制优雅的原生桌面工作台。

---

## 界面实拍（午夜墨蓝暗色 · 画廊象牙浅色 · `Ctrl+K` 全局指令栏）

<table>
  <tr>
    <td><img src="./assets/preview-dark.png" alt="Canto 午夜墨蓝主题总览" /></td>
    <td><img src="./assets/preview-light.png" alt="Canto 画廊象牙浅色主题" /></td>
  </tr>
</table>

<p align="center">
  <img src="./assets/preview-command.png" alt="Canto Ctrl+K 全局快速指令栏" width="76%" />
</p>

> 完整视觉令牌、间距栅格与动效规范见项目视觉宪法 [`DESIGN.md`](./DESIGN.md)。

---

## 与传统 SSH 终端和 Web 面板有何不同？

| 对比维度 | 传统 SSH 终端客户端 | 传统自托管 Web 面板 (1Panel / Cockpit) | **Canto (`canto-ops`)** |
| :--- | :--- | :--- | :--- |
| 公网端口暴露 | 无 | 通常需开管理端口或配置反代 | **零公网端口**，宿主机守护进程仅监听 `127.0.0.1` |
| 宿主机运维（服务/容器/日志/备份） | 手敲命令行 | 完整 Web 面板 | **声明式白名单 + `prepare → commit` 二阶段审批 + SHA-256 校验备份** |
| AI Agent 工作区（文档/护栏/Git记忆/模型/媒体/IM桥接） | 无 | 无 | **原生一级模块**，宿主机未开启时自动隐藏不占位 |
| 校园网 / Tailscale DERP / 本机代理共存 | 弱网易断 | 高延迟卡顿 | **SSH 存活与 API 超时解耦、`-b` 自动绑定 Tailscale 源 IP、隐藏 WebView 自动销毁省流** |
| 多主机与本地端口隔离 | 手动管理转发端口 | 独立 URL | **动态分配高位回环端口（`49152–65535`）**，与其他本地工具零冲突 |

---

## 核心特性

- **开箱直达新增主机向导**：首次打开直接进入 **5 步图形化「新增远端主机」向导**（每项附带查找说明、实时 SSH 探测、支持 `~/.ssh/config` 别名与 `ProxyJump` 跳板机、自动生成宿主机安装命令），也支持一键导入 [`examples/`](./examples/) 模板 JSON。
- **能力驱动的动态界面**：宿主机通过 `/etc/canto-ops/config.yaml` 声明能力，客户端仅显示当前主机真正开启的模块，不绑死任何单一框架或个人流程。
- **内置 4 种主机场景预设**：
  - `resident-os` — AI Agent 全能工作站：服务审批、工作区文档与自定义护栏、Git 记忆树与 Diff、LLM 预设与参数调优、可选媒体资源库与 IM 桥接、自定义内嵌面板。
  - `docker-systemd` — 家庭小主机 / 容器节点：systemd 与容器生命周期管理、配置文档、多源 SSE 实时日志、快照备份、SSH 转发 Web 面板。
  - `minimal-vps` — 极简云服务器：CPU/内存/磁盘监控、白名单 systemd 服务状态、受限日志与备份。
  - `panel-only` — **宿主机零安装**：无需部署任何守护进程，纯粹利用高稳 SSH 隧道在沙盒窗口中打开远端 `127.0.0.1` WebUI / noVNC / Grafana。
- **最小权限安全模型**：
  - 宿主机 `ops-daemon.py` 以独立非特权账号 `canto-ops` 运行（`NoNewPrivileges=yes`、`ProtectSystem=strict`），支持 Python 3.10+ 标准库零第三方依赖运行。
  - 自定义护栏（关键词拦截、正则拦截、长度上限、二次确认）和 IANA 时区提醒（含实时倒计时）全部由用户自定，零内置私货。
  - 强化版沙盒内嵌面板：自动绕过系统代理（`mode: 'direct'`）、启动竞态去重、打开 `Ctrl+K` 弹窗自动暂挂画面并保留隧道，内嵌网页与桌面 IPC 完全隔离。
- **富媒体消息桥接与趣味指令台 (`v1.2.0`)**：
  - 扩展能力协商 `/v1/extensions`：支持直达任意目标 ID、文本与表情包/媒体素材库（兼容只读 `list` 清单 + 容器 `mountPrefix` 映射）、引用回复/@提及/主动发言、消息回执、幂等防重发、实时护栏预检、常用短语与多气泡自然连发。
  - **宿主机趣味指令台 (`shortcuts`)**：在 `/etc/canto-ops/config.yaml` 中声明白名单参数化快捷指令（纯 JSON stdin 传参 + 固定 argv，支持审批确认与冷却），搭配内置**灵感与趣味工具盒**（今日签筒 / 破冰话题 / 纠结转盘 / 骰子硬币）、实时资源趋势曲线与可选轻盈音效。

---

## 快速开始

### 方式一：直接下载 Windows 成品包
前往 [GitHub Releases](../../releases) 下载 **`canto-ops-portable-*.exe`**（对照 `SHA256SUMS.txt` 核验完整性），双击即用，无需安装器和管理员权限。

### 方式二：源码构建与打包

```bash
git clone https://github.com/hengfeng25/canto-ops.git
cd canto-ops
npm install
npm run typecheck
npm test
npm run build

# 打包 Windows 便携版与绿色版（自动将 7 帧多尺寸图标写入 .exe 本体并校验）
npm run pack:all
npm run verify:icons
```

### 可选：在 Linux 宿主机部署回环守护进程

如果只使用 **仅面板模式 (`panel-only`)** 可完全跳过此步；需要完整运维能力时按场景选择对应预设：

```bash
git clone https://github.com/hengfeng25/canto-ops.git
cd canto-ops
sudo bash host/install.sh --preset resident-os --port 18090
# 可选预设：resident-os | docker-systemd | minimal-vps
```

本机验证健康接口：

```bash
curl -s http://127.0.0.1:18090/v1/health
```

---

## 超详细中英双语配置教程

每一份文档都包含字段查法、可直接复制的命令、合成示例、预期输出以及完整卸载回滚步骤：

| 教程章节 | 内容涵盖 | 文档链接 |
| :--- | :--- | :--- |
| **01 · 快速上手与 5 步添加主机** | 首次启动直达新增主机向导、4 大场景预设选择与多主机切换 | [01-quickstart.md](./docs/zh-CN/01-quickstart.md) |
| **02 · 客户端全部字段逐项填写教程** | IP/端口/Ed25519 密钥生成/`~/.ssh/config` 跳板机/Tailscale `-b`/自定义面板/护栏/时区提醒逐项图解 | [02-profile-fields-reference.md](./docs/zh-CN/02-profile-fields-reference.md) |
| **03 · 宿主机守护进程与 `config.yaml` 详解** | 3 大预设差异、`config.yaml` 逐项注释、权限与完整卸载回滚 | [03-host-daemon-and-presets.md](./docs/zh-CN/03-host-daemon-and-presets.md) |
| **04 · 安全架构与高频报错排错大全** | 权限边界、最小权限 sudoers 模板、Tailscale DERP 弱网排查与报错速查表 | [04-security-and-troubleshooting.md](./docs/zh-CN/04-security-and-troubleshooting.md) |

> 正式 JSON Schema 与 OpenAPI 3.1 契约见 [`contract/`](./contract/)，4 份脱敏可导入配置模板见 [`examples/`](./examples/)。

## 开源协议

基于 [MIT License](./LICENSE) 开源，欢迎提交 Issue 和 PR（详见 [CONTRIBUTING.md](./CONTRIBUTING.md)）。
