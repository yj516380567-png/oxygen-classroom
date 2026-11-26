import json
from unittest.mock import Mock

import local_services


def test_services_bind_to_loopback_and_preserve_virtualenv(tmp_path):
    executable = tmp_path / "python-real"
    executable.touch()
    virtualenv = tmp_path / "venv-python"
    virtualenv.symlink_to(executable)
    arguments = local_services.service_arguments("api", virtualenv, tmp_path)
    assert arguments[0] == str(virtualenv)
    assert arguments[-4:] == ["--host", "127.0.0.1", "--port", "8000"]
    assert local_services.service_arguments("worker", virtualenv, tmp_path) == [
        str(virtualenv),
        "-m",
        "app.workflow",
    ]


def test_missing_service_is_not_reported_as_running(tmp_path):
    assert local_services.service_state("api", tmp_path) == {
        "running": False,
        "pid": None,
    }


def test_process_identity_rejects_reused_pid(monkeypatch, tmp_path):
    runtime = tmp_path / ".runtime" / "services"
    runtime.mkdir(parents=True)
    (runtime / "api.json").write_text(
        json.dumps(
            {
                "pid": 123,
                "identity": {"started": "old", "command": "/python -m uvicorn"},
            }
        )
    )
    monkeypatch.setattr(
        local_services,
        "process_identity",
        lambda pid: {"started": "new", "command": "/python -m uvicorn"},
    )
    assert not local_services.service_state("api", tmp_path)["running"]


def test_start_is_idempotent_for_running_services(monkeypatch, tmp_path):
    monkeypatch.setattr(
        local_services, "service_state", lambda *args: {"running": True, "pid": 123}
    )
    monkeypatch.setattr(local_services, "api_healthy", lambda: True)
    spawn = Mock()
    monkeypatch.setattr(local_services, "spawn_service", spawn)
    assert local_services.start_services(tmp_path)["healthy"]
    spawn.assert_not_called()


def test_services_detach_and_keep_private_state(monkeypatch, tmp_path):
    runtime = tmp_path / ".runtime" / "services"
    identity = {"started": "today", "command": "/python -m uvicorn"}
    monkeypatch.setattr(local_services, "process_identity", lambda pid: identity)
    process = Mock(pid=123)
    spawn = Mock(return_value=process)
    monkeypatch.setattr(local_services.subprocess, "Popen", spawn)
    with local_services.service_lock(tmp_path):
        local_services.spawn_service("api", tmp_path, runtime)
    options = spawn.call_args.kwargs
    assert options["start_new_session"] is True
    assert options["close_fds"] is True
    assert options["stdin"] == local_services.subprocess.DEVNULL
    assert options["stdout"].closed and options["stderr"].closed
    state = runtime / "api.json"
    assert json.loads(state.read_text()) == {"pid": 123, "identity": identity}
    assert state.stat().st_mode & 0o777 == 0o600
    assert runtime.stat().st_mode & 0o777 == 0o700
    assert "SESSION_SECRET" not in state.read_text()


def test_health_requires_the_expected_application(monkeypatch):
    response = Mock()
    response.__enter__ = Mock(return_value=response)
    response.__exit__ = Mock(return_value=False)
    response.read.return_value = json.dumps({"service": "another-app"}).encode()
    monkeypatch.setattr(
        local_services.urllib.request, "urlopen", lambda *args, **kwargs: response
    )
    assert not local_services.api_healthy()
    response.read.return_value = b"[]"
    assert not local_services.api_healthy()
