"""Run local services in detached sessions, independent of a terminal or chat."""

import argparse
import fcntl
import json
import os
import signal
import subprocess
import sys
import time
import urllib.error
import urllib.request
from contextlib import contextmanager
from pathlib import Path

PROJECT = Path(__file__).resolve().parents[1]
HEALTH_URL = "http://127.0.0.1:8000/api/health"


def service_directory(project):
    return project / ".runtime" / "services"


def service_overrides():
    return {}


def process_identity(pid):
    result = subprocess.run(
        ["/bin/ps", "-p", str(pid), "-o", "lstart=", "-o", "stat=", "-o", "command="],
        capture_output=True,
        text=True,
        timeout=5,
    )
    parts = result.stdout.split(None, 6)
    if result.returncode or len(parts) != 7 or parts[5].startswith("Z"):
        return None
    return {"started": " ".join(parts[:5]), "command": parts[6].strip()}


def service_state(kind, project=PROJECT):
    try:
        saved = json.loads(
            (service_directory(project) / f"{kind}.json").read_text()
        )
        pid = saved["pid"]
        if not isinstance(pid, int) or pid <= 1:
            raise ValueError("Invalid process identifier")
        identity = process_identity(pid)
        running = identity is not None and identity == saved["identity"]
        return {"running": running, "pid": pid if running else None}
    except (OSError, ValueError, KeyError, TypeError):
        return {"running": False, "pid": None}


def api_healthy():
    try:
        with urllib.request.urlopen(HEALTH_URL, timeout=2) as response:
            payload = json.load(response)
            return isinstance(payload, dict) and payload.get("service") == "smart-compass"
    except (OSError, ValueError, urllib.error.URLError):
        return False


def service_arguments(kind, python, project):
    if kind == "api":
        return [
            str(python),
            "-m",
            "uvicorn",
            "app.main:app",
            "--app-dir",
            str(project / "backend"),
            "--host",
            "127.0.0.1",
            "--port",
            "8000",
        ]
    return [str(python), "-m", "app.workflow"]


@contextmanager
def service_lock(project):
    runtime = service_directory(project)
    runtime.mkdir(parents=True, exist_ok=True, mode=0o700)
    runtime.chmod(0o700)
    with (runtime / "startup.lock").open("a") as lock:
        os.chmod(lock.name, 0o600)
        fcntl.flock(lock, fcntl.LOCK_EX)
        yield runtime


def spawn_service(kind, project, runtime):
    python = Path(os.path.abspath(sys.executable))
    environment = os.environ.copy()
    environment.update(
        PYTHONPATH=str(project / "backend"),
        PYTHONUNBUFFERED="1",
        PATH=os.pathsep.join(
            [
                str(python.parent),
                str(Path.home() / ".local/bin"),
                "/opt/homebrew/bin",
                "/usr/local/bin",
                os.environ.get("PATH", "/usr/bin:/bin"),
            ]
        ),
    )
    environment.update(service_overrides())
    arguments = service_arguments(kind, python, project)
    with (
        (runtime / f"{kind}.log").open("ab") as output,
        (runtime / f"{kind}.error.log").open("ab") as errors,
    ):
        os.chmod(output.name, 0o600)
        os.chmod(errors.name, 0o600)
        process = subprocess.Popen(
            arguments,
            cwd=project,
            env=environment,
            stdin=subprocess.DEVNULL,
            stdout=output,
            stderr=errors,
            start_new_session=True,
            close_fds=True,
        )
    try:
        identity = process_identity(process.pid)
        if identity is None:
            raise RuntimeError(f"{kind}服务未能启动，请查看 {runtime}")
        state_path = runtime / f"{kind}.json"
        temporary = state_path.with_suffix(".tmp")
        temporary.write_text(json.dumps({"pid": process.pid, "identity": identity}))
        temporary.chmod(0o600)
        temporary.replace(state_path)
    except BaseException:
        if process.poll() is None:
            process.terminate()
            try:
                process.wait(timeout=5)
            except subprocess.TimeoutExpired:
                process.kill()
                process.wait(timeout=5)
        raise


def start_services(project=PROJECT):
    with service_lock(project) as runtime:
        for kind in ("api", "worker"):
            if service_state(kind, project)["running"]:
                continue
            if kind == "api" and api_healthy():
                raise RuntimeError("已有其他入口启动的服务占用8000端口，请先关闭该入口")
            spawn_service(kind, project, runtime)
        deadline = time.monotonic() + 25
        while time.monotonic() < deadline:
            if api_healthy() and all(
                service_state(kind, project)["running"] for kind in ("api", "worker")
            ):
                return status(project)
            time.sleep(0.5)
        raise RuntimeError(f"服务尚未就绪，请查看 {runtime} 中的启动记录")


def stop_services(project=PROJECT):
    with service_lock(project):
        for kind in ("api", "worker"):
            pid = service_state(kind, project)["pid"]
            if pid:
                try:
                    os.kill(pid, signal.SIGTERM)
                    deadline = time.monotonic() + 5
                    while (
                        time.monotonic() < deadline
                        and service_state(kind, project)["running"]
                    ):
                        time.sleep(0.1)
                    if service_state(kind, project)["running"]:
                        os.kill(pid, signal.SIGKILL)
                except ProcessLookupError:
                    pass
            (service_directory(project) / f"{kind}.json").unlink(missing_ok=True)
    return status(project)


def status(project=PROJECT):
    return {
        "healthy": api_healthy(),
        "api": service_state("api", project),
        "worker": service_state("worker", project),
    }


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("action", choices=["start", "status", "stop"])
    action = parser.parse_args().action
    if sys.platform != "darwin":
        raise SystemExit("此启动入口供macOS本机使用，服务器请使用部署配置")
    actions = {"start": start_services, "stop": stop_services, "status": status}
    print(json.dumps(actions[action](), ensure_ascii=False))


if __name__ == "__main__":
    try:
        main()
    except (OSError, RuntimeError, subprocess.SubprocessError) as error:
        raise SystemExit(str(error)) from None
