# 04 · Security Architecture & Troubleshooting

## 1. Security Boundaries

- **Loopback-only API**: `ops-daemon.py` binds exclusively to `127.0.0.1` and requires constant-time Bearer token validation (`hmac.compare_digest`).
- **Hardened systemd unit**: runs under dedicated unprivileged user `canto-ops` with `NoNewPrivileges=yes`, `ProtectSystem=strict`, `ProtectHome=read-only`, and `PrivateTmp=yes`.
- **Two-phase mutation approvals**: service lifecycle changes, snapshot creation, and optional shutdown require single-use expiring `ackNonce` confirmation (`POST /v1/actions/prepare` → `POST /v1/actions/{id}/commit`).
- **Optional manual maintenance sudoers**: see [`host/canto-ops-sudoers.example`](../../host/canto-ops-sudoers.example) for exact single-command grants validated with `visudo -cf`.
- **Sandboxed remote panels**: each embedded panel runs in an isolated Electron session partition with `nodeIntegration: false`, no desktop IPC bridge, and strict origin allowlisting.

---

## 2. Troubleshooting Quick Matrix

| Symptom | Likely Cause | Resolution |
| :--- | :--- | :--- |
| `Permission denied (publickey)` | Missing authorized key or overly permissive `.ssh` mode | Run `chmod 700 ~/.ssh && chmod 600 ~/.ssh/authorized_keys` on the host and test `ssh -i <key> user@host` |
| `Host key verification failed` | First-time unknown host or changed host key | Verify fingerprint via `ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub` and update `~/.ssh/known_hosts` |
| Tailscale timeout on desktop with VPN | Local TUN VPN hijacks `100.64.0.0/10` | Enable `autoBindTailscale` on the route so SSH binds `-b <local-tailscale-ip>` |
| `401 Unauthorized` on Ops API | SSH user cannot read `/etc/canto-ops/token` | Add your SSH user to the `canto-ops` group (`sudo usermod -aG canto-ops <user>`) and reconnect |
| `ECONNREFUSED 127.0.0.1:18090` | Daemon stopped or listening on a different port | Check `sudo systemctl status canto-ops` and `ss -tlnp \| grep 18090` |
| Sidebar hides Model / Memory / Media | Module disabled in `config.yaml` or profile toggles | Enable in `/etc/canto-ops/config.yaml`, restart `canto-ops`, and enable the toggle in Profile Settings |
| `revision_conflict` saving doc | File changed on host since load | Click the document again to refresh the latest revision before saving |
| `cooldown_active` on restart | Host service `cooldownSeconds` protection active | Wait until the reported `cooldownUntil` timestamp expires |
