# 03 · Linux Host Daemon & `config.yaml` Presets Guide

`host/ops-daemon.py` is a lightweight loopback-only Python 3.10+ daemon (`127.0.0.1`). It runs with **zero mandatory third-party packages** (stdlib fallback) and automatically upgrades to async `aiohttp`, `PyYAML`, and `Pillow` WebP thumbnails when installed.

---

## 1. Install with a Preset

```bash
# Minimal VPS (metrics, allowlisted systemd status, bounded logs, backups)
sudo bash host/install.sh --preset minimal-vps --port 18090

# Docker + Systemd home server / mini-PC
sudo bash host/install.sh --preset docker-systemd --port 18090

# Resident Agent OS / AI-agent workstation
sudo bash host/install.sh --preset resident-os --port 18090
```

Verify locally on the host:

```bash
systemctl status canto-ops --no-pager
curl -s http://127.0.0.1:18090/v1/health
```

Expected response: `{"apiVersion":"v1","daemonVersion":"1.0.0","hostId":"...","status":"ok"}`.

---

## 2. Customizing `/etc/canto-ops/config.yaml`

Full schema: [`contract/host-config.schema.json`](../../contract/host-config.schema.json). Restart after editing via `sudo systemctl restart canto-ops`.

- **`services[]`**: explicit allowlist of `systemd`, `docker`, or `command` targets with granular `allowStart`, `allowStop`, `allowRestart`, and optional `cooldownSeconds`.
- **`documents[]`**: explicit allowlist of readable/writable workspace files (`markdown`, `yaml`, `json`, `text`).
- **`memory`**: optional `rootDir` (path-traversal hardened) and `gitRepoDir` for commit history & diffs.
- **`model`**: optional `configPath` and `providerPresets[]` (OpenAI, DeepSeek, Anthropic, Gemini, Ollama, etc.).
- **`media` & `messaging`**: opt-in modules (`enabled: false` by default on `minimal-vps` and `docker-systemd`). `media` supports both native read/write (`manifestFormat: canto`) and read-only array manifests (`manifestFormat: list`, with optional container `mountPrefix`). `messaging` supports `onebot-ws` (with optional `tokenFile`), `webhook`, and `command` adapters with rich capabilities (`allowCustomTarget`, `supportsMedia`, `supportsReply`, `supportsMention`, `supportsProactive`).
- **`shortcuts[]` (Action Deck)**: optional list of allowlisted parameterized commands (fixed argv + JSON stdin, optional approval nonces, cooldowns, and bounded Markdown/JSON/text output).
- **`backups`**: archive directory + optional `createCommand`; downloads stream with SHA-256 verification.
- **`logs[]`**: bounded `systemd` (`journalctl`), `docker`, or `file` log sources.
- **`actions.allowHostShutdown`**: disabled (`false`) by default; only enable with an explicit safe shutdown script.

---

## 3. Clean Uninstall & Rollback

```bash
sudo systemctl disable --now canto-ops.service
sudo rm -f /etc/systemd/system/canto-ops.service
sudo rm -f /usr/local/libexec/canto-ops-daemon.py /usr/local/libexec/canto-ops-session
sudo rm -rf /etc/canto-ops
sudo systemctl daemon-reload
```
