# 02 · Annotated Host Profile Field Reference

This reference mirrors [`contract/host-profile.schema.json`](../../contract/host-profile.schema.json) and explains every field, how to find your values, and common pitfalls.

---

## 1. Identity Fields

| Field | Required | Meaning | Example |
| :--- | :---: | :--- | :--- |
| `name` | Yes | Friendly host label | `"Home Lab Mini-PC"` |
| `description` | No | Optional subtitle / location note | `"Ubuntu 24.04 · Docker & Agent"` |
| `preset` | Yes | `minimal-vps` \| `docker-systemd` \| `resident-os` \| `panel-only` \| `custom` | `"docker-systemd"` |
| `avatarLabel` | Yes | 1–2 character monogram badge | `"HL"` |
| `accentColor` | Yes | Hex badge accent color | `"#E2A458"` |

---

## 2. SSH Transport Routes (`routes[]`)

Configure one or more ordered routes (for example, `lan` primary with `tailscale` failover).

### Route Modes
- **`explicit`**: enter `host`, `port` (default `22`), `username`, and `auth` (`keyFile` or system `agent`).
- **`sshConfig`**: enter `sshConfigAlias` matching a `Host` block in `~/.ssh/config` — automatically honors `ProxyJump`, custom `IdentityFile`, and agent forwarding.

### Finding Your Values
- **Tailscale IP**: run `tailscale ip -4` on the Linux host (e.g. `100.64.0.10`).
- **LAN IP**: run `hostname -I` on the Linux host.
- **Username**: run `whoami` on the Linux host.
- **Expected Host Key Fingerprint (recommended)**: run `ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub` on the host and paste the `SHA256:...` value.
- **`autoBindTailscale`**: enable if your desktop runs a split-tunnel VPN or proxy TUN adapter that hijacks `100.64.0.0/10` traffic; Canto automatically binds `-b <local-tailscale-ip>`.

### Generating an Ed25519 SSH Key (Windows PowerShell)

```powershell
ssh-keygen -t ed25519 -C "canto-ops-desktop"
Get-Content "$HOME\.ssh\id_ed25519.pub"
# Append that single public key line to ~/.ssh/authorized_keys on the Linux host, then verify:
ssh -i "$HOME\.ssh\id_ed25519" opsuser@192.0.2.10 "whoami && hostname"
```

---

## 3. Host Ops Daemon (`ops`)

| Field | Meaning | Recommended Value |
| :--- | :--- | :--- |
| `ops.enabled` | Connect to the loopback `canto-ops` daemon | `true` (or `false` for Panel-Only mode) |
| `ops.remoteHost` | Bind host on the remote server | `"127.0.0.1"` (always loopback) |
| `ops.remotePort` | Daemon port on the remote server | `18090` (matches `--port` passed to `install.sh`) |
| `ops.tokenSource` | `session-bootstrap` (recommended) or `stored-token` | `"session-bootstrap"` |
| `ops.bootstrapCommand` | Remote bootstrap script path | `"/usr/local/libexec/canto-ops-session"` |

> **Why is there no local port field?**
> Canto allocates ephemeral loopback ports (`49152–65535`) dynamically per active tunnel so multiple profiles and other local tools never collide.

---

## 4. Modules, Custom Panels, Guardrails & Reminders

- **`modules`**: independent toggles for `services`, `documents`, `memory`, `model`, `media`, `messaging`, `logs`, `backups`, and `panels`.
- **`panels[]`**: define any `ssh-forward` (`remoteHost`, `remotePort`, `path`) or `https-direct` web panel; hidden panels unload automatically when you switch tabs or minimize to tray.
- **`guardrails[]`**: user-defined text safety checks (`forbidden-substring`, `regex-block`, `max-length`, `require-approval`). Nothing is hardcoded.
- **`reminders[]`**: optional IANA timezone-aware reminders (`timeHHMM`, `timezone`, `daysOfWeek`, `message`) with per-day duplicate suppression across sleep/resume.

See ready-to-import templates in [`examples/`](../../examples/).
