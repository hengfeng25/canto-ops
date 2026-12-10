# 01 · Quick Start & 5-Step Add Host Guide

This guide walks you from opening **Canto** for the first time to connecting your first Linux mini-PC, cloud VPS, or self-hosted AI Agent node.

---

## 1. First Launch: Straight to Add Remote Host

Canto ships with an **empty profile list** — zero preconfigured private hosts or demo clutter. On first launch, it opens **directly into the 5-step Add Remote Host Wizard**.

If you already have a sanitized profile JSON (such as the 4 ready templates in [`examples/`](../../examples/)), click **Import JSON** in the top-right corner of the wizard to import and customize it immediately.

---

## 2. The 5-Step Onboarding Flow

1. **Choose Preset & Identity**: pick `resident-os` (AI Agent workstation), `docker-systemd` (home server / containers), `minimal-vps` (lightweight server ops), or `panel-only` (SSH-forwarded Web UIs with no host daemon required). Presets only set initial defaults — every module remains toggleable later.
2. **Configure SSH Route & Test**: enter explicit `host / port / username / keyFile | agent`, or reuse an existing `~/.ssh/config` `Host` alias (full `ProxyJump` support). Click **Test SSH Connection** — expected output: green `SSH OK · path=direct|derp · XXms`.
3. **Install & Test Host Daemon (Optional)**: copy the generated `sudo bash host/install.sh --preset <preset> --port 18090` command, run it on your Linux host, then click **Test Daemon & Capabilities** — expected output: `Verified · daemon 1.0.0 · hostId=...`.
4. **Customize Modules & Web Panels**: toggle sidebar modules and optionally register localhost-bound web panels (Agent Console, noVNC, Grafana, Portainer) to embed in sandboxed views.
5. **Review & Save**: launch directly into your live workstation. All data is isolated under `%APPDATA%\CantoOps` and tunnels bind dynamically to ephemeral loopback ports (`49152–65535`).
