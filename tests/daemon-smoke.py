"""Real loopback smoke test using a synthetic daemon configuration."""
import base64
from contextlib import closing
import hashlib
import http.client
import json
import runpy
import secrets
import shlex
import socket
import sys
import tempfile
import threading
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DAEMON = ROOT / "host" / "ops-daemon.py"
for script in (DAEMON, ROOT / "host" / "canto-ops-session"):
    compile(script.read_bytes(), str(script), "exec")
module = runpy.run_path(str(DAEMON))
for preset in ("minimal-vps", "docker-systemd", "resident-os"):
    sample = ROOT / "host" / "presets" / (preset + ".yaml")
    assert module["minimal_yaml"](sample.read_text(encoding="utf-8")) == module["load_config"](sample)

with tempfile.TemporaryDirectory(prefix="canto-test-") as work:
    directory = Path(work)
    for subdir in ("memory", "media", "backups"):
        (directory / subdir).mkdir()
    document = directory / "guidelines.md"
    document.write_text("# Example\n", encoding="utf-8")
    (directory / "memory" / "notes.txt").write_text("Example memory.", encoding="utf-8")
    log = directory / "example.log"
    log.write_text("info example log event\n", encoding="utf-8")
    status_command = shlex.join([sys.executable, "-c", "print('running')"])
    lifecycle_command = shlex.join([sys.executable, "-c", "pass"])
    config = {
        "preset": "resident-os", "services": [{
            "id": "example-worker", "name": "Example Worker", "provider": "command",
            "statusCommand": status_command, "restartCommand": lifecycle_command,
            "allowStart": False, "allowStop": False, "allowRestart": True, "cooldownSeconds": 30,
        }],
        "documents": [{"id": "guidelines", "title": "Guidelines", "path": str(document),
                       "format": "markdown", "writable": True}],
        "memory": {"enabled": True, "rootDir": str(directory / "memory")},
        "model": {"enabled": True, "configPath": str(directory / "model.json"), "providerPresets": [
            {"id": "example-model", "name": "Example Model", "provider": "local", "model": "example-chat"},
        ]},
        "media": {"enabled": True, "dir": str(directory / "media")},
        "messaging": {"enabled": False, "adapter": "none"},
        "backups": {"enabled": True, "dir": str(directory / "backups")},
        "logs": [{"id": "example-worker", "label": "Example Log", "provider": "file", "target": str(log)}],
        "actions": {"allowHostShutdown": False},
    }
    token = secrets.token_hex(32)
    daemon = module["Daemon"](config, directory, token, "example-host", 0)
    with module["OpsHttpServer"](("127.0.0.1", 0), daemon) as server:
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        port = server.server_address[1]
        try:
            with socket.create_connection(('127.0.0.1', port), timeout=2):
                pass
            loopback = True
        except PermissionError:
            loopback = False
            print('Loopback socket access was denied; exercising the same HTTP dispatch in process.')

        def request(method, path, data=None, expected=200, authorized=True, binary=False):
            headers = {"Authorization": "Bearer " + token} if authorized else {}
            if not loopback:
                try:
                    result = daemon.route(method, '/v1/' + path, headers.get('Authorization'), data)
                except module['ApiError'] as error:
                    result = module['error_response'](error)
                assert result.status == expected, (method, path, result.status, expected)
                if binary:
                    with result.value.handle as handle:
                        return handle.read()
                return result.value
            connection = http.client.HTTPConnection("127.0.0.1", port, timeout=10)
            if data is not None:
                headers["Content-Type"] = "application/json"
            try:
                connection.request(method, "/v1/" + path, json.dumps(data) if data is not None else None, headers)
                response = connection.getresponse()
                raw = response.read()
                assert response.status == expected, (method, path, response.status, expected)
                return (raw if binary else json.loads(raw)) if raw else None
            finally:
                connection.close()

        try:
            assert request("GET", "health", authorized=False, expected=401)["code"] == "unauthorized"
            assert request("GET", "health")["hostId"] == "example-host"
            assert request("GET", "capabilities")["modules"]["hostShutdown"]["available"] is False
            status = request("GET", "status")
            assert status == request("GET", "status")
            assert status["services"][0]["state"] == "running"
            action = {"kind": "service.restart", "serviceId": "example-worker"}
            restart = request("POST", "actions/prepare", action, 201)
            request("POST", "actions/" + restart["jobId"] + "/commit", {"ackNonce": restart["ackNonce"]})
            assert request("POST", "actions/prepare", action, 409)["code"] == "cooldown_active"
            request("POST", "actions/prepare", {"kind": "host.shutdown"}, 403)
            assert request("GET", "documents")[0]["id"] == "guidelines"
            original = request("GET", "documents/guidelines")
            assert request("PUT", "documents/guidelines", {"revision": original["revision"], "content": "Updated example."})["revision"] != original["revision"]
            assert request("PUT", "documents/guidelines", {"revision": original["revision"], "content": "Stale."}, 409)["code"] == "revision_conflict"
            memory = request("GET", "memory/tree")
            assert request("GET", "memory/files/" + memory[0]["id"])["content"] == "Example memory."
            request("GET", "memory/files/%2E%2E%2Fguidelines", expected=400)
            model = request("GET", "model")
            assert request("PATCH", "model", {"revision": model["revision"], "presetId": "example-model"})["activePresetId"] == "example-model"
            agent = request("GET", "agent-config")
            assert request("PATCH", "agent-config", {"revision": agent["revision"], "changes": {"verbosity": "concise", "maxTokens": 128}})["config"]["settings"] == {"verbosity": "concise", "maxTokens": 128}
            request("PATCH", "agent-config", {"revision": agent["revision"], "changes": {}}, 409)
            png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jS9sAAAAASUVORK5CYII="
            assert base64.b64decode(png).startswith(b"\x89PNG")
            image = request("POST", "media", {"title": "Example", "kind": "image", "mimeType": "image/png", "contentBase64": png}, 201)
            media = "media/" + image["id"]
            assert request("GET", media + "/thumbnail?revision=" + image["revision"])["dataUrl"].startswith("data:image/")
            changed = request("PATCH", media, {"revision": image["revision"], "title": "Example updated"})
            assert changed["revision"] != image["revision"]
            request("GET", media + "/thumbnail?revision=" + image["revision"], expected=409)
            request("DELETE", media, expected=204)
            request("DELETE", media, expected=204)
            request("GET", "messaging/conversations", expected=503)
            request("GET", "logs?sources=unknown", expected=403)
            authorized = "Bearer " + token
            stream = daemon.route("GET", "/v1/logs?sources=example-worker", authorized).value
            log_events = module["log_events"]
            original_log_process = log_events.__globals__["log_process"]
            log_events.__globals__["log_process"] = lambda _source: [
                sys.executable, "-c", "print('info example log event')",
            ]
            try:
                with closing(log_events(daemon, stream)) as events:
                    assert next(events).startswith(b": connected")
                    assert b"event: log" in next(events)
            finally:
                log_events.__globals__["log_process"] = original_log_process

            prepared = request("POST", "backups", expected=201)
            job = prepared["jobId"]
            assert request("GET", "jobs/" + job)["status"] == "prepared"
            request("POST", "actions/" + job + "/commit", {"ackNonce": "invalid-example"}, 409)
            confirmation = {"ackNonce": prepared["ackNonce"]}
            accepted = request("POST", "actions/" + job + "/commit", confirmation)
            assert accepted["status"] in ("queued", "running", "succeeded")
            for _ in range(100):
                completed = request("GET", "jobs/" + job)
                if completed["status"] == "succeeded":
                    break
                time.sleep(0.02)
            else:
                raise AssertionError("The backup job did not complete.")
            assert request("POST", "actions/" + job + "/commit", confirmation) == completed
            backups = request("GET", "backups")
            assert len(backups) == 1
            archive = request("GET", "backups/" + completed["backupId"], binary=True)
            assert len(archive) == backups[0]["sizeBytes"]
            assert hashlib.sha256(archive).hexdigest() == backups[0]["sha256"]

            expiring = request("POST", "backups", expected=201)
            with daemon.lock:
                daemon.jobs[expiring["jobId"]]["expires"] = time.time() - 1
            expired = request("POST", "actions/" + expiring["jobId"] + "/commit", {"ackNonce": expiring["ackNonce"]}, 409)
            assert expired["code"] == "approval_expired"
        finally:
            server.shutdown()
            thread.join(timeout=5)
