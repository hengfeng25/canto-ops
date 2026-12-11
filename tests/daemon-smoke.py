"""Real loopback smoke test using a synthetic daemon configuration."""
import base64
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing, contextmanager
import hashlib
import http.client
import json
import os
import runpy
import secrets
import shlex
import socket
import sys
import tempfile
import threading
import time
from pathlib import Path
from types import SimpleNamespace

ROOT = Path(__file__).resolve().parent.parent
DAEMON = ROOT / "host" / "ops-daemon.py"
for script in (DAEMON, ROOT / "host" / "canto-ops-session"):
    compile(script.read_bytes(), str(script), "exec")
module = runpy.run_path(str(DAEMON))
assert json.loads(module["redact"]('{"password":"example-value"}')) == {"password": "[redacted]"}
for preset in ("minimal-vps", "docker-systemd", "resident-os"):
    sample = ROOT / "host" / "presets" / (preset + ".yaml")
    assert module["minimal_yaml"](sample.read_text(encoding="utf-8")) == module["load_config"](sample)

def fake_onebot(module, expected_token, image_bytes):
    """Drive the real WebSocket framing and auth code with a deterministic peer."""
    sent = []

    class Peer:
        def __init__(self):
            self.incoming = bytearray()
            self.upgraded = False

        def makefile(self, _mode):
            return self

        def close(self):
            pass

        def read(self, size):
            data = bytes(self.incoming[:size])
            del self.incoming[:size]
            return data

        def readline(self, limit):
            return self.read(min(self.incoming.index(b"\n") + 1, limit))

        def sendall(self, data):
            if not self.upgraded:
                headers = dict(line.split(b": ", 1) for line in data.split(b"\r\n")[1:] if line)
                assert headers[b"Authorization"] == b"Bearer " + expected_token.encode()
                accept = base64.b64encode(hashlib.sha1(headers[b"Sec-WebSocket-Key"] +
                                                       b"258EAFA5-E914-47DA-95CA-C5AB0DC85B11").digest())
                self.incoming.extend(b"HTTP/1.1 101 Switching Protocols\r\nSec-WebSocket-Accept: " + accept + b"\r\n\r\n")
                self.upgraded = True
                return
            assert data[0] == 0x81 and data[1] & 0x80
            length = data[1] & 0x7f
            offset = 2
            if length in (126, 127):
                width = 2 if length == 126 else 8
                length = int.from_bytes(data[offset:offset + width], "big")
                offset += width
            mask = data[offset:offset + 4]
            frame = data[offset + 4:]
            assert length == len(frame)
            payload = json.loads(bytes(value ^ mask[index % 4] for index, value in enumerate(frame)))
            if payload["action"] == "send_group_msg":
                params = payload["params"]
                assert params["group_id"] == 456
                assert [segment["type"] for segment in params["message"]] == ["reply", "at", "text", "image"]
                assert params["message"][:3] == [
                    {"type": "reply", "data": {"id": "77"}},
                    {"type": "at", "data": {"qq": "123"}},
                    {"type": "text", "data": {"text": "Example caption"}},
                ]
                assert base64.b64decode(params["message"][-1]["data"]["file"].removeprefix("base64://")) == image_bytes
                sent.append(payload)
                value = {"message_id": 901}
            else:
                assert payload["action"] in ("get_group_list", "get_friend_list")
                value = []
            response = json.dumps({"status": "ok", "retcode": 0, "echo": payload["echo"], "data": value}).encode()
            assert len(response) < 126
            self.incoming.extend(bytes((0x81, len(response))) + response)

    original = module["OneBot"].__enter__.__globals__["socket"]
    module["OneBot"].__enter__.__globals__["socket"] = SimpleNamespace(create_connection=lambda *_args, **_kwargs: Peer())
    return sent, lambda: module["OneBot"].__enter__.__globals__.__setitem__("socket", original)


def exercise_extensions(request, daemon, directory, png, token):
    extensions = request("GET", "extensions")
    assert extensions["apiVersion"] == "v1"
    assert extensions["shortcuts"] == {"available": True, "count": 5}
    assert extensions["media"] == {"writable": True, "manifestFormat": "canto"}
    assert not extensions["messaging"]["supportsReceipts"]

    adapter = directory / "example-adapter.py"
    adapter.write_text("""
import json, sys, time
from pathlib import Path
message = {"id": "sample-message", "conversationId": "sample-conversation", "direction": "outgoing",
           "text": "Example", "sentAt": "2026-01-01T00:00:00Z"}
if sys.argv[-1] == "conversations":
    print(json.dumps([{"id": "sample-conversation", "label": "Example", "kind": "direct",
                       "updatedAt": message["sentAt"], "messages": [{**message, "receipt": "sample-receipt"}]}]))
else:
    data = json.load(sys.stdin)
    with Path(__file__).with_name("example-deliveries.jsonl").open("a", encoding="utf-8") as handle:
        handle.write(json.dumps(data) + "\\n")
    if data.get("text") == "larger-output":
        print("x" * (1024 * 1024 + 1))
    if data.get("text") == "parallel":
        time.sleep(0.25)
    print(json.dumps({**message, "conversationId": data["conversationId"], "kind": data.get("kind"),
                      "mediaId": data.get("mediaId"), "text": data.get("text", ""),
                      "receipt": "sample-receipt", "remoteMessageId": 41}))
""", encoding="utf-8")
    config = daemon.config["messaging"] = {
        "enabled": True, "adapter": "command", "command": shlex.join([sys.executable, str(adapter)]),
        "supportsMedia": True, "supportsReply": True, "supportsMention": True, "supportsProactive": True,
    }
    legacy_fields = {"id", "conversationId", "direction", "text", "sentAt"}
    conversation = request("GET", "messaging/conversations")[0]
    assert set(conversation) == {"id", "kind", "label", "messages", "updatedAt"}
    assert set(conversation["messages"][0]) == legacy_fields
    assert request("GET", "messaging/conversations?view=rich")[0]["messages"][0]["receipt"] == "sample-receipt"
    assert set(request("POST", "messaging/send", {"conversationId": "sample-conversation", "text": "Example"},
                       201)) == legacy_fields
    request("POST", "messaging/send", {"conversationId": "sample-conversation", "text": "Example", "kind": "text"}, 400)
    request("POST", "messaging/send?view=rich", {"target": {"kind": "direct", "id": "42"}, "text": "Example"}, 403)
    request("POST", "messaging/send?view=rich", {"conversationId": "unlisted", "text": "Example"}, 404)
    config["allowCustomTarget"] = True
    rich = {"target": {"kind": "direct", "id": "42"}, "kind": "media", "mediaId": "sample-image",
            "mediaRevision": "sample-revision", "replyTo": "original", "mentionId": "contact", "proactive": True}
    result = request("POST", "messaging/send?view=rich", rich, 201, key="rich-example")
    assert result["text"] == "[media]"
    assert result["kind"] == "media" and result["mediaId"] == "sample-image"
    assert result["receipt"] == "sample-receipt" and result["remoteMessageId"] == "41"
    assert result == request("POST", "messaging/send?view=rich", dict(reversed(list(rich.items()))), 201, key="rich-example")
    conflict = request("POST", "messaging/send?view=rich", {**rich, "replyTo": "different"}, 409, key="rich-example")
    assert conflict["code"] == "idempotency_conflict"
    assert request("POST", "messaging/send?view=rich", {"conversationId": "unlisted", "text": "Example"},
                   201)["conversationId"] == "unlisted"
    request("POST", "messaging/send?view=rich", {"conversationId": "unlisted", "text": "larger-output"}, 503)
    with ThreadPoolExecutor(max_workers=2) as pool:
        parallel = {"conversationId": "unlisted", "text": "parallel"}
        results = [pool.submit(request, "POST", "messaging/send?view=rich", parallel, 201, key="parallel-key") for _ in range(2)]
        assert results[0].result() == results[1].result()
    records = (directory / "example-deliveries.jsonl").read_text(encoding="utf-8").splitlines()
    delivered = [json.loads(line) for line in records]
    assert delivered[0] == {"conversationId": "sample-conversation", "text": "Example"}
    assert delivered[1] == {**rich, "conversationId": "direct-42", "idempotencyKey": "rich-example"}
    assert len([row for row in delivered if row.get("idempotencyKey") == "parallel-key"]) == 1

    folder = directory / "media"
    image_bytes = base64.b64decode(png)
    (folder / "sample.png").write_bytes(image_bytes)
    manifest = folder / "list.json"
    item = {"id": 1, "file": "sample.png", "alias": "Example image", "desc": "Example caption", "tags": ["sample"]}
    manifest.write_text(json.dumps([item, {"blocked": True, "file": "../ignored.png"}]), encoding="utf-8")
    daemon.config["media"].update(manifestFormat="list", indexFile=str(manifest))
    assert request("GET", "extensions")["media"] == {"writable": False, "manifestFormat": "list"}
    images = request("GET", "media")
    assert len(images) == 1 and images[0]["id"] == "1" and images[0]["title"] == "Example image"
    image = images[0]
    assert image["revision"] == hashlib.sha256(image_bytes).hexdigest()
    assert image["description"] == "Example caption\nsample"
    library_files = sorted(path.relative_to(folder) for path in folder.rglob("*"))
    assert request("GET", "media/1/thumbnail?revision=" + image["revision"])["dataUrl"].startswith("data:image/")
    assert sorted(path.relative_to(folder) for path in folder.rglob("*")) == library_files
    for method, path in (("POST", "media"), ("PATCH", "media/1"), ("DELETE", "media/1"), ("DELETE", "media")):
        assert request(method, path, expected=403)["code"] == "forbidden"
    for entry in ({"file": "../sample.png"}, {"file": r"..\sample.png"}, {"file": "nested/sample.png"},
                  {"file": str(directory / "sample.png")}):
        manifest.write_text(json.dumps([{**item, **entry}]), encoding="utf-8")
        request("GET", "media", expected=400)
    manifest.write_text(json.dumps([item, {**item, "id": "1"}]), encoding="utf-8")
    request("GET", "media", expected=400)
    outside = directory / "outside.png"
    outside.write_bytes(image_bytes)
    try:
        (folder / "linked.png").symlink_to(outside)
    except OSError:
        if os.name == "posix":
            raise
    else:
        manifest.write_text(json.dumps([{**item, "file": "linked.png"}]), encoding="utf-8")
        request("GET", "media", expected=400)
        (folder / "linked.png").unlink()
    manifest.write_text(json.dumps([{**item, "file": str(folder / "sample.png")}]), encoding="utf-8")
    assert request("GET", "media") == images

    token_file = directory / "example-adapter-token"
    bot_token = secrets.token_hex(24)
    token_file.write_text(" " + bot_token + "\n", encoding="ascii")
    daemon.config["messaging"] = {**config, "adapter": "onebot-ws", "endpoint": "ws://127.0.0.1:3/example",
                                  "tokenFile": str(token_file)}
    assert request("GET", "extensions")["messaging"]["supportedMediaKinds"] == ["image"]
    sent, restore = fake_onebot(module, bot_token, image_bytes)
    try:
        payload = {"target": {"kind": "group", "id": "456"}, "kind": "media", "mediaId": "1",
                   "mediaRevision": image["revision"], "text": "Example caption", "replyTo": "77", "mentionId": "123"}
        stale = request("POST", "messaging/send?view=rich", {**payload, "mediaRevision": "old"}, 409)
        assert stale["code"] == "revision_conflict"
        answer = request("POST", "messaging/send?view=rich", payload, 201)
        assert answer["receipt"] == "901" and answer["remoteMessageId"] == "901" and len(sent) == 1
        listed = request("GET", "messaging/conversations?view=rich")
        assert listed[0]["id"] == "group-456" and listed[0]["messages"] == [answer]
        assert set(request("GET", "messaging/conversations")[0]["messages"][0]) == legacy_fields
        token_file.write_text("x" * 4097, encoding="ascii")
        request("GET", "messaging/conversations", expected=413)
    finally:
        restore()

    def poll(run):
        for _ in range(220):
            result = request("GET", "shortcuts/runs/" + run["id"])
            if result["status"] in ("succeeded", "failed"):
                return result
            time.sleep(0.02)
        raise AssertionError("The shortcut did not finish.")

    shortcuts = {shortcut["id"]: shortcut for shortcut in request("GET", "shortcuts")}
    assert all("command" not in shortcut for shortcut in shortcuts.values())
    assert shortcuts["example-direct"]["cooldownSeconds"] == 30
    direct = request("POST", "shortcuts/example-direct/run", {"runId": "example-run"}, 202)
    assert direct["id"] == "example-run" and direct["status"] == "queued"
    assert request("POST", "shortcuts/example-direct/run", {}, 409)["code"] == "cooldown_active"
    finished = poll(direct)
    assert finished["output"]["format"] == "text" and finished["output"]["value"].rstrip("\r\n") == "Example output"
    assert request("POST", "shortcuts/example-direct/run", {"runId": "example-run"}, 202) == finished
    assert "cooldownUntil" in request("GET", "shortcuts")[0]
    with raises_api("not_found"):
        daemon.shortcuts.get_run(direct["id"], "other-owner")
    request("POST", "shortcuts/example-approved/run", {"params": {"example-label": "Sample"}}, 409)
    request("POST", "shortcuts/example-approved/prepare", {"params": {"example-label": True}}, 400)
    params = {"example-label": token, "example-boolean": False}
    approval = request("POST", "shortcuts/example-approved/prepare", {"params": params}, 201)
    approved = {"params": params, "runId": approval["runId"], "ackNonce": approval["ackNonce"]}
    with raises_api("invalid_approval"):
        daemon.shortcuts.run("example-approved", "other-owner", approved)
    request("POST", "shortcuts/example-approved/run", {**approved, "params": {"example-label": "Different"}}, 409)
    response = poll(request("POST", "shortcuts/example-approved/run", approved, 202))
    assert response["output"] == {"format": "markdown", "value": "[redacted]:False"}
    assert request("POST", "shortcuts/example-approved/run", {"params": params, "ackNonce": approval["ackNonce"]}, 202) == response
    approval = request("POST", "shortcuts/example-approved/prepare", {"params": params}, 201)
    with daemon.shortcuts.lock:
        daemon.shortcuts.approvals[hashlib.sha256(token.encode()).hexdigest(), approval["runId"]]["deadline"] = time.monotonic() - 1
    expired = request("POST", "shortcuts/example-approved/run", {**approved, "runId": approval["runId"],
                                                               "ackNonce": approval["ackNonce"]}, 409)
    assert expired["code"] == "approval_expired"
    large = poll(request("POST", "shortcuts/example-large/run", expected=202))
    assert large["output"] == {"format": "text", "value": "x" * (128 * 1024)}
    timeout = request("POST", "shortcuts/example-timeout/run", expected=202)
    error = request("POST", "shortcuts/example-timeout/run", expected=409)
    assert error["code"] == "cooldown_active"
    assert poll(timeout)["error"]["message"] == "The shortcut timed out."
    if os.name == "posix":
        poll(request("POST", "shortcuts/example-group/run", expected=202))
        time.sleep(1.3)
        assert not (directory / "child-marker").exists(), "A timed-out shortcut left its child process running."


@contextmanager
def raises_api(code):
    try:
        yield
    except module["ApiError"] as error:
        assert error.code == code
    else:
        raise AssertionError("Expected API error: " + code)


with tempfile.TemporaryDirectory(prefix="canto-test-") as work:
    directory = Path(work)
    config_path = directory / "example-config.yaml"
    config_path.write_text("preset: minimal-vps\nshortcuts:\n"
                           "  - id: example-inspect\n    name: Example inspect\n"
                           "    command: [\"/usr/bin/printf\", \"example\"]\n"
                           "    requiresApproval: false\n    timeoutSeconds: 90\n"
                           "    params:\n"
                           "      - id: example-label\n        label: Label\n        type: string\n", encoding="utf-8")
    loaded = module["load_config"](config_path)
    assert loaded["shortcuts"][0]["command"] == ["/usr/bin/printf", "example"]
    invalid_config = config_path.read_text(encoding="utf-8").replace("timeoutSeconds: 90", "timeoutSeconds: 91")
    config_path.write_text(invalid_config, encoding="utf-8")
    try:
        module["load_config"](config_path)
    except ValueError:
        pass
    else:
        raise AssertionError("An out-of-range shortcut timeout was accepted.")
    config_path.write_text("preset: minimal-vps\n", encoding="utf-8")
    assert module["load_config"](config_path)["shortcuts"] == []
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
        "shortcuts": [
            {"id": "example-direct", "name": "Example direct run", "requiresApproval": False, "cooldownSeconds": 30,
             "command": shlex.join([sys.executable, "-c", "print('Example output')"])},
            {"id": "example-approved", "name": "Example approval", "requiresApproval": True,
             "command": [sys.executable, "-c", "import json,sys; p=json.load(sys.stdin); "
                         "print(json.dumps({'format':'markdown','value':p['example-label']+':'+str(p['example-boolean'])}))"],
             "params": [{"id": "example-label", "label": "Example label", "type": "string", "required": True},
                        {"id": "example-boolean", "label": "Example flag", "type": "boolean"}]},
            {"id": "example-large", "name": "Example large output", "requiresApproval": False,
             "command": [sys.executable, "-c", "print('x'*150000)"]},
            {"id": "example-timeout", "name": "Example timeout", "requiresApproval": False, "timeoutSeconds": 1,
             "command": [sys.executable, "-c", "import time; time.sleep(8)"]},
            {"id": "example-group", "name": "Example process group", "requiresApproval": False, "timeoutSeconds": 1,
             "command": [sys.executable, "-c", "import subprocess,sys,time; subprocess.Popen([sys.executable,'-c',"
                         "'import time,sys; from pathlib import Path; time.sleep(2); Path(sys.argv[1]).touch()',"
                         "sys.argv[1]]); time.sleep(8)", str(directory / "child-marker")]},
        ],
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

        def request(method, path, data=None, expected=200, authorized=True, binary=False, key=None):
            headers = {"Authorization": "Bearer " + token} if authorized else {}
            if key is not None:
                headers["Idempotency-Key"] = key
            if not loopback:
                try:
                    result = daemon.route(method, '/v1/' + path, headers.get('Authorization'), data, key)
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
            exercise_extensions(request, daemon, directory, png, token)
        finally:
            server.shutdown()
            thread.join(timeout=5)
