<p align="center">
  <img src="./assets/canto-banner.png" alt="Canto — Zero-Exposure SSH Desktop Control Center for Self-Hosted AI Agents & Linux Hosts" width="100%" />
</p>

<p align="center">
  <img src="https://img.shields.io/badge/license-MIT-e2a458?style=flat-square" alt="MIT License" />
  <img src="https://img.shields.io/badge/desktop-Electron%20%2B%20React%2019-6b88b8?style=flat-square" alt="Electron + React 19" />
  <img src="https://img.shields.io/badge/host%20daemon-Python%203.10%2B%20stdlib-34a88b?style=flat-square" alt="Python 3.10+ stdlib" />
  <img src="https://img.shields.io/badge/exposure-127.0.0.1%20only%20over%20SSH-1e293b?style=flat-square" alt="Loopback Only" />
</p>

<p align="center">
  <strong>English</strong> · <a href="./README.zh-CN.md">简体中文</a>
</p>

# Canto (`canto-ops`)

**Canto** is an open-source, zero-port-exposure SSH desktop workstation built for **self-hosted AI Agent nodes** (including [Resident Agent OS](https://github.com/dongdongji-dev/Resident) and custom Linux agent stacks) as well as **home mini-PCs, Docker hosts, and minimal cloud VPSes**.

Instead of opening public web admin ports or juggling separate SSH terminals, log viewers, YAML editors, and VNC tabs, Canto brings **system operations** and **AI agent workspace operations** together in one calm, capability-driven native desktop app over encrypted SSH tunnels.

---

## Interface Preview (Midnight Ink Dark · Editorial Ivory Light · `Ctrl+K` Command Palette)

<table>
  <tr>
    <td><img src="./assets/preview-dark.png" alt="Canto Dark Theme Overview" /></td>
    <td><img src="./assets/preview-light.png" alt="Canto Light Theme Overview" /></td>
  </tr>
</table>

<p align="center">
  <img src="./assets/preview-command.png" alt="Canto Ctrl+K Command Palette" width="76%" />
</p>

> Full visual tokens and anti-slop rules are documented in [`DESIGN.md`](./DESIGN.md).

---

## How Canto Is Different

| Dimension | Traditional SSH Terminals | Self-Hosted Web Panels (1Panel / Cockpit) | **Canto (`canto-ops`)** |
| :--- | :--- | :--- | :--- |
| Public Port Exposure | None | Usually requires open port / reverse proxy | **Zero public ports** — loopback `127.0.0.1` over SSH only |
| Host Ops (systemd / Docker / Logs / Backups) | Manual CLI commands | Full web UI | **Allowlisted two-phase `prepare → commit` approvals + SHA-256 backups** |
| AI Agent Workspace (Docs / Guardrails / Git Memory / LLM Config / Media / IM Bridge) | None | None | **First-class native modules**, dynamically hidden if unused |
| Weak Networks & Tailscale DERP + Local VPN | Drops easily | Slow / brittle over relay | **Decoupled SSH vs API health, `-b` source IP auto-bind, auto-unloading embedded WebViews** |
| Multi-Host & Local Port Conflicts | Manual port management | Per-host URLs | **Dynamic ephemeral loopback ports (`49152–65535`)**, zero local collisions |

---

## Key Capabilities

- **Direct Multi-Host Onboarding**: Launch directly into the **5-step Add Remote Host Wizard** with field-by-field guidance, live SSH route verification, `~/.ssh/config` & `ProxyJump` support, and one-click Linux daemon install snippets (or import any sanitized template from [`examples/`](./examples/)).
- **Capability-Driven Dynamic UI**: Your Linux host advertises `/v1/capabilities` from `/etc/canto-ops/config.yaml`. Unused modules stay completely out of the sidebar — no clutter, no hardcoded workflows.
- **4 Built-In Host Presets**:
  - `resident-os` — Full AI Agent workstation: services, workspace documents + custom guardrails, Git memory tree & diffs, LLM provider switching & structured config, optional media library & IM bridge, custom embedded panels.
  - `docker-systemd` — Home server / mini-PC stack: systemd & Docker lifecycle approvals, workspace config docs, live SSE logs, backups, custom SSH-forwarded Web UIs.
  - `minimal-vps` — Lightweight server ops: CPU/RAM/Disk telemetry, allowlisted systemd status, bounded logs, verified backups.
  - `panel-only` — **Zero host installation required**: use resilient SSH forwarding solely to embed or open localhost-bound Web UIs (`Grafana`, `Portainer`, `noVNC`, `Agent Console`).
- **Least-Privilege Security Architecture**:
  - Host daemon runs under a dedicated unprivileged `canto-ops` user (`NoNewPrivileges=yes`, `ProtectSystem=strict`, `127.0.0.1` bind only) with Python 3.10+ stdlib fallback (zero mandatory pip dependencies).
  - User-defined client guardrails (`forbidden-substring`, `regex-block`, `max-length`, `require-approval`) and optional IANA timezone reminders with live countdowns — zero hardcoded opinions.
  - Hardened per-panel `WebContentsView` sandboxes with direct loopback proxy bypass (`mode: 'direct'`), startup deduplication, `Ctrl+K` overlay suspension, and zero desktop IPC exposure.
- **Rich Messaging Bridge & Action Deck (`v1.2.0`)**:
  - Upgraded `/v1/extensions` negotiation with rich direct/group messaging (custom target IDs, media/sticker picker from native or read-only `list` manifests, reply/mention/proactive options, delivery receipts, idempotency keys, live guardrail preflight, and multi-bubble natural cadence).
  - **Host Action Deck (`shortcuts`)**: declare allowlisted parameterized commands in `/etc/canto-ops/config.yaml` (strict JSON stdin + fixed argv, optional approval nonces, cooldowns, bounded output) paired with a built-in **Spark & Play Toolbox** (fortune, topic sparks, decision spinner, dice), live telemetry sparklines, and opt-in Web Audio tactile feedback.

---

## Quick Start

### Option A: Download Prebuilt Windows Release
Grab the latest **`canto-ops-portable-*.exe`** from the [GitHub Releases](../../releases) page, verify its SHA-256 checksum against `SHA256SUMS.txt`, and run it directly — no installer or admin privileges required.

### Option B: Build from Source

```bash
git clone https://github.com/hengfeng25/canto-ops.git
cd canto-ops
npm install
npm run typecheck
npm test
npm run build

# Package Windows portable & unpacked executables with native multi-size PE icons
npm run pack:all
npm run verify:icons
```

### Optional: Install the Loopback Daemon on Your Linux Host

Skip this completely if you only need **Panel-Only Mode**. Otherwise pick your preset:

```bash
git clone https://github.com/hengfeng25/canto-ops.git
cd canto-ops
sudo bash host/install.sh --preset resident-os --port 18090
# Available presets: resident-os | docker-systemd | minimal-vps
```

Verify locally on the host:

```bash
curl -s http://127.0.0.1:18090/v1/health
```

---

## Documentation & Step-by-Step Field Guides

Every configuration field includes exact lookup commands, synthetic examples, expected results, and rollback steps:

| Guide | English | 简体中文 |
| :--- | :--- | :--- |
| Quick Start & 5-Step Add Host Guide | [01-quickstart.md](./docs/en/01-quickstart.md) | [01-quickstart.md](./docs/zh-CN/01-quickstart.md) |
| **Complete Profile Field Reference (SSH, Tailscale, Panels, Guardrails)** | [02-profile-fields-reference.md](./docs/en/02-profile-fields-reference.md) | [02-profile-fields-reference.md](./docs/zh-CN/02-profile-fields-reference.md) |
| **Linux Host Daemon & `config.yaml` Presets Guide** | [03-host-daemon-and-presets.md](./docs/en/03-host-daemon-and-presets.md) | [03-host-daemon-and-presets.md](./docs/zh-CN/03-host-daemon-and-presets.md) |
| Security Boundaries, Least-Privilege Sudoers & Troubleshooting | [04-security-and-troubleshooting.md](./docs/en/04-security-and-troubleshooting.md) | [04-security-and-troubleshooting.md](./docs/zh-CN/04-security-and-troubleshooting.md) |

Formal JSON Schemas & OpenAPI 3.1 contract live in [`contract/`](./contract/), and 4 ready-to-import sanitized templates live in [`examples/`](./examples/).

---

## Architecture

```text
+--------------------------------------+     Encrypted OpenSSH Tunnel (Ephemeral 127.0.0.1:49152-65535)
|   Canto Desktop (Electron + React)   | -----------------------------------------------------------------+
|   • Multi-Profile Host Manager       |                                                                  |
|   • 5-Step Add Host Wizard           |                                                                  v
|   • Capability-Driven Modular UI     |                                     +------------------------------------+
|   • Sandboxed WebContentsView Panels |                                     |   Linux Host (127.0.0.1 ONLY)      |
+--------------------------------------+                                     |   • canto-ops daemon (unpriv)      |
                                                                             |   • /etc/canto-ops/config.yaml     |
                                                                             |   • Allowlisted systemd / docker   |
                                                                             |   • Agent Workspace & Local WebUIs |
                                                                             +------------------------------------+
```

## License

MIT License — see [LICENSE](./LICENSE). Contributions are warmly welcome via [CONTRIBUTING.md](./CONTRIBUTING.md).
