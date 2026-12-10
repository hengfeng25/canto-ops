#!/usr/bin/env bash
# Run from the release checkout on the Linux host as root.
set -euo pipefail

preset=
port=18090
account=canto-ops
ssh_account=
assume_yes=false
usage() {
    cat <<'EOF'
Usage: sudo bash ./host/install.sh [--preset minimal-vps|docker-systemd|resident-os]
                                  [--port 18090] [--user canto-ops] [--ssh-user opsuser] [--yes]
--ssh-user allows an existing SSH account to read the bootstrap credential.
Without --yes the installer asks for missing preset and SSH account values,
then confirms before writing system files.
EOF
}

while (($#)); do
    case "$1" in
        --preset|--port|--user|--ssh-user)
            if (($# < 2)); then usage >&2; exit 2; fi
            case "$1" in
                --preset) preset=$2 ;;
                --port) port=$2 ;;
                --user) account=$2 ;;
                --ssh-user) ssh_account=$2 ;;
            esac
            shift 2 ;;
        --yes) assume_yes=true; shift ;;
        -h|--help) usage; exit 0 ;;
        *) usage >&2; exit 2 ;;
    esac
done

if ((EUID != 0)); then printf 'Run this installer as root.\n' >&2; exit 1; fi
if [[ $assume_yes == false && -t 0 ]]; then
    if [[ -z $preset ]]; then
        read -r -p 'Preset [minimal-vps]: ' preset
    fi
    if [[ -z $ssh_account ]]; then
        read -r -p 'Existing SSH account for bootstrap access [skip]: ' ssh_account
    fi
fi
if [[ -z $preset ]]; then preset=minimal-vps; fi
case "$preset" in
    minimal-vps|docker-systemd|resident-os) ;;
    *) printf 'Unknown Canto preset.\n' >&2; exit 2 ;;
esac
if [[ ! $port =~ ^[0-9]{1,5}$ ]] || ((10#$port < 1 || 10#$port > 65535)); then
    printf 'Choose a port from 1 through 65535.\n' >&2; exit 2
fi
port=$((10#$port))
if [[ ! $account =~ ^[a-z_][a-z0-9_-]{0,30}$ || $account == root ]]; then
    printf 'Choose a valid non-root daemon account name.\n' >&2; exit 2
fi
if [[ -n $ssh_account ]] && { [[ ! $ssh_account =~ ^[a-z_][a-z0-9_-]{0,30}$ ]] || ! id -u "$ssh_account" >/dev/null 2>&1; }; then
    printf 'The SSH account must already exist.\n' >&2; exit 2
fi
if [[ $assume_yes == false ]]; then
    if [[ ! -t 0 ]]; then printf 'Use --yes for noninteractive installation.\n' >&2; exit 2; fi
    printf 'Install Canto with preset %s on 127.0.0.1:%s as %s.\n' "$preset" "$port" "$account"
    read -r -p 'Continue? [y/N] ' answer
    [[ $answer == [yY] || $answer == [yY][eE][sS] ]] || exit 0
fi

for executable in systemctl useradd usermod groupadd getent install; do
    if ! command -v "$executable" >/dev/null; then printf 'Required executable missing: %s\n' "$executable" >&2; exit 1; fi
done
if ! /usr/bin/python3 -c 'import sys; assert sys.version_info >= (3, 10)'; then
    printf 'Install Python 3.10 or newer at /usr/bin/python3.\n' >&2; exit 1
fi
if [[ ! -d /run/systemd/system ]]; then printf 'The installer requires a running systemd host.\n' >&2; exit 1; fi

source_dir=$(cd -- "$(dirname -- "$0")" && pwd -P)
if command -v visudo >/dev/null; then visudo -cf "$source_dir/canto-ops-sudoers.example"; fi
config_dir=/etc/canto-ops
state_dir=/var/lib/canto-ops
libexec_dir=/usr/local/libexec/canto-ops
unit_dir=/etc/systemd/system
if [[ -e $config_dir/service-user ]]; then
    read -r installed_account < "$config_dir/service-user"
    if [[ $account != "$installed_account" ]]; then
        printf 'This installation already uses daemon account %s.\n' "$installed_account" >&2; exit 1
    fi
fi
if ! getent group "$account" >/dev/null; then groupadd --system "$account"; fi
if ! id -u "$account" >/dev/null 2>&1; then
    nologin=$(command -v nologin || printf '/usr/sbin/nologin')
    useradd --system --gid "$account" --home-dir "$state_dir" --shell "$nologin" "$account"
fi
if [[ $(id -u "$account") == 0 || $(id -gn "$account") != "$account" ]]; then
    printf 'The daemon account must have a dedicated primary group and a nonzero UID.\n' >&2; exit 1
fi

install -d -m 0750 -o root -g "$account" "$config_dir"
install -d -m 0750 -o "$account" -g "$account" "$state_dir"
for directory in backups documents memory media; do
    install -d -m 0750 -o "$account" -g "$account" "$state_dir/$directory"
done
install -d -m 0755 "$libexec_dir/presets"
install -m 0755 "$source_dir/ops-daemon.py" "$libexec_dir/ops-daemon.py"
install -m 0755 "$source_dir/canto-ops-session" /usr/local/libexec/canto-ops-session
for config in minimal-vps docker-systemd resident-os; do
    install -m 0644 "$source_dir/presets/$config.yaml" "$libexec_dir/presets/$config.yaml"
done
if [[ ! -e $config_dir/config.yaml ]]; then
    install -m 0640 -o root -g "$account" "$libexec_dir/presets/$preset.yaml" "$config_dir/config.yaml"
else
    printf 'Using the existing config in %s/config.yaml.\n' "$config_dir"
fi
/usr/bin/python3 "$libexec_dir/ops-daemon.py" --check-config
if [[ ! -e $state_dir/documents/guidelines.md && $preset == resident-os ]]; then
    printf '# Example guidelines\n\nRecord routine handoff notes here.\n' |
        install -m 0640 -o "$account" -g "$account" /dev/stdin "$state_dir/documents/guidelines.md"
fi
if [[ ! -e $config_dir/token ]]; then
    /usr/bin/python3 -c 'import secrets; print(secrets.token_hex(32))' |
        install -m 0640 -o root -g "$account" /dev/stdin "$config_dir/token"
fi
chown "root:$account" "$config_dir/token"
chmod 0640 "$config_dir/token"
if [[ ! -e $config_dir/host-id ]]; then
    /usr/bin/python3 -c 'from uuid import uuid4; print(uuid4())' |
        install -m 0640 -o root -g "$account" /dev/stdin "$config_dir/host-id"
fi
printf 'CANTO_OPS_PORT=%s\n' "$port" |
    install -m 0640 -o root -g "$account" /dev/stdin "$config_dir/runtime.env"
printf '%s\n' "$account" | install -m 0640 -o root -g "$account" /dev/stdin "$config_dir/service-user"
if [[ -n $ssh_account && $ssh_account != "$account" ]]; then usermod -a -G "$account" "$ssh_account"; fi

install -m 0644 "$source_dir/canto-ops.service" "$unit_dir/canto-ops.service"
if [[ $account != canto-ops ]]; then
    install -d -m 0755 "$unit_dir/canto-ops.service.d"
    printf '[Service]\nUser=%s\nGroup=%s\n' "$account" "$account" |
        install -m 0644 /dev/stdin "$unit_dir/canto-ops.service.d/10-account.conf"
fi
systemctl daemon-reload
systemctl enable canto-ops.service
systemctl restart canto-ops.service

/usr/bin/python3 - "$port" <<'PY'
import http.client
import json
import sys
import time
from pathlib import Path

directory = Path("/etc/canto-ops")
token = (directory / "token").read_text(encoding="ascii").strip()
host_id = (directory / "host-id").read_text(encoding="ascii").strip()
for _attempt in range(20):
    connection = http.client.HTTPConnection("127.0.0.1", int(sys.argv[1]), timeout=2)
    try:
        connection.request("GET", "/v1/health", headers={"Authorization": "Bearer " + token})
        response = connection.getresponse()
        health = json.loads(response.read(65536))
        if response.status == 200 and health.get("apiVersion") == "v1" and health.get("hostId") == host_id:
            break
    except (OSError, ValueError, http.client.HTTPException):
        pass
    finally:
        connection.close()
    time.sleep(0.5)
else:
    sys.exit("Canto health check failed. Inspect: systemctl status canto-ops.service")
PY

printf 'Canto is healthy on 127.0.0.1:%s.\n' "$port"
printf 'In Canto, use Session bootstrap and the same remote port. The default helper is /usr/local/libexec/canto-ops-session.\n'
if [[ -n $ssh_account ]]; then
    printf 'Start a new SSH login for %s so bootstrap access takes effect.\n' "$ssh_account"
else
    printf 'To grant an SSH login bootstrap access, rerun with --ssh-user followed by its existing account name.\n'
fi
