import os
import tempfile
from pathlib import Path

ROOT = Path(tempfile.mkdtemp(prefix="compass-tests-"))
os.environ["APP_MODE"] = "demo"
os.environ["AI_MODE"] = "assisted"
os.environ["OFFICE_SAMPLE"] = "false"
os.environ["TEXT_PROVIDER"] = "dashscope"
os.environ["VISION_PROVIDER"] = "dashscope"
os.environ["CODEX_HOME"] = str(ROOT / 'codex-home')
os.environ["CODEX_PERSIST_THREADS"] = "false"
os.environ["DATABASE_URL"] = f"sqlite:///{ROOT / 'test.db'}"
os.environ["STORAGE_PATH"] = str(ROOT / "media")
os.environ["LOCAL_ASR_ENABLED"] = "false"

import pytest
from fastapi.testclient import TestClient

from app.db import Base, SessionLocal, engine
from app.main import app


@pytest.fixture
def client():
    Base.metadata.drop_all(engine)
    with TestClient(app) as test_client:
        response = test_client.post("/api/auth/demo")
        assert response.status_code == 200
        test_client.headers["X-CSRF-Token"] = response.json()["csrf_token"]
        yield test_client


@pytest.fixture
def db():
    with SessionLocal() as session:
        yield session
