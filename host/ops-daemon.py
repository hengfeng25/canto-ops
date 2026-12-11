#!/usr/bin/env python3
"""Canto v1 loopback daemon. Python 3.10+; optional aiohttp, PyYAML, and Pillow."""
from __future__ import annotations

import argparse
import asyncio
import base64
import contextlib
import hashlib
import hmac
import io
import ipaddress
import json
import os
import queue
import re
import secrets
import shlex
import shutil
import signal
import socket
import struct
import stat
import subprocess
import tarfile
import tempfile
import threading
import time
import uuid
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.error import URLError
from urllib.parse import parse_qs, quote, unquote, urlsplit
from urllib.request import Request, urlopen

DEFAULT_CONFIG = Path("/etc/canto-ops/config.yaml")
DEFAULT_STATE = Path("/var/lib/canto-ops")
DEFAULT_TOKEN = Path("/etc/canto-ops/token")
MAX_DOCUMENT = 4 * 1024 * 1024
MAX_MEDIA = 24 * 1024 * 1024
MAX_REQUEST = 34 * 1024 * 1024
ID = re.compile(r"(?:[a-z0-9]+(?:-[a-z0-9]+)*|[a-fA-F0-9]{8}(?:-[a-fA-F0-9]{4}){3}-[a-fA-F0-9]{12})")
COMMIT = re.compile(r"(?:[0-9a-f]{40}|[0-9a-f]{64})")
SECRET_KEY = re.compile(r"token(?:ref|value)?$|password|passphrase|secret|credential|private.?key|api.?key|authorization|cookie", re.I)
SECRET_TEXT = re.compile(
    r"""(\bBearer[ \t]+)[^\s"',;]+|((?<![\w.-])["']?[\w.-]*"""
    r"""(?:token|password|passphrase|secret|credential|api[_-]?key|authorization|cookie)[\w.-]*["']?\s*[:=]\s*)"""
    r"""("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|[^\s&,;#]+)""",
    re.I,
)
PRESETS = {"minimal-vps", "docker-systemd", "resident-os"}
PERMISSIONS = {"start": "allowStart", "stop": "allowStop", "restart": "allowRestart"}
ERRORS = {
    "invalid_request": 400, "unauthorized": 401, "forbidden": 403, "not_found": 404,
    "capability_unavailable": 503, "revision_conflict": 409, "cooldown_active": 409,
    "idempotency_conflict": 409, "approval_expired": 409, "invalid_approval": 409, "unsupported_media_type": 415,
    "payload_too_large": 413, "internal_error": 500,
}
RICH_FEATURES = {"media": "supportsMedia", "replyTo": "supportsReply",
                 "mentionId": "supportsMention", "proactive": "supportsProactive"}
LIST_IMAGE_TYPES = {".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg",
                    ".webp": "image/webp", ".gif": "image/gif", ".svg": "image/svg+xml"}
THUMBNAIL_MIME = {"image/png", "image/jpeg", "image/webp", "image/gif", "image/svg+xml"}
PUBLIC_AGENT_KEYS = {"verbosity", "maxSteps", "workspaceMode", "tags", "temperature", "maxTokens", "enabled"}


def stamp(unix=None):
    when = datetime.now(timezone.utc) if unix is None else datetime.fromtimestamp(unix, timezone.utc)
    return when.isoformat(timespec="milliseconds").replace("+00:00", "Z")


def new_id():
    return str(uuid.uuid4())


def digest(content):
    return hashlib.sha256(content).hexdigest()


def valid_id(value):
    return isinstance(value, str) and len(value) <= 128 and ID.fullmatch(value) is not None


def nonempty(value):
    return isinstance(value, str) and bool(value)


def redact(text, token=""):
    if token:
        text = text.replace(token, "[redacted]")
    text = re.sub(r"-----BEGIN [^-]*PRIVATE KEY-----.*?-----END [^-]*PRIVATE KEY-----",
                  "[redacted]", text, flags=re.S | re.I)
    text = re.sub(r"(\bhttps?://)[^/?#\s@]+@", r"\1", text, flags=re.I)
    def replace_secret(match):
        if match[1]:
            return match[1] + "[redacted]"
        value = match[3]
        quote = value[0] if len(value) > 1 and value[0] == value[-1] and value[0] in ('"', "'") else ""
        return match[2] + quote + "[redacted]" + quote

    return SECRET_TEXT.sub(replace_secret, text)


def public(value, token=""):
    if isinstance(value, dict):
        return {key: public(item, token) for key, item in value.items() if not SECRET_KEY.search(key)}
    if isinstance(value, list):
        return [public(item, token) for item in value]
    return redact(value, token) if isinstance(value, str) else value


class ApiError(Exception):
    def __init__(self, code, message, **details):
        super().__init__(message)
        self.code = code
        self.status = ERRORS[code]
        self.payload = {"code": code, "message": message}
        if details:
            self.payload["details"] = details


def fail(code, message, **details):
    raise ApiError(code, message, **details)


def unavailable(message="This capability is unavailable."):
    fail("capability_unavailable", message)


def missing(message="The requested item was not found."):
    fail("not_found", message)


def shape(value, required, optional=()):
    if not isinstance(value, dict) or not set(required) <= value.keys() or value.keys() - set(required) - set(optional):
        fail("invalid_request", "The request has unexpected or missing fields.")
    return value


def ensure_strings(data, *keys, empty=False):
    for key in keys:
        if key in data and (not isinstance(data[key], str) or (not empty and not data[key])):
            fail("invalid_request", "A request field has an invalid value.")


def revision(expected, actual):
    if expected != actual:
        fail("revision_conflict", "The item changed. Refresh it and retry.", currentRevision=actual)


def reject_nonfinite(_value):
    raise ValueError("Non-finite JSON number.")


def decode_json(value):
    return json.loads(value, parse_constant=reject_nonfinite)


def encode_json(value):
    return json.dumps(value, ensure_ascii=True, allow_nan=False, separators=(",", ":")).encode()


def json_file(path, default):
    try:
        return decode_json(path.read_bytes())
    except FileNotFoundError:
        return default


def atomic_write(path, data, mode=0o600):
    fd, temporary = tempfile.mkstemp(prefix=".canto-", dir=path.parent)
    try:
        with os.fdopen(fd, "wb") as handle:
            if hasattr(os, "fchmod"):
                os.fchmod(handle.fileno(), mode)
            handle.write(data)
            handle.flush()
            os.fsync(handle.fileno())
        os.replace(temporary, path)
    finally:
        with contextlib.suppress(FileNotFoundError):
            os.unlink(temporary)


def file_content(path, max_bytes=MAX_DOCUMENT):
    with path.open("rb") as handle:
        content = handle.read(max_bytes + 1)
        modified = os.fstat(handle.fileno()).st_mtime
    if len(content) > max_bytes:
        fail("payload_too_large", "The requested file is too large.")
    return content, modified


def contained_file(folder, filename, max_bytes):
    """Open a regular file relative to the configured directory without following links."""
    if Path(filename).name != filename or filename in ("", ".", "..") or "/" in filename or "\\" in filename:
        fail("invalid_request", "Invalid media filename.")
    flags = os.O_RDONLY | getattr(os, "O_BINARY", 0) | getattr(os, "O_NONBLOCK", 0)
    try:
        if hasattr(os, "O_NOFOLLOW") and os.open in os.supports_dir_fd:
            root = os.open(folder, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
            try:
                fd = os.open(filename, flags | os.O_NOFOLLOW, dir_fd=root)
            finally:
                os.close(root)
            expected = None
        else:
            path = folder / filename
            expected = path.lstat()
            if folder.is_symlink() or not stat.S_ISREG(expected.st_mode):
                raise OSError("Unsafe media path.")
            fd = os.open(path, flags)
        with os.fdopen(fd, "rb") as handle:
            info = os.fstat(handle.fileno())
            if not stat.S_ISREG(info.st_mode) or (expected and not os.path.samestat(expected, info)):
                raise OSError("Unsafe media path.")
            content = handle.read(max_bytes + 1)
    except OSError:
        fail("invalid_request", "A media file is missing or outside the library.")
    if len(content) > max_bytes:
        fail("payload_too_large", "The requested media file is too large.")
    return content, info.st_mtime


def yaml_line(line):
    """Strip comments outside single or double quotes."""
    quote_mark = None
    escaped = False
    for index, char in enumerate(line):
        if escaped:
            escaped = False
        elif quote_mark == '"' and char == "\\":
            escaped = True
        elif char == quote_mark:
            quote_mark = None
        elif quote_mark is None:
            if char in "'\"":
                # Apostrophes inside unquoted words are literal characters.
                if index == 0 or line[index - 1] in " :[,":
                    quote_mark = char
            elif char == "#" and (index == 0 or line[index - 1].isspace()):
                return line[:index].rstrip()
    return line.rstrip()


def yaml_scalar(value):
    if value.startswith("'"):
        if not value.endswith("'") or len(value) < 2:
            raise ValueError("Unterminated YAML string.")
        return value[1:-1].replace("''", "'")
    if value.startswith(('"', "{", "[")):
        return decode_json(value)
    plain = {"true": True, "false": False, "null": None, "~": None}
    if value.lower() in plain:
        return plain[value.lower()]
    if re.fullmatch(r"-?(?:0|[1-9]\d*)(?:\.\d+)?", value):
        return decode_json(value)
    if value.startswith(("&", "*", "!", ">", "|", "%")):
        raise ValueError("This YAML syntax requires PyYAML.")
    return value


def minimal_yaml(text):
    """Parse indentation-based mappings and lists, scalar values, and JSON flow values."""
    lines = []
    for line in text.splitlines():
        line = yaml_line(line)
        if not line.strip() or line.strip() in ("---", "..."):
            continue
        indent = len(line) - len(line.lstrip(" "))
        if line[indent:indent + 1] == "\t":
            raise ValueError("Use spaces for YAML indentation.")
        item = line[indent:]
        if item.startswith("- ") and re.match(r"- [A-Za-z_][\w-]*:(?:\s|$)", item):
            lines.extend(((indent, "-"), (indent + 2, item[2:])))
        else:
            lines.append((indent, item))

    def group(index, indent):
        array = lines[index][1] == "-" or lines[index][1].startswith("- ")
        result = [] if array else {}
        while index < len(lines) and lines[index][0] == indent:
            item = lines[index][1]
            index += 1
            if array:
                if item != "-" and not item.startswith("- "):
                    raise ValueError("Invalid YAML list.")
                raw = item[1:].strip()
            else:
                match = re.fullmatch(r"([A-Za-z_][\w-]*):(?:\s+(.*))?", item)
                if not match or match[1] in result:
                    raise ValueError("Invalid YAML mapping or duplicate key.")
                key, raw = match[1], match[2] or ""
            if raw:
                value = yaml_scalar(raw)
            elif index < len(lines) and lines[index][0] > indent:
                value, index = group(index, lines[index][0])
            else:
                value = None
            if array:
                result.append(value)
            else:
                result[key] = value
        return result, index

    if not lines:
        raise ValueError("Empty configuration.")
    result, end = group(0, lines[0][0])
    if end != len(lines):
        raise ValueError("Invalid YAML indentation.")
    return result


def read_config(path):
    text = path.read_text(encoding="utf-8")
    try:
        return decode_json(text)
    except ValueError:
        try:
            import yaml
        except ImportError:
            return minimal_yaml(text)
        return yaml.safe_load(text)


def load_config(path):
    configured = read_config(path)
    if not isinstance(configured, dict) or configured.get("preset") not in PRESETS:
        raise ValueError("Unknown host preset.")
    preset = Path(__file__).resolve().parent / "presets" / (configured["preset"] + ".yaml")
    config = {"shortcuts": [], **read_config(preset), **configured}
    if set(config) != {"preset", "services", "documents", "memory", "model", "media", "messaging",
                       "backups", "logs", "actions", "shortcuts"}:
        raise ValueError("Unexpected host configuration section.")
    for key in ("services", "documents", "logs", "shortcuts"):
        items = config[key]
        if (not isinstance(items, list) or any(not isinstance(item, dict) or not valid_id(item.get("id")) for item in items)
                or len({item["id"] for item in items}) != len(items)):
            raise ValueError("Invalid configured item IDs.")
    for key in ("memory", "model", "media", "messaging", "backups"):
        if not isinstance(config[key], dict) or type(config[key].get("enabled")) is not bool:
            raise ValueError("Invalid capability configuration.")
    for key, fields in {"memory": ("rootDir", "gitRepoDir"), "model": ("configPath",),
                        "media": ("dir", "indexFile", "mountPrefix"), "backups": ("dir",)}.items():
        for field in fields:
            if field in config[key] and not config[key][field].startswith('/'):
                raise ValueError("Configure absolute host paths.")
    messaging = config["messaging"]
    if any(key in messaging and type(messaging[key]) is not bool
           for key in ("allowCustomTarget", *RICH_FEATURES.values())):
        raise ValueError("Invalid messaging extension setting.")
    if "tokenFile" in messaging and (messaging.get("adapter") != "onebot-ws"
            or not isinstance(messaging["tokenFile"], str) or not messaging["tokenFile"].startswith("/")):
        raise ValueError("Configure an absolute OneBot token file path.")
    if config["media"].get("manifestFormat", "canto") not in ("canto", "list"):
        raise ValueError("Invalid media manifest format.")
    for shortcut in config["shortcuts"]:
        validate_shortcut(shortcut)
    for doc in config["documents"]:
        if not doc["path"].startswith('/'):
            raise ValueError("Configure absolute document paths.")
    if not isinstance(config["actions"], dict) or type(config["actions"].get("allowHostShutdown")) is not bool:
        raise ValueError("Invalid host action configuration.")
    return config


def command_args(command):
    args = shlex.split(command) if isinstance(command, str) else command
    if not isinstance(args, list) or not args or not nonempty(args[0]) or any(
            not isinstance(arg, str) or "\0" in arg for arg in args):
        raise ValueError("Invalid configured command.")
    return args


def validate_shortcut(config):
    required = {"id", "name", "command", "requiresApproval"}
    optional = {"description", "category", "icon", "timeoutSeconds", "cooldownSeconds", "params"}
    if (not required <= config.keys() or config.keys() - required - optional or not nonempty(config["name"])
            or type(config["requiresApproval"]) is not bool
            or any(key in config and not nonempty(config[key]) for key in ("description", "category", "icon"))):
        raise ValueError("Invalid shortcut configuration.")
    command_args(config["command"])
    for key, default, minimum, maximum in (("timeoutSeconds", 25, 1, 90), ("cooldownSeconds", 0, 0, None)):
        value = config.get(key, default)
        if type(value) is not int or value < minimum or (maximum is not None and value > maximum):
            raise ValueError("Invalid shortcut timing.")
    params = config.get("params", [])
    if not isinstance(params, list) or len(params) > 32:
        raise ValueError("Invalid shortcut parameters.")
    seen = set()
    for param in params:
        if (not isinstance(param, dict) or param.keys() - {"id", "label", "type", "required"}
                or not valid_id(param.get("id")) or param["id"] in seen or not nonempty(param.get("label"))
                or param.get("type") not in ("string", "boolean") or type(param.get("required", False)) is not bool):
            raise ValueError("Invalid shortcut parameter definition.")
        seen.add(param["id"])


def process_environment():
    return {"PATH": os.defpath, "LANG": "C.UTF-8", "GIT_TERMINAL_PROMPT": "0", "GIT_CONFIG_NOSYSTEM": "1"}


def run_bounded(args, input_data, *, seconds, limit, truncate=False):
    """Run a fixed argv with a deadline for the process and its inherited pipes."""
    deadline = time.monotonic() + seconds
    process = subprocess.Popen(args, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
                               env=process_environment(), start_new_session=os.name == "posix", bufsize=0)
    output = bytearray()
    oversized = threading.Event()

    def kill():
        with contextlib.suppress(ProcessLookupError):
            if os.name == "posix":
                os.killpg(process.pid, signal.SIGKILL)
            else:
                process.kill()

    def feed():
        with process.stdin:
            remaining = memoryview(input_data)
            try:
                while remaining:
                    written = process.stdin.write(remaining)
                    remaining = remaining[written:]
            except OSError:
                pass

    def collect():
        with process.stdout:
            while True:
                capacity = limit - len(output)
                chunk = process.stdout.read(16384 if truncate else min(16384, capacity + 1))
                if not chunk:
                    break
                output.extend(chunk[:capacity])
                if len(chunk) > capacity and not truncate:
                    oversized.set()
                    kill()
                    break

    workers = [threading.Thread(target=target, daemon=True) for target in (feed, collect)]
    try:
        for worker in workers:
            worker.start()
        process.wait(timeout=max(0, deadline - time.monotonic()))
        for worker in workers:
            worker.join(max(0, deadline - time.monotonic()))
            if worker.is_alive():
                raise subprocess.TimeoutExpired(args, seconds)
        if oversized.is_set():
            unavailable("The configured command returned too much data.")
        if process.returncode:
            unavailable("The configured command did not complete successfully.")
        return bytes(output)
    except BaseException:
        kill()
        with contextlib.suppress(subprocess.TimeoutExpired):
            process.wait(timeout=1)
        raise


def run(args, *, seconds=10, input_data=None, extra_env=None):
    env = process_environment()
    if extra_env:
        env.update(extra_env)
    return subprocess.run(args, input=input_data, capture_output=True, timeout=seconds, env=env, check=False)


def command_result(result):
    if result.returncode:
        unavailable("The configured command did not complete successfully.")
    return result.stdout


@dataclass
class Response:
    status: int = 200
    value: object = None


@dataclass
class Archive:
    handle: object
    length: int
    name: str


@dataclass
class Stream:
    sources: list


class Daemon:
    def __init__(self, config, state_dir, token, host_id, port):
        self.config = config
        self.state_dir = state_dir
        self.token = token
        self.host_id = host_id
        self.port = port
        self.lock = threading.RLock()
        self.measure_lock = threading.Lock()
        self.job_file = state_dir / "jobs.json"
        persisted = json_file(self.job_file, {"jobs": {}, "cooldowns": {}})
        self.jobs = persisted["jobs"]
        self.cooldowns = persisted["cooldowns"]
        interrupted = False
        for record in self.jobs.values():
            if record["job"]["status"] in ("queued", "running"):
                self.finish(record, error=ApiError("internal_error", "The daemon restarted during the action."))
                interrupted = True
        if interrupted:
            self.save_jobs()
        self.status_cache = None
        self.status_generation = 0
        self.cpu_sample = self.cpu()
        self.adapters = Messaging(self)
        self.shortcuts = ShortcutDeck(self)
        self.log_slots = threading.BoundedSemaphore(16)

    def authorized(self, header):
        if not isinstance(header, str) or not header.startswith("Bearer "):
            fail("unauthorized", "Bearer authentication is required.")
        presented = header[7:].encode("utf-8")
        if not hmac.compare_digest(self.token.encode("utf-8"), presented):
            fail("unauthorized", "Bearer authentication failed.")
        return digest(presented)

    def require(self, key):
        section = self.config[key]
        if not section["enabled"]:
            unavailable()
        return section

    def configured(self, section, item_id):
        if not valid_id(item_id):
            fail("invalid_request", "Invalid item ID.")
        return next((item for item in self.config[section] if item["id"] == item_id), None)

    def capabilities(self):
        config = self.config
        def availability(enabled, reason="disabled"):
            return {"available": True} if enabled else {"available": False, "reasonCode": reason}
        modules = {"status": availability(True)}
        for name in ("services", "documents", "logs"):
            modules[name] = availability(bool(config[name]), "not_configured")
        for name in ("memory", "model", "media", "messaging", "backups"):
            modules[name] = availability(config[name]["enabled"])
        for key, field, folder in (("memory", "rootDir", True), ("model", "configPath", False),
                                   ("media", "dir", True), ("backups", "dir", True)):
            if config[key]["enabled"]:
                path = Path(config[key][field])
                target = path if folder or path.exists() else path.parent
                modules[key] = availability(target.is_dir() if folder else target.exists(), "temporarily_unavailable")
        modules["agentConfig"] = modules["model"]
        modules["hostShutdown"] = availability(config["actions"]["allowHostShutdown"])
        sources = [{key: entry[key] for key in ("id", "label", "provider")} for entry in config["logs"]]
        return {"modules": modules, "logSources": sources}

    def extensions(self):
        config = self.config["messaging"]
        enabled = config["enabled"] and config["adapter"] != "none"
        adapter = config["adapter"]
        messaging = {key: enabled and config.get(key, False) for key in ("allowCustomTarget", *RICH_FEATURES.values())}
        messaging["supportedMediaKinds"] = (["image"] if adapter == "onebot-ws" else ["image", "audio", "video"]
                                            ) if messaging["supportsMedia"] else []
        messaging["supportsReceipts"] = enabled and adapter in ("command", "onebot-ws", "webhook")
        media = self.config["media"]
        manifest = media.get("manifestFormat", "canto")
        count = len(self.config.get("shortcuts", []))
        return {"apiVersion": "v1", "messaging": messaging,
                "media": {"writable": media["enabled"] and manifest == "canto", "manifestFormat": manifest},
                "shortcuts": {"available": bool(count), "count": count}}

    @staticmethod
    def cpu():
        try:
            counts = list(map(int, Path("/proc/stat").read_text().splitlines()[0].split()[1:9]))
            return sum(counts), counts[3] + counts[4]
        except (OSError, ValueError, IndexError):
            return 0, 0

    def status(self):
        with self.measure_lock:
            with self.lock:
                if self.status_cache and self.status_cache[0] > time.monotonic():
                    return self.status_cache[1]
                generation = self.status_generation
                cooldowns = self.cooldowns.copy()
            total, idle = self.cpu()
            previous_total, previous_idle = self.cpu_sample
            self.cpu_sample = total, idle
            delta = total - previous_total
            cpu_percent = min(100, max(0, 100 * (1 - (idle - previous_idle) / delta))) if delta > 0 else 0
            mem_total = mem_used = uptime = 0
            try:
                entries = dict(line.split(":", 1) for line in Path("/proc/meminfo").read_text().splitlines())
                mem_total = int(entries["MemTotal"].split()[0]) * 1024
                available = int(entries.get("MemAvailable", entries["MemFree"]).split()[0]) * 1024
                mem_used = max(0, mem_total - available)
                uptime = int(float(Path("/proc/uptime").read_text().split()[0]))
            except (OSError, ValueError, KeyError, IndexError):
                pass
            if hasattr(os, "statvfs"):
                disk = os.statvfs(self.state_dir)
                disk_total = disk.f_frsize * disk.f_blocks
                disk_used = disk.f_frsize * (disk.f_blocks - disk.f_bfree)
            else:
                disk_total, disk_used, _free = shutil.disk_usage(self.state_dir)
            with ThreadPoolExecutor(max_workers=8) as workers:
                services = list(workers.map(lambda service: self.service_status(service, cooldowns), self.config["services"]))
            result = {"hostId": self.host_id, "hostname": socket.gethostname(), "sampledAt": stamp(),
                      "uptimeSeconds": uptime, "resources": {"cpuPercent": round(cpu_percent, 2),
                          "memoryUsedBytes": mem_used, "memoryTotalBytes": mem_total,
                          "diskUsedBytes": disk_used, "diskTotalBytes": disk_total},
                      "services": services}
            with self.lock:
                if generation == self.status_generation:
                    self.status_cache = time.monotonic() + 10, result
            return result

    def invalidate_status(self):
        self.status_generation += 1
        self.status_cache = None

    @staticmethod
    def service_status(service, cooldowns):
        provider = service["provider"]
        result = {key: service[key] for key in ("id", "name", "provider", *PERMISSIONS.values())}
        result["state"] = "unknown"
        if cooldowns.get(service["id"], 0) > time.time():
            result["cooldownUntil"] = stamp(cooldowns[service["id"]])
        try:
            if provider == "systemd":
                process = run(["systemctl", "is-active", "--", service["unit"]], seconds=3)
                mapping = {"active": "running", "inactive": "stopped", "failed": "failed",
                           "activating": "restarting", "deactivating": "restarting", "reloading": "restarting"}
            elif provider == "docker":
                process = run(["docker", "inspect", "--format", "{{.State.Status}} {{if .State.Health}}{{.State.Health.Status}}{{end}}",
                               "--", service["container"]], seconds=3)
                mapping = {"running": "running", "exited": "stopped", "created": "stopped",
                           "restarting": "restarting", "dead": "failed", "paused": "degraded"}
            else:
                process = run(command_args(service["statusCommand"]), seconds=3)
                mapping = {state: state for state in ("running", "stopped", "restarting", "degraded", "failed", "unknown")}
            words = process.stdout.decode("utf-8", errors="replace").split()
            if words:
                result["state"] = mapping.get(words[0], "unknown")
                if provider == "docker" and words[:2] == ["running", "unhealthy"]:
                    result["state"] = "degraded"
            elif provider == "command" and not process.returncode:
                result["state"] = "running"
            else:
                result["message"] = "The service provider could not report a state."
        except (OSError, ValueError, subprocess.SubprocessError):
            result["message"] = "The service provider is unavailable."
        return result

    def save_jobs(self):
        atomic_write(self.job_file, encode_json({"jobs": self.jobs, "cooldowns": self.cooldowns}))

    def action(self, data):
        shape(data, ("kind",), ("serviceId",))
        kind = data["kind"]
        if isinstance(kind, str) and kind.startswith("service.") and kind[8:] in PERMISSIONS and valid_id(data.get("serviceId")):
            return {"kind": kind, "serviceId": data["serviceId"]}
        if kind in ("host.shutdown", "backup.create") and "serviceId" not in data:
            return {"kind": kind}
        fail("invalid_request", "Unknown or incomplete action.")

    def authorize_action(self, action):
        kind = action["kind"]
        if kind == "host.shutdown":
            config = self.config["actions"]
            if not config["allowHostShutdown"]:
                fail("forbidden", "Host shutdown is disabled.")
            if not config.get("shutdownCommand"):
                unavailable("No host shutdown command is configured.")
            return "Shut down the host", command_args(config["shutdownCommand"])
        if kind == "backup.create":
            config = self.require("backups")
            if not Path(config["dir"]).is_dir():
                unavailable("The configured backup directory is unavailable.")
            return "Create a host backup", command_args(config["createCommand"]) if config.get("createCommand") else None
        service = self.configured("services", action["serviceId"])
        if not service:
            missing("The requested service was not found.")
        verb = kind.split(".", 1)[1]
        if not service[PERMISSIONS[verb]]:
            fail("forbidden", "This service action is disabled.")
        until = self.cooldowns.get(service["id"], 0)
        if until > time.time():
            fail("cooldown_active", "The service cooldown is active.", cooldownUntil=stamp(until))
        if any(record["job"]["status"] in ("queued", "running") and
               record["job"]["action"].get("serviceId") == service["id"] for record in self.jobs.values()):
            fail("cooldown_active", "A service action is already in progress.")
        provider = service["provider"]
        if provider == "systemd":
            args = ["systemctl", "--no-ask-password", verb, "--", service["unit"]]
        elif provider == "docker":
            args = ["docker", verb, "--", service["container"]]
        else:
            args = command_args(service[verb + "Command"])
        return verb.capitalize() + " " + redact(service["name"], self.token), args

    def prepare(self, action, owner):
        with self.lock:
            summary, _args = self.authorize_action(action)
            now = time.time()
            if len(self.jobs) >= 1024:
                for old_id, old in list(self.jobs.items()):
                    if old["job"]["status"] in ("succeeded", "failed", "expired") or (
                            old["job"]["status"] == "prepared" and old["expires"] <= now):
                        del self.jobs[old_id]
                        if len(self.jobs) < 768:
                            break
            if len(self.jobs) >= 1024:
                unavailable("Too many action approvals are outstanding.")
            job_id = new_id()
            nonce = secrets.token_urlsafe(32)
            expires = now + 60
            job = {"id": job_id, "action": action, "createdAt": stamp(now), "updatedAt": stamp(now), "status": "prepared"}
            self.jobs[job_id] = {"owner": owner, "nonce": digest(nonce.encode()), "expires": expires, "job": job}
            try:
                self.save_jobs()
            except OSError:
                del self.jobs[job_id]
                raise
            return {"jobId": job_id, "action": action, "summary": summary, "ackNonce": nonce, "expiresAt": stamp(expires)}

    def owned_job(self, job_id, owner):
        record = self.jobs.get(job_id)
        if not record or not hmac.compare_digest(record["owner"], owner):
            missing("The job was not found.")
        if record["job"]["status"] == "prepared" and record["expires"] <= time.time():
            self.finish(record, error=ApiError("approval_expired", "The action confirmation expired."), status="expired")
            self.save_jobs()
        return record

    @staticmethod
    def finish(record, backup_id=None, error=None, status=None):
        job = record["job"]
        updated = stamp()
        job.update(status=status or ("failed" if error else "succeeded"), updatedAt=updated, finishedAt=updated)
        if error:
            job["error"] = error.payload
        if backup_id:
            job["backupId"] = backup_id

    def commit(self, job_id, owner, data):
        shape(data, ("ackNonce",))
        ensure_strings(data, "ackNonce")
        with self.lock:
            record = self.owned_job(job_id, owner)
            if not hmac.compare_digest(record["nonce"], digest(data["ackNonce"].encode())):
                fail("invalid_approval", "The action confirmation is invalid.")
            job = record["job"]
            if job["status"] == "expired":
                fail("approval_expired", "The action confirmation expired.")
            if job["status"] != "prepared":
                return job.copy()
            _summary, args = self.authorize_action(job["action"])
            if sum(item["job"]["status"] in ("queued", "running") for item in self.jobs.values()) >= 8:
                unavailable("The daemon action queue is full.")
            original = job.copy()
            service_id = job["action"].get("serviceId")
            old_cooldown = self.cooldowns.get(service_id)
            if service_id:
                service = self.configured("services", service_id)
                self.cooldowns[service_id] = time.time() + service.get("cooldownSeconds", 0)
            job.update(status="queued", updatedAt=stamp())
            try:
                self.save_jobs()
            except OSError:
                record["job"] = original
                if old_cooldown is not None:
                    self.cooldowns[service_id] = old_cooldown
                elif service_id:
                    self.cooldowns.pop(service_id, None)
                raise
            self.invalidate_status()
            worker = threading.Thread(target=self.run_job, args=(record, args), daemon=True)
            try:
                worker.start()
            except RuntimeError:
                self.finish(record, error=ApiError("internal_error", "The action worker could not be started."))
                self.save_jobs()
            return record["job"].copy()

    def run_job(self, record, args):
        backup_id = None
        error = None
        try:
            with self.lock:
                record["job"].update(status="running", updatedAt=stamp())
                self.save_jobs()
            if record["job"]["action"]["kind"] == "backup.create":
                backup_id = self.create_backup(record["job"]["id"], args)
            else:
                command_result(run(args, seconds=90))
        except ApiError as problem:
            error = problem
        except (OSError, ValueError, tarfile.TarError, subprocess.SubprocessError):
            error = ApiError("internal_error", "The host action failed.")
        finally:
            with self.lock:
                self.finish(record, backup_id, error)
                self.invalidate_status()
                with contextlib.suppress(OSError):
                    self.save_jobs()

    def document(self, doc_id):
        config = self.configured("documents", doc_id)
        if not config:
            missing("The document was not found.")
        return config

    @staticmethod
    def read_document(config):
        path = Path(config["path"])
        content, modified = file_content(path)
        return {"id": config["id"], "title": config["title"], "format": config["format"],
                "writable": config["writable"], "revision": digest(content),
                "updatedAt": stamp(modified), "content": content.decode("utf-8")}

    def list_documents(self):
        records = []
        for config in self.config["documents"]:
            try:
                records.append({key: value for key, value in self.read_document(config).items() if key != "content"})
            except FileNotFoundError:
                continue
        return records

    def save_document(self, doc_id, data):
        shape(data, ("revision", "content"))
        ensure_strings(data, "revision")
        ensure_strings(data, "content", empty=True)
        config = self.document(doc_id)
        if not config["writable"]:
            fail("forbidden", "The document is read-only.")
        content = data["content"].encode("utf-8")
        if len(content) > MAX_DOCUMENT:
            fail("payload_too_large", "The document is too large.")
        if config["format"] == "json":
            try:
                decode_json(content)
            except ValueError:
                fail("invalid_request", "The document must contain valid JSON.")
        with self.lock:
            path = Path(config["path"]).resolve(strict=True)
            revision(data["revision"], self.read_document(config)["revision"])
            atomic_write(path, content, path.stat().st_mode & 0o777)
            return self.read_document(config)

    def memory_root(self):
        root = Path(self.require("memory")["rootDir"]).resolve()
        if not root.is_dir():
            unavailable("The memory root is unavailable.")
        return root

    @staticmethod
    def memory_entry(root, path):
        relative = path.relative_to(root).as_posix()
        return {"id": "mem-" + digest(relative.encode("utf-8", "surrogateescape")), "name": path.name,
                "path": relative, "kind": "directory" if path.is_dir() else "file"}

    @staticmethod
    def memory_children(root, parent):
        for child in sorted(parent.iterdir(), key=lambda path: path.name.casefold()):
            if child.name == ".git" or child.is_symlink() or not (child.is_file() or child.is_dir()):
                continue
            if child.resolve().is_relative_to(root):
                yield child

    def memory_path(self, root, entry_id, directory):
        if not isinstance(entry_id, str) or not re.fullmatch(r"mem-[0-9a-f]{64}", entry_id):
            missing("The memory entry was not found.")
        parents = [root]
        while parents:
            for path in self.memory_children(root, parents.pop()):
                is_dir = path.is_dir()
                if is_dir == directory and self.memory_entry(root, path)["id"] == entry_id:
                    return path
                if is_dir:
                    parents.append(path)
        missing("The memory entry was not found.")

    def memory_tree(self, parent_id):
        root = self.memory_root()
        parent = root if parent_id is None else self.memory_path(root, parent_id, True)
        return [self.memory_entry(root, path) for path in self.memory_children(root, parent)]

    def read_memory(self, entry_id):
        root = self.memory_root()
        path = self.memory_path(root, entry_id, False)
        relative = path.relative_to(root)
        if os.open in os.supports_dir_fd:
            with contextlib.ExitStack() as stack:
                flags = os.O_RDONLY | os.O_NOFOLLOW | os.O_DIRECTORY
                fd = os.open(root, flags)
                stack.callback(os.close, fd)
                for part in relative.parts[:-1]:
                    fd = os.open(part, flags, dir_fd=fd)
                    stack.callback(os.close, fd)
                fd = os.open(relative.name, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=fd)
                with os.fdopen(fd, "rb") as handle:
                    if not stat.S_ISREG(os.fstat(handle.fileno()).st_mode):
                        missing("The memory file was not found.")
                    content = handle.read(MAX_DOCUMENT + 1)
                if len(content) > MAX_DOCUMENT:
                    fail("payload_too_large", "The memory file is too large.")
        else:
            if path.is_symlink() or not path.resolve().is_relative_to(root):
                missing("The memory file was not found.")
            content, _mtime = file_content(path)
        return {**{key: value for key, value in self.memory_entry(root, path).items() if key != "kind"},
                "revision": digest(content), "content": content.decode("utf-8")}

    def git_scope(self):
        root = self.memory_root()
        configured = Path(self.config["memory"].get("gitRepoDir", root)).resolve()
        try:
            result = run(["git", "-c", f"safe.directory={configured}", "-C", str(configured), "rev-parse", "--show-toplevel"])
            if not result.returncode:
                repo = Path(os.fsdecode(result.stdout.strip())).resolve()
                if root.is_relative_to(repo):
                    return ["git", "-c", f"safe.directory={repo}", "-C", str(repo), "--literal-pathspecs"], root.relative_to(repo).as_posix()
        except (OSError, subprocess.SubprocessError):
            pass
        unavailable("No Git repository contains the configured memory root.")

    def history(self, limit):
        if limit is None:
            limit = "50"
        if not re.fullmatch(r"[0-9]{1,3}", limit) or not 1 <= int(limit) <= 200:
            fail("invalid_request", "The history limit must be between 1 and 200.")
        git, scope = self.git_scope()
        result = run([*git, "log", "-n", limit, "--format=%H%x00%s%x00%cI", "--", scope])
        if result.returncode and run([*git, "rev-parse", "--verify", "HEAD"]).returncode != 0:
            return []
        lines = command_result(result).decode("utf-8", errors="replace").splitlines()
        commits = []
        for line in lines:
            parts = line.split("\0")
            if len(parts) == 3 and COMMIT.fullmatch(parts[0]):
                commits.append({"hash": parts[0], "summary": redact(parts[1] or "(No subject)", self.token), "committedAt": parts[2]})
        return commits

    def diff(self, sha):
        if not sha or not COMMIT.fullmatch(sha):
            fail("invalid_request", "Supply a full Git commit hash.")
        git, scope = self.git_scope()
        result = run([*git, "rev-list", "--parents", "-n", "1", sha, "--"])
        if result.returncode or not result.stdout:
            missing("The memory commit was not found.")
        parents = result.stdout.decode().split()
        if len(parents) > 1:
            patch = run([*git, "diff", "--no-ext-diff", "--no-textconv", "--no-color", parents[1], sha, "--", scope])
        else:
            patch = run([*git, "show", "--no-ext-diff", "--no-textconv", "--no-color", "--format=", sha, "--", scope])
        content = command_result(patch)
        if len(content) > MAX_DOCUMENT:
            fail("payload_too_large", "The memory patch is too large.")
        return {"commitHash": sha, "patch": redact(content.decode("utf-8", errors="replace"), self.token)}

    def model_data(self):
        config = self.require("model")
        path = Path(config["configPath"])
        data = json_file(path, {})
        if not isinstance(data, dict):
            unavailable("The model configuration is invalid.")
        return config, path, data

    def model_state(self, config, data):
        presets = [public(preset, self.token) for preset in config["providerPresets"]]
        active = data.get("activePresetId")
        if not any(preset["id"] == active for preset in presets):
            active = None
        return {"revision": digest(encode_json(data)), "activePresetId": active, "presets": presets}

    def agent_state(self, data):
        agent = data.get("agent", {})
        if not isinstance(agent, dict):
            unavailable("The agent configuration is invalid.")
        settings = agent.get("settings", {})
        keys = agent.get("editableKeys", list(PUBLIC_AGENT_KEYS))
        if not isinstance(settings, dict) or not isinstance(keys, list) or not all(isinstance(key, str) for key in keys):
            unavailable("The editable agent settings are invalid.")
        name = agent.get("name", "Example Agent")
        return {"revision": digest(encode_json(data)), "name": redact(name, self.token) if nonempty(name) else "Example Agent",
                "settings": public({key: settings[key] for key in keys if key in settings}, self.token)}, keys

    def switch_preset(self, data):
        shape(data, ("revision", "presetId"))
        ensure_strings(data, "revision", "presetId")
        with self.lock:
            config, path, current = self.model_data()
            revision(data["revision"], self.model_state(config, current)["revision"])
            if not any(preset["id"] == data["presetId"] for preset in config["providerPresets"]):
                missing("The model preset was not found.")
            current["activePresetId"] = data["presetId"]
            atomic_write(path, encode_json(current))
            return self.model_state(config, current)

    def patch_agent(self, data, owner):
        shape(data, ("revision", "changes"), ("restartServiceId",))
        ensure_strings(data, "revision")
        if not isinstance(data["changes"], dict):
            fail("invalid_request", "Agent changes must be an object.")
        changes = data["changes"]
        with self.lock:
            _config, path, current = self.model_data()
            result, keys = self.agent_state(current)
            revision(data["revision"], result["revision"])
            if any(key not in keys for key in changes) or public(changes, self.token) != changes:
                fail("forbidden", "Agent changes must be allowlisted and free of credential material.")
            action = None
            if "restartServiceId" in data:
                action = self.action({"kind": "service.restart", "serviceId": data["restartServiceId"]})
                self.authorize_action(action)
            agent = current.setdefault("agent", {})
            agent.setdefault("settings", {}).update(changes)
            output = {"config": self.agent_state(current)[0]}
            if action:
                output["restartAction"] = self.prepare(action, owner)
            try:
                atomic_write(path, encode_json(current))
            except OSError:
                if action:
                    self.jobs.pop(output["restartAction"]["jobId"], None)
                    self.save_jobs()
                raise
            return output

    def media_paths(self):
        config = self.require("media")
        directory = Path(config["dir"])
        if not directory.is_dir():
            unavailable("The media directory is unavailable.")
        return directory, Path(config.get("indexFile", directory / "index.json"))

    def media_index(self):
        folder, index = self.media_paths()
        if self.list_manifest():
            items = {}
            mount_prefix = self.config["media"].get("mountPrefix")
            for item_id, (entry, filename) in self.list_media_entries(folder, index, mount_prefix).items():
                items[item_id] = self.list_media_item(folder, item_id, entry, filename)[0]
            return folder, index, items
        return folder, index, json_file(index, {})

    def list_manifest(self):
        return self.config["media"].get("manifestFormat", "canto") == "list"

    def require_writable_media(self):
        if self.list_manifest():
            fail("forbidden", "This media library is read-only.")
        self.require("media")

    @staticmethod
    def list_media_entries(folder, index, mount_prefix=None):
        try:
            manifest = decode_json(file_content(index)[0])
        except (OSError, ValueError, RecursionError):
            fail("invalid_request", "The media manifest could not be read.")
        if not isinstance(manifest, list):
            fail("invalid_request", "The media manifest must be an array.")
        items = {}
        normalized_prefix = mount_prefix.rstrip("/") if isinstance(mount_prefix, str) and mount_prefix.startswith("/") else None
        for entry in manifest:
            if not isinstance(entry, dict):
                fail("invalid_request", "Invalid media manifest entry.")
            if entry.get("blocked") is True:
                continue
            raw_id = entry.get("id")
            item_id = str(raw_id) if type(raw_id) is int else raw_id
            if not valid_id(item_id) or item_id in items:
                fail("invalid_request", "Invalid or duplicate media manifest ID.")
            source = entry.get("file")
            if not nonempty(source) or ".." in source or "\0" in source:
                fail("invalid_request", "Invalid media manifest filename.")
            filename = Path(source).name
            allowed_sources = {filename, str(folder / filename)}
            if normalized_prefix:
                allowed_sources.add(f"{normalized_prefix}/{filename}")
            # Accept basenames, canonical host paths, or configured container mountPrefix children.
            if not filename or "/" in filename or "\\" in filename or source not in allowed_sources:
                fail("invalid_request", "A media manifest path is outside the library.")
            items[item_id] = (entry, filename)
        return items

    @staticmethod
    def list_media_item(folder, item_id, entry, filename):
        binary, modified = contained_file(folder, filename, MAX_MEDIA)
        mime = next((mime for signature, mime in ((b"\x89PNG\r\n\x1a\n", "image/png"),
                    (b"\xff\xd8\xff", "image/jpeg"), (b"GIF87a", "image/gif"), (b"GIF89a", "image/gif"))
                     if binary.startswith(signature)), None)
        if mime is None:
            mime = ("image/webp" if binary[:4] == b"RIFF" and binary[8:12] == b"WEBP"
                    else LIST_IMAGE_TYPES.get(Path(filename).suffix.lower(), ""))
        Daemon.media_type("image", mime, binary)
        desc = entry.get("desc")
        alias = entry.get("alias")
        tags = entry.get("tags")
        title = alias if nonempty(alias) else desc if nonempty(desc) else filename
        description = [desc] if nonempty(desc) else []
        if isinstance(tags, list):
            labels = ", ".join(tag for tag in tags if nonempty(tag))
            if labels:
                description.append(labels)
        item = {"id": item_id, "title": title, "kind": "image", "mimeType": mime,
                "sizeBytes": len(binary), "revision": digest(binary), "updatedAt": stamp(modified)}
        if description:
            item["description"] = "\n".join(description)
        return item, binary

    def image_media(self, item_id, expected=None):
        folder, index = self.media_paths()
        if self.list_manifest():
            mount_prefix = self.config["media"].get("mountPrefix")
            found = self.list_media_entries(folder, index, mount_prefix).get(item_id)
            if not found:
                missing("The media item was not found.")
            item, binary = self.list_media_item(folder, item_id, *found)
        else:
            item = json_file(index, {}).get(item_id)
            if not item:
                missing("The media item was not found.")
            if item["kind"] != "image":
                fail("unsupported_media_type", "This operation requires an image.")
            binary, _modified = contained_file(folder, item_id + ".blob", MAX_MEDIA)
            self.media_type("image", item["mimeType"], binary)
        if expected is not None:
            revision(expected, item["revision"])
        return folder, item, binary

    @staticmethod
    def media_type(kind, media_type, binary):
        if kind not in ("image", "audio", "video") or not re.fullmatch(kind + r"/[a-z0-9][a-z0-9.+-]*", media_type):
            fail("unsupported_media_type", "The media kind and MIME type do not match.")
        if not binary:
            fail("invalid_request", "The media payload is empty.")
        signatures = {
            "image/png": binary.startswith(b"\x89PNG\r\n\x1a\n"),
            "image/jpeg": binary.startswith(b"\xff\xd8\xff"),
            "image/webp": binary[:4] == b"RIFF" and binary[8:12] == b"WEBP",
            "image/gif": binary.startswith((b"GIF87a", b"GIF89a")),
            "audio/wav": binary[:4] == b"RIFF" and binary[8:12] == b"WAVE",
            "audio/ogg": binary.startswith(b"OggS"),
            "video/ogg": binary.startswith(b"OggS"),
            "audio/flac": binary.startswith(b"fLaC"),
            "audio/mpeg": binary.startswith(b"ID3") or (len(binary) >= 2 and binary[0] == 255 and binary[1] & 224 == 224),
            "audio/mp4": binary[4:8] == b"ftyp",
            "video/mp4": binary[4:8] == b"ftyp",
            "video/webm": binary.startswith(b"\x1a\x45\xdf\xa3"),
            "audio/webm": binary.startswith(b"\x1a\x45\xdf\xa3"),
        }
        if media_type == "image/svg+xml":
            try:
                import xml.etree.ElementTree as xml
                if b"<!DOCTYPE" in binary.upper():
                    raise ValueError()
                signatures[media_type] = xml.fromstring(binary).tag in ("svg", "{http://www.w3.org/2000/svg}svg")
            except (ValueError, xml.ParseError):
                signatures[media_type] = False
        if not signatures.get(media_type, False):
            fail("unsupported_media_type", "The payload does not match a supported media type.")

    def upload(self, data):
        self.require_writable_media()
        shape(data, ("title", "kind", "mimeType", "contentBase64"), ("description",))
        ensure_strings(data, "title", "kind", "mimeType", "contentBase64")
        ensure_strings(data, "description", empty=True)
        try:
            binary = base64.b64decode(data["contentBase64"], validate=True)
        except (ValueError, TypeError):
            fail("invalid_request", "The media payload must be valid base64.")
        if len(binary) > MAX_MEDIA:
            fail("payload_too_large", "The media payload is too large.")
        self.media_type(data["kind"], data["mimeType"], binary)
        item = {key: data[key] for key in ("title", "kind", "mimeType", "description") if key in data}
        item.update(id=new_id(), revision=new_id(), updatedAt=stamp(), sizeBytes=len(binary))
        with self.lock:
            folder, index, items = self.media_index()
            file = folder / (item["id"] + ".blob")
            atomic_write(file, binary)
            try:
                items[item["id"]] = item
                atomic_write(index, encode_json(items))
            except OSError:
                file.unlink(missing_ok=True)
                raise
        return item

    def update_media(self, entry, data):
        self.require_writable_media()
        shape(data, ("revision",), ("title", "description"))
        ensure_strings(data, "revision", "title")
        ensure_strings(data, "description", empty=True)
        with self.lock:
            folder, index, items = self.media_index()
            item = items.get(entry)
            if not item:
                missing("The media item was not found.")
            revision(data["revision"], item["revision"])
            old_revision = item["revision"]
            for key in ("title", "description"):
                if key in data:
                    if key == "description" and not data[key]:
                        item.pop(key, None)
                    else:
                        item[key] = data[key]
            item.update(revision=new_id(), updatedAt=stamp())
            atomic_write(index, encode_json(items))
            self.remove_thumbnail(folder, entry, old_revision)
            return item

    @staticmethod
    def remove_thumbnail(folder, item_id, item_revision):
        for extension in ("webp", "png"):
            with contextlib.suppress(OSError):
                (folder / ".thumbnails" / f"{item_id}-{item_revision}.{extension}").unlink(missing_ok=True)

    def delete_media(self, entry):
        self.require_writable_media()
        with self.lock:
            folder, index, items = self.media_index()
            item = items.pop(entry, None)
            if item:
                atomic_write(index, encode_json(items))
                self.remove_thumbnail(folder, entry, item["revision"])
            (folder / (entry + ".blob")).unlink(missing_ok=True)

    def thumbnail(self, entry, requested_revision):
        if not nonempty(requested_revision):
            fail("invalid_request", "A media revision is required.")
        with self.lock:
            if self.list_manifest():
                folder, item, raw = self.image_media(entry, requested_revision)
                thumbnail_dir = self.state_dir / "thumbnails"
            else:
                folder, _index, items = self.media_index()
                item = items.get(entry)
                if not item:
                    missing("The media item was not found.")
                revision(requested_revision, item["revision"])
                if item["kind"] != "image":
                    missing("This media item has no thumbnail.")
                thumbnail_dir = folder / ".thumbnails"
                raw = None
            name = entry + "-" + item["revision"]
            for extension in ("webp", "png"):
                cached = thumbnail_dir / (name + "." + extension)
                if cached.is_file():
                    return self.thumbnail_data(item, "image/" + extension, cached.read_bytes())
            if raw is None:
                raw, _modified = file_content(folder / (entry + ".blob"), MAX_MEDIA)
            try:
                from PIL import Image, UnidentifiedImageError
            except ImportError:
                Image = None
            if Image is not None and item["mimeType"] != "image/svg+xml":
                try:
                    with Image.open(io.BytesIO(raw)) as image:
                        image.thumbnail((384, 256))
                        thumbnail = image.convert("RGBA")
                    result = io.BytesIO()
                    extension = "webp"
                    try:
                        thumbnail.save(result, "WEBP", quality=80)
                    except (OSError, KeyError):
                        result = io.BytesIO()
                        extension = "png"
                        thumbnail.save(result, "PNG")
                    binary = result.getvalue()
                    thumbnail_dir.mkdir(exist_ok=True)
                    atomic_write(thumbnail_dir / (name + "." + extension), binary)
                    return self.thumbnail_data(item, "image/" + extension, binary)
                except (OSError, UnidentifiedImageError, Image.DecompressionBombError):
                    pass
            if item["mimeType"] not in THUMBNAIL_MIME:
                missing("This image has no supported thumbnail.")
            return self.thumbnail_data(item, item["mimeType"], raw)

    @staticmethod
    def thumbnail_data(item, mime_type, image):
        return {"itemId": item["id"], "revision": item["revision"],
                "dataUrl": f"data:{mime_type};base64," + base64.b64encode(image).decode("ascii")}

    def backup_dir(self):
        directory = Path(self.require("backups")["dir"])
        if not directory.is_dir():
            unavailable("The backup directory is unavailable.")
        return directory

    def create_backup(self, job_id, args):
        target = self.backup_dir() / ("canto-" + job_id + ".tar.gz")
        fd, temporary = tempfile.mkstemp(prefix=".canto-backup-", dir=target.parent)
        os.close(fd)
        try:
            if args:
                command_result(run(args, seconds=600, extra_env={"CANTO_BACKUP_OUTPUT": temporary}))
                if not os.path.getsize(temporary):
                    fail("internal_error", "The backup command did not produce an archive.")
            else:
                with tarfile.open(temporary, mode="w:gz") as archive:
                    for config in self.config["documents"]:
                        source = Path(config["path"])
                        if source.is_file() and not source.is_symlink():
                            archive.add(source, arcname="documents/" + config["id"], recursive=False)
                    if self.config["memory"]["enabled"]:
                        root = self.memory_root()
                        self.backup_memory(archive, root, root)
                    note = b"Canto v1 backup of configured documents and memory.\n"
                    entry = tarfile.TarInfo("README.txt")
                    entry.size = len(note)
                    entry.mtime = int(time.time())
                    archive.addfile(entry, io.BytesIO(note))
            os.replace(temporary, target)
            return job_id
        finally:
            with contextlib.suppress(FileNotFoundError):
                os.unlink(temporary)

    def backup_memory(self, archive, root, parent):
        for child in self.memory_children(root, parent):
            if child.is_dir():
                self.backup_memory(archive, root, child)
            else:
                archive.add(child, arcname="memory/" + child.relative_to(root).as_posix(), recursive=False)

    @staticmethod
    def backup_id(path):
        match = re.fullmatch(r"canto-([0-9a-f-]{36})\.tar\.gz", path.name)
        return match[1] if match and valid_id(match[1]) else "backup-" + digest(os.fsencode(path.name))

    def backup_paths(self):
        for path in self.backup_dir().iterdir():
            if not path.name.startswith(".") and "\\" not in path.name and not path.is_symlink() and path.is_file():
                yield path

    @staticmethod
    def open_archive(path):
        fd = os.open(path, os.O_RDONLY | getattr(os, "O_NOFOLLOW", 0) | getattr(os, "O_NONBLOCK", 0))
        handle = os.fdopen(fd, "rb")
        metadata = os.fstat(handle.fileno())
        if not stat.S_ISREG(metadata.st_mode):
            handle.close()
            missing("The backup was not found.")
        return handle, metadata

    def backups(self):
        result = []
        for path in self.backup_paths():
            try:
                handle, stat = self.open_archive(path)
            except FileNotFoundError:
                continue
            with handle:
                sha = hashlib.sha256()
                for block in iter(lambda: handle.read(256 * 1024), b""):
                    sha.update(block)
            result.append({"id": self.backup_id(path), "filename": path.name, "sizeBytes": stat.st_size,
                           "createdAt": stamp(stat.st_mtime), "sha256": sha.hexdigest()})
        return sorted(result, key=lambda item: item["createdAt"], reverse=True)

    def archive(self, entry):
        for path in self.backup_paths():
            if self.backup_id(path) == entry:
                handle, stat = self.open_archive(path)
                return Archive(handle, stat.st_size, path.name)
        missing("The backup was not found.")

    def route(self, method, raw_path, authorization, data=None, idempotency_key=None):
        owner = self.authorized(authorization)
        try:
            parsed = urlsplit(raw_path)
            args = parse_qs(parsed.query, keep_blank_values=True, max_num_fields=128)
        except ValueError:
            fail("invalid_request", "Invalid request path or query string.")
        path = parsed.path.removeprefix("/v1/") if parsed.path.startswith("/v1/") else ""

        def parameter(key):
            values = args.get(key, [])
            if len(values) > 1:
                fail("invalid_request", "A query parameter was repeated.")
            return values[0] if values else None

        if method == "GET" and path == "health":
            return Response(value={"apiVersion": "v1", "daemonVersion": "1.2.0", "hostId": self.host_id, "status": "ok"})
        if method == "GET" and path == "capabilities":
            return Response(value=self.capabilities())
        if method == "GET" and path == "extensions":
            return Response(value=self.extensions())
        if method == "GET" and path == "shortcuts":
            return Response(value=self.shortcuts.list())
        shortcut_run = re.fullmatch(r"shortcuts/runs/([^/]+)", path)
        if method == "GET" and shortcut_run:
            return Response(value=self.shortcuts.get_run(unquote(shortcut_run[1]), owner))
        shortcut = re.fullmatch(r"shortcuts/([^/]+)/(prepare|run)", path)
        if method == "POST" and shortcut:
            entry = unquote(shortcut[1])
            if shortcut[2] == "prepare":
                return Response(201, self.shortcuts.prepare(entry, owner, data))
            return Response(202, self.shortcuts.run(entry, owner, data))
        if method == "GET" and path == "status":
            return Response(value=self.status())
        if method == "POST" and (path == "actions/prepare" or path == "backups"):
            action = {"kind": "backup.create"} if path == "backups" else self.action(data)
            return Response(201, self.prepare(action, owner))
        if method == "GET" and path == "documents":
            return Response(value=self.list_documents())
        if method == "GET" and path == "memory/tree":
            return Response(value=self.memory_tree(parameter("parentId")))
        if method == "GET" and path == "memory/history":
            return Response(value=self.history(parameter("limit")))
        if method == "GET" and path == "memory/diff":
            return Response(value=self.diff(parameter("commitHash")))
        if path == "model":
            if method == "GET":
                config, _file, state = self.model_data()
                return Response(value=self.model_state(config, state))
            if method == "PATCH":
                return Response(value=self.switch_preset(data))
        if path == "agent-config":
            if method == "GET":
                return Response(value=self.agent_state(self.model_data()[2])[0])
            if method == "PATCH":
                return Response(value=self.patch_agent(data, owner))
        if path == "media":
            if method in ("POST", "PATCH", "DELETE") and self.list_manifest():
                self.require_writable_media()
            if method == "GET":
                return Response(value=list(self.media_index()[2].values()))
            if method == "POST":
                return Response(201, self.upload(data))
        if method == "GET" and path == "messaging/conversations":
            return Response(value=self.adapters.conversations(rich=parameter("view") == "rich"))
        if method == "POST" and path == "messaging/send":
            return Response(201, self.adapters.send(data, owner, rich=parameter("view") == "rich",
                                                    idempotency_key=idempotency_key))
        if method == "GET" and path == "backups":
            return Response(value=self.backups())
        if method == "GET" and path == "logs":
            sources = args.get("sources", [])
            if not sources or len(sources) != len(set(sources)) or not all(valid_id(source) for source in sources):
                fail("invalid_request", "Select one or more unique log sources.")
            selected = [self.configured("logs", source) for source in sources]
            if not all(selected):
                fail("forbidden", "A log source is not authorized.")
            return Response(value=Stream(selected))

        match = re.fullmatch(r"(actions|jobs|documents|memory/files|media|backups)/([^/]+)(?:/(commit|thumbnail))?", path)
        if match:
            group, entry, suffix = match.groups()
            entry = unquote(entry)
            if not valid_id(entry):
                fail("invalid_request", "Invalid item ID.")
            if group == "actions" and suffix == "commit" and method == "POST":
                return Response(value=self.commit(entry, owner, data))
            if group == "media" and suffix == "thumbnail" and method == "GET":
                return Response(value=self.thumbnail(entry, parameter("revision")))
            if not suffix:
                if group == "jobs" and method == "GET":
                    with self.lock:
                        return Response(value=self.owned_job(entry, owner)["job"].copy())
                if group == "documents" and method == "GET":
                    return Response(value=self.read_document(self.document(entry)))
                if group == "documents" and method == "PUT":
                    return Response(value=self.save_document(entry, data))
                if group == "memory/files" and method == "GET":
                    return Response(value=self.read_memory(entry))
                if group == "media" and method == "PATCH":
                    return Response(value=self.update_media(entry, data))
                if group == "media" and method == "DELETE":
                    self.delete_media(entry)
                    return Response(204)
                if group == "backups" and method == "GET":
                    return Response(value=self.archive(entry))
        missing("This endpoint was not found.")


class ShortcutDeck:
    def __init__(self, daemon):
        self.daemon = daemon
        self.config = {item["id"]: item for item in daemon.config.get("shortcuts", [])}
        self.lock = threading.Lock()
        self.approvals = {}
        self.runs = {}
        self.active = set()
        self.cooldowns = {}

    def list(self):
        now = time.monotonic()
        with self.lock:
            result = []
            for entry, config in self.config.items():
                item = {key: config[key] for key in
                        ("id", "name", "description", "category", "icon", "requiresApproval", "params") if key in config}
                item["cooldownSeconds"] = config.get("cooldownSeconds", 0)
                remaining = self.cooldowns.get(entry, 0) - now
                if remaining > 0:
                    item["cooldownUntil"] = stamp(time.time() + remaining)
                result.append(item)
            return result

    def inputs(self, entry, data, run=False):
        if not valid_id(entry):
            fail("invalid_request", "Invalid shortcut ID.")
        config = self.config.get(entry)
        if not config:
            missing("The shortcut was not found.")
        data = shape({} if data is None else data, (), ("params", "runId", "ackNonce") if run else ("params",))
        params = data.get("params", {})
        definitions = {param["id"]: param for param in config.get("params", [])}
        if (not isinstance(params, dict) or params.keys() - definitions.keys()
                or any(param.get("required") and key not in params for key, param in definitions.items())):
            fail("invalid_request", "Unknown or missing shortcut parameters.")
        for key, value in params.items():
            expected = definitions[key]["type"]
            if ((expected == "boolean" and type(value) is not bool)
                    or (expected == "string" and (not isinstance(value, str) or len(value) > 4096))):
                fail("invalid_request", "A shortcut parameter has an invalid value.")
        return config, params, data

    def prepare(self, entry, owner, data):
        _config, params, _data = self.inputs(entry, data)
        with self.lock:
            now = time.monotonic()
            # Keep expired nonces briefly so late confirmations can report expiry.
            self.approvals = {key: approval for key, approval in self.approvals.items() if approval["deadline"] > now - 60}
            if len(self.approvals) >= 512:
                unavailable("Too many pending shortcut approvals.")
            run_id = new_id()
            prepared = {"shortcutId": entry, "runId": run_id, "ackNonce": secrets.token_urlsafe(32),
                        "expiresAt": stamp(time.time() + 60)}
            self.approvals[owner, run_id] = {"public": prepared, "params": params, "deadline": now + 60}
            return prepared.copy()

    def run(self, entry, owner, data):
        config, params, data = self.inputs(entry, data, run=True)
        run_id = data.get("runId")
        nonce = data.get("ackNonce")
        if ("runId" in data and not valid_id(run_id)) or ("ackNonce" in data and not nonempty(nonce)):
            fail("invalid_request", "Invalid shortcut run ID or confirmation.")
        with self.lock:
            if run_id is None and nonce is not None:
                run_id = next((key[1] for key, record in self.runs.items()
                               if key[0] == owner and record["nonce"] == nonce), None)
                if run_id is None:
                    run_id = next((key[1] for key, approval in self.approvals.items()
                                   if key[0] == owner and approval["public"]["ackNonce"] == nonce), None)
            run_id = run_id or new_id()
            key = (owner, run_id)
            existing = self.runs.get(key)
            approval = self.approvals.get(key)
            if existing:
                if existing["run"]["shortcutId"] != entry or existing["params"] != params:
                    fail("idempotency_conflict", "The shortcut run ID was used for different inputs.")
                if existing["nonce"] != nonce:
                    fail("invalid_approval", "The shortcut confirmation is invalid.")
                return existing["run"].copy()
            now = time.monotonic()
            if config["requiresApproval"] or nonce is not None or approval:
                if (not approval or approval["public"]["ackNonce"] != nonce
                        or approval["public"]["shortcutId"] != entry or approval["params"] != params):
                    fail("invalid_approval", "The shortcut confirmation is invalid.")
                if now >= approval["deadline"]:
                    fail("approval_expired", "The shortcut confirmation expired.")
            remaining = self.cooldowns.get(entry, 0) - now
            if remaining > 0:
                fail("cooldown_active", "The shortcut cooldown is active.", cooldownUntil=stamp(time.time() + remaining))
            if entry in self.active:
                fail("cooldown_active", "This shortcut is already running.")
            if len(self.active) >= 8:
                unavailable("Too many shortcuts are running.")
            if len(self.runs) >= 512:
                oldest = next(key for key, record in self.runs.items() if "finishedAt" in record["run"])
                del self.runs[oldest]
            at = stamp()
            run = {"id": run_id, "shortcutId": entry, "status": "queued", "createdAt": at, "updatedAt": at}
            record = {"run": run, "params": params, "nonce": nonce}
            self.runs[key] = record
            self.active.add(entry)
            self.cooldowns[entry] = now + config.get("cooldownSeconds", 0)
            try:
                threading.Thread(target=self.execute, args=(config, record), daemon=True).start()
            except RuntimeError:
                self.active.remove(entry)
                self.cooldowns.pop(entry, None)
                del self.runs[key]
                raise
            return run.copy()

    def execute(self, config, record):
        run = record["run"]
        with self.lock:
            run.update(status="running", updatedAt=stamp())
        try:
            raw = run_bounded(command_args(config["command"]), encode_json(record["params"]),
                              seconds=config.get("timeoutSeconds", 25), limit=128 * 1024, truncate=True)
            text = raw.decode("utf-8", errors="replace")
            try:
                output = decode_json(text)
            except (ValueError, RecursionError):
                output = None
            if (not isinstance(output, dict) or output.get("format") not in ("text", "markdown", "json")
                    or not isinstance(output.get("value"), str)):
                output = {"format": "text", "value": text}
            result = {"status": "succeeded", "output": {"format": output["format"],
                                                       "value": redact(output["value"], self.daemon.token)}}
        except Exception as error:
            message = "The shortcut timed out." if isinstance(error, subprocess.TimeoutExpired) else "The shortcut command failed."
            result = {"status": "failed", "error": {"code": "internal_error", "message": message}}
        with self.lock:
            finished = stamp()
            run.update(result, finishedAt=finished, updatedAt=finished)
            self.active.remove(config["id"])

    def get_run(self, run_id, owner):
        if not valid_id(run_id):
            fail("invalid_request", "Invalid shortcut run ID.")
        with self.lock:
            record = self.runs.get((owner, run_id))
            if not record:
                missing("The shortcut run was not found.")
            return record["run"].copy()


class OneBot:
    """Small WebSocket client for OneBot v11 JSON request/response actions."""
    def __init__(self, endpoint, token=None):
        self.token = token
        self.url = urlsplit(endpoint)
        if self.url.scheme not in ("ws", "wss") or not self.url.hostname or self.url.username or self.url.fragment:
            raise ValueError("Invalid OneBot endpoint.")
        self.secure = self.url.scheme == "wss"
        self.socket = None
        self.reader = None

    def __enter__(self):
        port = self.url.port or (443 if self.secure else 80)
        self.socket = socket.create_connection((self.url.hostname, port), timeout=8)
        try:
            if self.secure:
                import ssl
                self.socket = ssl.create_default_context().wrap_socket(self.socket, server_hostname=self.url.hostname)
            self.reader = self.socket.makefile("rb")
            key = base64.b64encode(secrets.token_bytes(16)).decode("ascii")
            path = self.url.path or "/"
            if self.url.query:
                path += "?" + self.url.query
            request = f"GET {path} HTTP/1.1\r\nHost: {self.url.netloc}\r\nUpgrade: websocket\r\n"
            request += f"Connection: Upgrade\r\nSec-WebSocket-Key: {key}\r\nSec-WebSocket-Version: 13\r\n"
            if self.token:
                request += f"Authorization: Bearer {self.token}\r\n"
            self.socket.sendall((request + "\r\n").encode("ascii"))
            status = self.reader.readline(2048).split()
            headers = {}
            for _ in range(40):
                line = self.reader.readline(4096)
                if line == b"\r\n":
                    break
                field, value = line.split(b":", 1)
                headers[field.lower()] = value.strip()
            else:
                raise ValueError("Invalid WebSocket response.")
            accepted = base64.b64encode(hashlib.sha1((key + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11").encode()).digest())
            if len(status) < 2 or status[1] != b"101" or headers.get(b"sec-websocket-accept") != accepted:
                raise ValueError("OneBot did not accept the WebSocket connection.")
            return self
        except BaseException:
            self.__exit__()
            raise

    def __exit__(self, *_error):
        if self.reader:
            self.reader.close()
        if self.socket:
            self.socket.close()

    def read(self, size):
        data = self.reader.read(size)
        if len(data) != size:
            raise OSError("OneBot disconnected.")
        return data

    def write_frame(self, opcode, payload):
        length = len(payload)
        prefix = bytes((0x80 | opcode,))
        if length < 126:
            prefix += bytes((0x80 | length,))
        elif length <= 65535:
            prefix += b"\xfe" + struct.pack("!H", length)
        else:
            prefix += b"\xff" + struct.pack("!Q", length)
        mask = secrets.token_bytes(4)
        masked = bytes(value ^ mask[index % 4] for index, value in enumerate(payload))
        self.socket.sendall(prefix + mask + masked)

    def call(self, action, params=None):
        echo = new_id()
        self.write_frame(1, encode_json({"action": action, "params": params or {}, "echo": echo}))
        chunks = bytearray()
        for _ in range(128):
            opcode, length = self.read(2)
            fin = bool(opcode & 0x80)
            opcode &= 0x0f
            if length & 0x80:
                raise ValueError("Masked OneBot server frame.")
            if length in (126, 127):
                length = struct.unpack("!H" if length == 126 else "!Q", self.read(2 if length == 126 else 8))[0]
            if length > 1024 * 1024 or len(chunks) + length > 1024 * 1024:
                raise ValueError("Oversized OneBot response.")
            frame = self.read(length)
            if opcode == 8:
                raise OSError("OneBot closed the WebSocket.")
            if opcode == 9:
                self.write_frame(10, frame)
                continue
            if opcode == 10:
                continue
            if opcode not in (0, 1):
                raise ValueError("OneBot returned a non-text frame.")
            chunks.extend(frame)
            if not fin:
                continue
            message = decode_json(chunks)
            chunks.clear()
            if isinstance(message, dict) and message.get("echo") == echo:
                if message.get("status") != "ok" or message.get("retcode") not in (0, None):
                    unavailable("The OneBot adapter rejected the operation.")
                return message.get("data")
        unavailable("No matching OneBot response was received.")


class Messaging:
    MESSAGE_FIELDS = ("id", "conversationId", "direction", "text", "sentAt")
    RICH_FIELDS = ("kind", "mediaId", "receipt", "remoteMessageId")

    def __init__(self, daemon):
        self.daemon = daemon
        self.state_file = daemon.state_dir / "messages.json"
        self.lock = threading.Lock()
        self.requests = {}

    @staticmethod
    def onebot(config):
        token = None
        if "tokenFile" in config:
            raw = file_content(Path(config["tokenFile"]), 4096)[0].strip()
            if not re.fullmatch(rb"[\x21-\x7e]{1,4096}", raw):
                unavailable("The OneBot bearer token file is invalid.")
            token = raw.decode("ascii")
        return OneBot(config["endpoint"], token)

    def remote(self, config, operation, data=None):
        if config["adapter"] == "command":
            args = [*command_args(config["command"]), operation]
            result = run_bounded(args, encode_json(data) if data is not None else b"", seconds=38, limit=1024 * 1024)
        else:
            endpoint = config["endpoint"]
            if urlsplit(endpoint).scheme not in ("http", "https"):
                unavailable("The webhook URL must use HTTP or HTTPS.")
            request = Request(endpoint, data=encode_json(data) if data is not None else None,
                              headers={"Accept": "application/json", "Content-Type": "application/json"},
                              method="POST" if data is not None else "GET")
            with urlopen(request, timeout=8) as response:
                result = response.read(MAX_DOCUMENT + 1)
        if len(result) > MAX_DOCUMENT:
            unavailable("The messaging adapter returned too much data.")
        return decode_json(result) if result else None

    @staticmethod
    def remote_id(value):
        if type(value) is int:
            return str(value)
        if nonempty(value) and len(value) <= 4096:
            return value
        return None

    @classmethod
    def message(cls, value, conversation_id, defaults=None):
        if (not isinstance(value, dict) or not valid_id(value.get("id")) or value.get("conversationId") != conversation_id
                or value.get("direction") not in ("incoming", "outgoing") or not nonempty(value.get("sentAt"))):
            unavailable("The messaging adapter returned an invalid message.")
        defaults = defaults or {}
        kind = value.get("kind", defaults.get("kind"))
        text = value.get("text")
        if text in (None, "") and kind == "media":
            text = defaults.get("text") or "[media]"
        if not nonempty(text):
            unavailable("The messaging adapter returned an invalid message.")
        result = {key: text if key == "text" else value[key] for key in cls.MESSAGE_FIELDS}
        if kind in ("text", "media"):
            result["kind"] = kind
        media_id = value.get("mediaId", defaults.get("mediaId"))
        if valid_id(media_id):
            result["mediaId"] = media_id
        for key in ("receipt", "remoteMessageId"):
            if (identifier := cls.remote_id(value.get(key))) is not None:
                result[key] = identifier
        return result

    @classmethod
    def project(cls, message, rich):
        fields = cls.MESSAGE_FIELDS + cls.RICH_FIELDS if rich else cls.MESSAGE_FIELDS
        return {key: message[key] for key in fields if key in message}

    def conversation_list(self, config):
        if config["adapter"] == "onebot-ws":
            with self.onebot(config) as bot:
                groups = bot.call("get_group_list") or []
                contacts = bot.call("get_friend_list") or []
            with self.lock:
                saved = json_file(self.state_file, {})
            result = {}
            for records, kind, id_key, label in (
                (groups, "group", "group_id", "group_name"),
                (contacts, "direct", "user_id", "nickname"),
            ):
                for record in records:
                    remote_id = str(record[id_key])
                    if not re.fullmatch(r"[0-9]{1,30}", remote_id):
                        continue
                    entry = kind + "-" + remote_id
                    messages = saved.get(entry, [])
                    result[entry] = {"id": entry, "kind": kind, "label": record.get(label) or entry, "messages": messages,
                                     "updatedAt": messages[-1]["sentAt"] if messages else stamp(0)}
            for entry, messages in saved.items():
                if entry not in result and messages and re.fullmatch(r"(?:direct|group)-[0-9]{1,30}", entry):
                    result[entry] = {"id": entry, "kind": entry.split("-", 1)[0], "label": entry,
                                     "messages": messages, "updatedAt": messages[-1]["sentAt"]}
            return list(result.values())

        data = self.remote(config, "conversations")
        if not isinstance(data, list):
            unavailable("The messaging adapter returned an invalid conversation list.")
        result = []
        for record in data:
            if (not isinstance(record, dict) or not valid_id(record.get("id")) or record.get("kind") not in ("direct", "group")
                    or not nonempty(record.get("label")) or not nonempty(record.get("updatedAt"))
                    or not isinstance(record.get("messages"), list)):
                unavailable("The messaging adapter returned an invalid conversation.")
            metadata = {key: record[key] for key in ("id", "kind", "label", "updatedAt")}
            metadata["messages"] = sorted((self.message(item, record["id"]) for item in record["messages"]),
                                          key=lambda item: item["sentAt"])
            result.append(metadata)
        return result

    def conversations(self, *, rich=False):
        config = self.daemon.require("messaging")
        try:
            records = sorted(self.conversation_list(config), key=lambda item: item["updatedAt"], reverse=True)
            return [{**item, "messages": [self.project(message, rich) for message in item["messages"]]} for item in records]
        except (OSError, ValueError, TypeError, KeyError, subprocess.SubprocessError, RecursionError, URLError):
            unavailable("The messaging adapter is unavailable.")

    @staticmethod
    def validate(data, rich):
        if not rich:
            shape(data, ("conversationId", "text"))
            ensure_strings(data, "text")
            if not valid_id(data["conversationId"]):
                fail("invalid_request", "Invalid conversation ID.")
            return
        shape(data, (), ("conversationId", "target", "kind", "text", "mediaId", "mediaRevision", "replyTo",
                         "mentionId", "proactive", "idempotencyKey"))
        if ("conversationId" in data) == ("target" in data):
            fail("invalid_request", "Select exactly one message recipient.")
        if "conversationId" in data and not valid_id(data["conversationId"]):
            fail("invalid_request", "Invalid conversation ID.")
        if "target" in data:
            target = shape(data["target"], ("kind", "id"))
            if (target["kind"] not in ("direct", "group") or not nonempty(target["id"])
                    or len(target["id"]) > 128 or not target["id"].strip()
                    or any(ord(char) < 32 or ord(char) == 127 for char in target["id"])):
                fail("invalid_request", "Invalid message target.")
        ensure_strings(data, "text", empty=True)
        ensure_strings(data, "mediaRevision", "replyTo", "mentionId", "idempotencyKey")
        if (len(data.get("text", "")) > MAX_DOCUMENT or any(len(data.get(key, "")) > 256 for key in
                ("mediaRevision", "replyTo", "mentionId"))):
            fail("invalid_request", "A message field is too long.")
        kind = data.get("kind", "text")
        if kind not in ("text", "media") or ("proactive" in data and type(data["proactive"]) is not bool):
            fail("invalid_request", "Invalid message options.")
        if kind == "media":
            if not valid_id(data.get("mediaId")):
                fail("invalid_request", "A media message requires a valid media ID.")
        elif not nonempty(data.get("text")) or "mediaId" in data or "mediaRevision" in data:
            fail("invalid_request", "A text message requires text.")

    def send(self, data, owner, *, rich=False, idempotency_key=None):
        self.validate(data, rich)
        key = data.get("idempotencyKey")
        if idempotency_key is not None:
            if key is not None and key != idempotency_key:
                fail("invalid_request", "The body and header idempotency keys differ.")
            key = idempotency_key
        if key is None:
            return self.project(self.deliver(data, rich), rich)
        if not re.fullmatch(r"[\x21-\x7e]{1,128}", key):
            fail("invalid_request", "Invalid idempotency key.")
        payload = {key: value for key, value in data.items() if key != "idempotencyKey"}
        fingerprint = digest(json.dumps(payload, sort_keys=True, ensure_ascii=True).encode())
        cache_key = (owner, key)
        with self.lock:
            now = time.monotonic()
            self.requests = {k: request for k, request in self.requests.items() if request["expires"] > now}
            previous = self.requests.get(cache_key)
            if previous:
                if previous["fingerprint"] != fingerprint:
                    fail("idempotency_conflict", "The idempotency key was used for a different message.")
                record = previous
            else:
                if len(self.requests) >= 256:
                    unavailable("Too many recent idempotency keys.")
                record = {"fingerprint": fingerprint, "expires": float("inf"), "done": threading.Event()}
                self.requests[cache_key] = record
        if previous:
            if not record["done"].wait(40):
                unavailable("A message with this idempotency key is still sending.")
        else:
            try:
                adapter_data = {**data, "idempotencyKey": key} if rich else data
                record["message"] = self.deliver(adapter_data, rich)
            except ApiError as error:
                record["error"] = error
            except Exception:
                record["error"] = ApiError("internal_error", "The messaging adapter could not complete the request.")
            finally:
                with self.lock:
                    record["expires"] = time.monotonic() + 300
                    record["done"].set()
        if "error" in record:
            error = record["error"]
            raise ApiError(error.code, error.payload["message"], **error.payload.get("details", {}))
        return self.project(record["message"], rich)

    def deliver(self, data, rich):
        config = self.daemon.require("messaging")
        target = data.get("target")
        custom = config.get("allowCustomTarget", False) if rich else False
        if target and not custom:
            fail("forbidden", "Custom message targets are disabled.")
        features = {"media": data.get("kind") == "media", "replyTo": "replyTo" in data,
                    "mentionId": "mentionId" in data, "proactive": data.get("proactive", False)}
        for feature, used in features.items():
            if used and not config.get(RICH_FEATURES[feature], False):
                fail("forbidden", "This messaging feature is disabled.")
        if target:
            remote = target["id"]
            entry = target["kind"] + "-" + remote
            if not valid_id(entry):
                entry = target["kind"] + "-" + digest(remote.encode())
        else:
            entry = data["conversationId"]
        if not custom and not any(item["id"] == entry for item in self.conversations(rich=rich)):
            missing("The conversation was not found.")
        try:
            if config["adapter"] == "onebot-ws":
                return self.send_onebot(config, data, entry, features)
            result = self.message(self.remote(config, "send", {**data, "conversationId": entry}), entry,
                                  defaults=data if rich else None)
            if result["direction"] != "outgoing":
                unavailable("The messaging adapter did not acknowledge the outgoing message.")
            return result
        except (OSError, ValueError, TypeError, KeyError, subprocess.SubprocessError, RecursionError, URLError):
            unavailable("The messaging adapter is unavailable.")

    def send_onebot(self, config, data, entry, features):
        if not re.fullmatch(r"(?:group|direct)-[0-9]{1,30}", entry):
            fail("invalid_request", "OneBot requires a numeric user or group ID.")
        kind, remote_id = entry.split("-", 1)
        group = kind == "group"
        text = data.get("text", "")
        message = text
        if features["media"] or features["replyTo"] or features["mentionId"]:
            message = []
            if features["replyTo"]:
                if not re.fullmatch(r"-?[0-9]{1,30}", data["replyTo"]):
                    fail("invalid_request", "Invalid OneBot reply ID.")
                message.append({"type": "reply", "data": {"id": data["replyTo"]}})
            if features["mentionId"]:
                if not re.fullmatch(r"(?:[0-9]{1,30}|all)", data["mentionId"]):
                    fail("invalid_request", "Invalid OneBot mention ID.")
                message.append({"type": "at", "data": {"qq": data["mentionId"]}})
            if text:
                message.append({"type": "text", "data": {"text": text}})
            if features["media"]:
                with self.daemon.lock:
                    _folder, _item, image = self.daemon.image_media(data["mediaId"], data.get("mediaRevision"))
                message.append({"type": "image", "data": {"file": "base64://" + base64.b64encode(image).decode("ascii")}})
        request = {"group_id" if group else "user_id": int(remote_id), "message": message}
        if isinstance(message, str):
            request["auto_escape"] = True
        with self.onebot(config) as bot:
            response = bot.call("send_group_msg" if group else "send_private_msg", request)
        result = {"id": new_id(), "conversationId": entry, "direction": "outgoing", "text": text or "[media]",
                  "sentAt": stamp(), "kind": "media" if features["media"] else "text"}
        if features["media"]:
            result["mediaId"] = data["mediaId"]
        if isinstance(response, dict) and (receipt := self.remote_id(response.get("message_id"))) is not None:
            result.update(receipt=receipt, remoteMessageId=receipt)
        with self.lock:
            saved = json_file(self.state_file, {})
            saved[entry] = [*saved.get(entry, [])[-99:], result]
            with contextlib.suppress(OSError):
                atomic_write(self.state_file, encode_json(saved))
        return result


def journal_entry(source, line, token):
    level = "unknown"
    timestamp = stamp()
    if source["provider"] == "systemd":
        try:
            entry = decode_json(line)
            severity = int(entry.get("PRIORITY", 6))
            level = "error" if severity <= 3 else {4: "warn", 5: "info", 6: "info", 7: "debug"}.get(severity, "unknown")
            timestamp = stamp(int(entry["__REALTIME_TIMESTAMP"]) / 1_000_000)
            message = entry.get("MESSAGE", "")
            if isinstance(message, list):
                message = bytes(value for value in message if type(value) is int and 0 <= value <= 255).decode(errors="replace")
            return {"id": new_id(), "sourceId": source["id"], "timestamp": timestamp, "level": level,
                    "message": redact(str(message)[:16384], token)}
        except (ValueError, KeyError, OverflowError, OSError, TypeError):
            pass
    text = line.decode("utf-8", errors="replace").rstrip("\r\n")
    severity = re.search(r"\b(error|fatal|warning|warn|info|debug)\b", text[:160], re.I)
    if severity:
        level = {"fatal": "error", "warning": "warn"}.get(severity[1].lower(), severity[1].lower())
    return {"id": new_id(), "sourceId": source["id"], "timestamp": timestamp, "level": level,
            "message": redact(text[:16384], token)}


def log_process(source):
    if source["provider"] == "systemd":
        return ["journalctl", "--no-pager", "-n", "30", "-f", "-o", "json", "--unit=" + source["target"]]
    if source["provider"] == "docker":
        return ["docker", "logs", "--follow", "--tail", "30", "--", source["target"]]
    return ["tail", "-n", "30", "-F", "--", source["target"]]


def log_events(daemon, stream, stopped=None):
    stopped = stopped or threading.Event()
    processes = []
    output = queue.Queue(maxsize=256)
    def feed(source, process):
        with process.stdout:
            while not stopped.is_set():
                line = process.stdout.readline(65536)
                if not line:
                    break
                with contextlib.suppress(queue.Full):
                    output.put_nowait(journal_entry(source, line, daemon.token))

    try:
        for source in stream.sources:
            try:
                process = subprocess.Popen(log_process(source), stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
                                           stderr=subprocess.STDOUT)
            except OSError:
                with contextlib.suppress(queue.Full):
                    output.put_nowait({"id": new_id(), "sourceId": source["id"], "timestamp": stamp(),
                                       "level": "warn", "message": "The configured log provider could not be started."})
                continue
            processes.append(process)
            threading.Thread(target=feed, args=(source, process), daemon=True).start()
        yield b": connected\n\n"
        pulse = time.monotonic() + 10
        while not stopped.is_set():
            try:
                event = output.get(timeout=1)
            except queue.Empty:
                if time.monotonic() >= pulse:
                    pulse = time.monotonic() + 10
                    yield b": heartbeat\n\n"
                continue
            yield b"id: " + event["id"].encode() + b"\nevent: log\ndata: " + encode_json(event) + b"\n\n"
            pulse = time.monotonic() + 10
    finally:
        stopped.set()
        for process in processes:
            with contextlib.suppress(OSError):
                process.terminate()
        for process in processes:
            try:
                process.wait(timeout=1)
            except subprocess.TimeoutExpired:
                process.kill()
                process.wait()


def decode_body(body, content_type):
    if not body:
        return None
    if content_type.split(";", 1)[0].strip().lower() != "application/json":
        fail("unsupported_media_type", "Use application/json for the request body.")
    try:
        return decode_json(body)
    except (ValueError, RecursionError):
        fail("invalid_request", "The request body was not valid JSON.")


def error_response(error):
    if isinstance(error, ApiError):
        return Response(error.status, error.payload)
    if isinstance(error, FileNotFoundError):
        return Response(404, {"code": "not_found", "message": "A configured item was not found."})
    if isinstance(error, (PermissionError, subprocess.SubprocessError)):
        return Response(503, {"code": "capability_unavailable", "message": "The configured host resource is unavailable."})
    if isinstance(error, UnicodeError):
        return Response(415, {"code": "unsupported_media_type", "message": "The resource must contain UTF-8 text."})
    return Response(500, {"code": "internal_error", "message": "The daemon could not complete the request."})


def archive_headers(archive):
    return {"Content-Type": "application/octet-stream", "Content-Length": str(archive.length),
            "Content-Disposition": "attachment; filename*=UTF-8''" + quote(archive.name, safe="")}


class OpsHttpServer(ThreadingHTTPServer):
    daemon_threads = True
    request_queue_size = 64

    def __init__(self, address, daemon):
        if address[0] != "127.0.0.1":
            raise ValueError("The daemon must bind to 127.0.0.1.")
        self.daemon = daemon
        self.slots = threading.BoundedSemaphore(64)
        super().__init__(address, Handler)

    def process_request(self, request, address):
        if not self.slots.acquire(blocking=False):
            self.shutdown_request(request)
            return
        request.settimeout(45)
        try:
            super().process_request(request, address)
        except BaseException:
            self.slots.release()
            raise

    def process_request_thread(self, request, address):
        try:
            super().process_request_thread(request, address)
        finally:
            self.slots.release()

    def handle_error(self, _request, _address):
        # Expected disconnects and internal errors carry no request details in daemon logs.
        pass


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    server_version = "CantoOps/1.0"
    sys_version = ""

    def log_message(self, _format, *_values):
        pass

    def handle_ops(self):
        daemon = self.server.daemon
        try:
            peer = ipaddress.ip_address(self.client_address[0])
            if not peer.is_loopback:
                fail("forbidden", "The daemon only serves loopback clients.")
            auth = self.headers.get("Authorization")
            daemon.authorized(auth)
            lengths = self.headers.get_all("Content-Length") or []
            if self.headers.get("Transfer-Encoding") or len(lengths) > 1 or (lengths and not lengths[0].isdigit()):
                fail("invalid_request", "Invalid HTTP request framing.")
            length = int(lengths[0]) if lengths else 0
            if length > MAX_REQUEST:
                fail("payload_too_large", "The request body is too large.")
            raw = self.rfile.read(length)
            if len(raw) != length:
                fail("invalid_request", "The request body was incomplete.")
            body = decode_body(raw, self.headers.get("Content-Type", ""))
            keys = self.headers.get_all("Idempotency-Key") or []
            if len(keys) > 1:
                fail("invalid_request", "An idempotency header was repeated.")
            response = daemon.route(self.command, self.path, auth, body, keys[0] if keys else None)
        except Exception as error:
            self.close_connection = True
            response = error_response(error)
        try:
            self.write_response(response)
        except (BrokenPipeError, ConnectionError, TimeoutError, OSError):
            self.close_connection = True

    def headers_for(self, status, headers):
        self.send_response(status)
        self.send_header("Cache-Control", "no-store")
        if self.close_connection:
            self.send_header("Connection", "close")
        for key, value in headers.items():
            self.send_header(key, value)
        self.end_headers()

    def write_response(self, response):
        value = response.value
        if isinstance(value, Archive):
            with value.handle:
                self.headers_for(response.status, archive_headers(value))
                remaining = value.length
                while remaining:
                    chunk = value.handle.read(min(remaining, 256 * 1024))
                    if not chunk:
                        self.close_connection = True
                        break
                    self.wfile.write(chunk)
                    remaining -= len(chunk)
        elif isinstance(value, Stream):
            daemon = self.server.daemon
            if not daemon.log_slots.acquire(blocking=False):
                self.write_response(error_response(ApiError("capability_unavailable", "Too many log streams.")))
                return
            try:
                self.close_connection = True
                self.headers_for(response.status, {"Content-Type": "text/event-stream; charset=utf-8"})
                with contextlib.closing(log_events(daemon, value)) as events:
                    for event in events:
                        self.wfile.write(event)
                        self.wfile.flush()
            finally:
                daemon.log_slots.release()
        else:
            encoded = b"" if response.status == 204 else encode_json(value)
            headers = {} if response.status == 204 else {"Content-Type": "application/json", "Content-Length": str(len(encoded))}
            self.headers_for(response.status, headers)
            if encoded:
                self.wfile.write(encoded)

    do_GET = do_POST = do_PUT = do_PATCH = do_DELETE = handle_ops


def serve_aiohttp(web, daemon, port):
    async def handle(request):
        try:
            if not request.remote or not ipaddress.ip_address(request.remote).is_loopback:
                fail("forbidden", "The daemon only serves loopback clients.")
            auth = request.headers.get("Authorization")
            daemon.authorized(auth)
            data = decode_body(await request.read(), request.headers.get("Content-Type", ""))
            keys = request.headers.getall("Idempotency-Key", [])
            if len(keys) > 1:
                fail("invalid_request", "An idempotency header was repeated.")
            response = await asyncio.to_thread(daemon.route, request.method, request.raw_path, auth, data,
                                               keys[0] if keys else None)
        except web.HTTPRequestEntityTooLarge:
            response = error_response(ApiError("payload_too_large", "The request body is too large."))
        except Exception as error:
            response = error_response(error)

        value = response.value
        headers = {"Cache-Control": "no-store"}
        if isinstance(value, Archive):
            headers.update(archive_headers(value))
            output = web.StreamResponse(status=response.status, headers=headers)
            with value.handle:
                await output.prepare(request)
                remaining = value.length
                while remaining:
                    chunk = await asyncio.to_thread(value.handle.read, min(remaining, 256 * 1024))
                    if not chunk:
                        output.force_close()
                        break
                    await output.write(chunk)
                    remaining -= len(chunk)
            return output
        if isinstance(value, Stream):
            if not daemon.log_slots.acquire(blocking=False):
                error = error_response(ApiError("capability_unavailable", "Too many log streams."))
                return web.json_response(error.value, status=error.status, headers=headers)
            stopped = threading.Event()
            iterator = log_events(daemon, value, stopped)
            try:
                headers["Content-Type"] = "text/event-stream; charset=utf-8"
                output = web.StreamResponse(status=response.status, headers=headers)
                await output.prepare(request)
                while event := await asyncio.to_thread(next, iterator, None):
                    await output.write(event)
                return output
            finally:
                stopped.set()
                with contextlib.suppress(ValueError):
                    iterator.close()
                daemon.log_slots.release()
        if response.status == 204:
            return web.Response(status=204, headers=headers)
        headers["Content-Type"] = "application/json"
        return web.Response(status=response.status, body=encode_json(value), headers=headers)

    app = web.Application(client_max_size=MAX_REQUEST + 1)
    app.router.add_route("*", "/{path:.*}", handle)
    web.run_app(app, host="127.0.0.1", port=port, access_log=None, print=None, shutdown_timeout=5)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--config", type=Path, default=DEFAULT_CONFIG)
    parser.add_argument("--state-dir", type=Path, default=DEFAULT_STATE)
    parser.add_argument("--token-file", type=Path, default=DEFAULT_TOKEN)
    parser.add_argument("--host-id-file", type=Path, default=Path("/etc/canto-ops/host-id"))
    parser.add_argument("--port", type=int, default=None)
    parser.add_argument("--stdlib", action="store_true", help="Use the Python standard-library HTTP server.")
    parser.add_argument("--check-config", action="store_true", help="Parse the configuration and exit.")
    args = parser.parse_args()
    try:
        config = load_config(args.config)
        if args.check_config:
            return
        port = args.port if args.port is not None else int(os.environ.get("CANTO_OPS_PORT", "18090"))
        if not 1 <= port <= 65535:
            raise ValueError("Invalid port.")
        host_id = args.host_id_file.read_text(encoding="ascii").strip()
        token = args.token_file.read_text(encoding="ascii").strip()
        if not valid_id(host_id) or not re.fullmatch(r"[\x21-\x7e]{32,4096}", token):
            raise ValueError("Invalid daemon credentials or host identity.")
        args.state_dir.mkdir(parents=True, exist_ok=True, mode=0o750)
        daemon = Daemon(config, args.state_dir, token, host_id, port)
    except Exception:
        parser.exit(1, "Canto could not load its host configuration, identity, or credential files.\n")
    if not args.stdlib:
        try:
            from aiohttp import web
        except ImportError:
            pass
        else:
            serve_aiohttp(web, daemon, port)
            return
    with OpsHttpServer(("127.0.0.1", port), daemon) as server:
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass


if __name__ == "__main__":
    main()
