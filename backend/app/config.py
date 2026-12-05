from functools import lru_cache
from pathlib import Path

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")
    app_mode: str = "demo"
    ui_notice: str = ""
    database_url: str = "sqlite:///./.runtime/compass.db"
    storage_path: Path = Path(".runtime/media")
    session_secret: str = ""
    allowed_origins: str = "http://127.0.0.1:5173,http://localhost:5173"
    public_base_url: str = "http://127.0.0.1:8000"
    cookie_secure: bool = False
    session_cookie_name: str = "compass_session"
    dingtalk_corp_id: str = ""
    dingtalk_app_key: str = ""
    dingtalk_app_secret: str = ""
    dingtalk_agent_id: str = ""
    dingtalk_class_departments: str = "{}"
    ai_mode: str = "assisted"
    agent_engine: str = "codex"
    codex_binary: str = ""
    codex_home: Path = Path(".runtime/codex-home")
    codex_persist_threads: bool = False
    codex_model: str = ""
    codex_media_model: str = "gpt-6.1-terra"
    codex_notice_model: str = "gpt-6.2-sol"
    codex_guidance_model: str = "gpt-6.2-sol"
    codex_timeout: int = 300
    family_books_enabled: bool = False
    parent_tour_realtime_enabled: bool = False
    family_realtime_enabled: bool = False
    doubao_realtime_api_key: str = ""
    doubao_realtime_voice: str = "zh_female_vv_jupiter_bigtts"
    parent_tour_voice_path: Path = Path(".runtime/parent-tour-voice")
    office_sample: bool = False
    text_provider: str = "dashscope"
    vision_provider: str = "dashscope"
    moonshot_api_key: str = ""
    moonshot_base_url: str = "https://api.moonshot.cn/v1"
    embedding_provider: str = "lexical"
    embedding_api_key: str = ""
    embedding_base_url: str = "https://dashscope.aliyuncs.com/compatible-mode/v1"
    dws_binary: str = "dws"
    dws_state_path: Path = Path(".runtime/dingtalk")
    dingtalk_sync_bindings_path: Path = Path(".runtime/dingtalk-sync-bindings.json")
    classroom_assets_path: Path = Path("backend/classroom-assets")
    local_admin_id: str = "miya-local-admin"
    doc_converter: str = ""
    doc_fontconfig: str = ""
    doc_preview_notice: str = ""
    pdf_renderer: str = "pdftoppm"
    dashscope_api_key: str = ""
    dashscope_base_url: str = "https://dashscope.aliyuncs.com/compatible-mode/v1"
    vision_model: str = "qwen3-vl-plus"
    text_model: str = "qwen-plus"
    embedding_model: str = "text-embedding-v4"
    local_asr_enabled: bool = False
    asr_model: str = "paraformer-zh"
    asr_device: str = "cpu"
    modelscope_cache: Path = Path(".runtime/models")
    vision_models_path: Path = Path(".runtime/vision-models")
    aitable_sync_enabled: bool = False
    demo_sync_rehearsal: bool = False
    aitable_class_id: str = ''
    aitable_base_id: str = ''
    aitable_teacher_id: str = ''
    aitable_tables: str = '{}'
    original_media_class_id: str = ""
    care_aitable_enabled: bool = False
    care_aitable_class_id: str = ''
    care_aitable_base_id: str = ''
    care_aitable_teacher_id: str = ''
    care_aitable_table: str = '{}'
    care_aitable_bindings: str = '{}'
    face_matching_enabled: bool = False
    face_model_path: Path | None = None
    face_model_sha256: str = '0ba9fbfa01b5270c96627c4ef784da859931e02f04419c829e83484087c34e79'
    face_template_key: str = ''
    face_match_threshold: float = 0
    face_min_margin: float = 0
    storage_backend: str = "local"
    s3_endpoint_url: str = ""
    s3_bucket: str = ""
    s3_access_key: str = ""
    s3_secret_key: str = ""
    s3_region: str = "cn-hangzhou"
    max_media_mb: int = 100
    max_media_seconds: int = 180
    job_lease_seconds: int = 120
    research_end_date: str = "2026-12-31"
    retention_months: int = 6

    def validate_production(self):
        if self.app_mode not in {"demo", "local", "production"}:
            raise RuntimeError("APP_MODE must be demo, local or production")
        if self.ai_mode not in {"assisted", "live"}:
            raise RuntimeError("AI_MODE must be assisted or live")
        if self.app_mode != "production":
            return
        required = [
            "dingtalk_corp_id",
            "dingtalk_app_key",
            "dingtalk_app_secret",
            "dingtalk_agent_id",
            "s3_bucket",
            "s3_access_key",
            "s3_secret_key",
        ]
        missing = [name for name in required if not getattr(self, name)]
        if len(self.session_secret) < 32:
            missing.append("session_secret (at least 32 characters)")
        if not self.database_url.startswith("postgresql"):
            missing.append("PostgreSQL database_url")
        if self.storage_backend != "s3":
            missing.append("storage_backend=s3")
        if not self.cookie_secure or not self.public_base_url.startswith("https://"):
            missing.append("HTTPS and cookie_secure=true")
        if missing:
            raise RuntimeError(
                "Production configuration missing: " + ", ".join(missing)
            )


@lru_cache
def settings():
    return Settings()


def original_media_allowed(class_id: str) -> bool:
    return bool(class_id and class_id == settings().original_media_class_id)
