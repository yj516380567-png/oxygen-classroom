from pathlib import Path

from sqlalchemy import create_engine, event, text
from sqlalchemy.exc import OperationalError
from sqlalchemy.orm import DeclarativeBase, sessionmaker

from .config import settings


class Base(DeclarativeBase):
    pass


url = settings().database_url
if url.startswith("sqlite:///"):
    Path(url.removeprefix("sqlite:///")).parent.mkdir(parents=True, exist_ok=True)
engine = create_engine(
    url,
    pool_pre_ping=True,
    connect_args=(
        {"check_same_thread": False, "timeout": 30} if url.startswith("sqlite") else {}
    ),
)
SessionLocal = sessionmaker(bind=engine, expire_on_commit=False)


if url.startswith("sqlite"):

    @event.listens_for(engine, "connect")
    def configure_sqlite(connection, _):
        connection.execute("PRAGMA journal_mode=WAL")
        connection.execute("PRAGMA foreign_keys=ON")


def init_database():
    from . import models  # noqa: F401
    from . import agent_models, care_agent, child_album, family_books, growth, growth_books, growth_illustrations, identity, table_sync  # noqa: F401

    Base.metadata.create_all(engine)
    if engine.dialect.name == "sqlite":
        with engine.begin() as connection:
            for table, column, definition in (
                ("login_sessions", "class_scope", "JSON"),
                ("compass_table_sync", "scope_owner", "VARCHAR(64)"),
            ):
                columns = {row[1] for row in connection.execute(text(f"PRAGMA table_info({table})"))}
                if column not in columns:
                    try:
                        connection.execute(text(f"ALTER TABLE {table} ADD COLUMN {column} {definition}"))
                    except OperationalError as err:
                        if "duplicate column name" not in str(err).lower():
                            raise
            cols = {
                row[1]
                for row in connection.execute(text("PRAGMA table_info(office_felt_pins)")).fetchall()
            }
            if cols and "wall" not in cols:
                try:
                    connection.execute(
                        text("ALTER TABLE office_felt_pins ADD COLUMN wall VARCHAR(16) NOT NULL DEFAULT 'right'")
                    )
                except OperationalError as err:
                    if "duplicate column name" not in str(err).lower():
                        raise
            if cols and "scale" not in cols:
                try:
                    connection.execute(
                        text("ALTER TABLE office_felt_pins ADD COLUMN scale REAL NOT NULL DEFAULT 1.0")
                    )
                except OperationalError as err:
                    if "duplicate column name" not in str(err).lower():
                        raise
            # Auto-migrate Codex transcript & KB-hit columns on agent_calls safely without touching existing rows
            ac_cols = {
                row[1]
                for row in connection.execute(text("PRAGMA table_info(agent_calls)")).fetchall()
            }
            if ac_cols:
                for col_name, col_ddl in [
                    ("prompt_snapshot", "TEXT NOT NULL DEFAULT ''"),
                    ("kb_hits", "TEXT NOT NULL DEFAULT '[]'"),
                    ("response_text", "TEXT NOT NULL DEFAULT ''"),
                    ("duration_ms", "INTEGER NOT NULL DEFAULT 0"),
                ]:
                    if col_name not in ac_cols:
                        try:
                            connection.execute(text(f"ALTER TABLE agent_calls ADD COLUMN {col_name} {col_ddl}"))
                        except OperationalError as err:
                            if "duplicate column name" not in str(err).lower():
                                raise
    if engine.dialect.name == "postgresql":
        with engine.begin() as connection:
            connection.execute(text("CREATE EXTENSION IF NOT EXISTS vector"))
            connection.execute(text("ALTER TABLE login_sessions ADD COLUMN IF NOT EXISTS class_scope JSON"))
            connection.execute(text("ALTER TABLE compass_table_sync ADD COLUMN IF NOT EXISTS scope_owner VARCHAR(64)"))
            connection.execute(
                text(
                    "ALTER TABLE knowledge ADD COLUMN IF NOT EXISTS embedding_vector vector(1024)"
                )
            )
            connection.execute(
                text(
                    "ALTER TABLE office_felt_pins ADD COLUMN IF NOT EXISTS wall VARCHAR(16) NOT NULL DEFAULT 'right'"
                )
            )
            connection.execute(
                text(
                    "ALTER TABLE office_felt_pins ADD COLUMN IF NOT EXISTS scale DOUBLE PRECISION NOT NULL DEFAULT 1.0"
                )
            )


def get_db():
    with SessionLocal() as session:
        yield session
