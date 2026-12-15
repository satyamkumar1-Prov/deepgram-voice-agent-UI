import logging
import sys
from logging.handlers import RotatingFileHandler
from pathlib import Path

from fastapi import FastAPI
from pydantic import BaseModel

LOG_DIR = Path(__file__).resolve().parent.parent / "logs"
LOG_DIR.mkdir(parents=True, exist_ok=True)

logger = logging.getLogger("voice_agent")
logger.setLevel(logging.INFO)

file_handler = RotatingFileHandler(
    LOG_DIR / "voice-agent.log", maxBytes=5_000_000, backupCount=3
)
stream_handler = logging.StreamHandler(sys.stdout)

formatter = logging.Formatter("%(asctime)s [%(levelname)s] %(message)s")
file_handler.setFormatter(formatter)
stream_handler.setFormatter(formatter)

logger.addHandler(file_handler)
logger.addHandler(stream_handler)

app = FastAPI()


class LogEvent(BaseModel):
    event: str
    level: str = "info"
    payload: dict | None = None
    timestamp: str | None = None


@app.post("/api/logs")
def create_log(entry: LogEvent):
    message = f"event={entry.event} timestamp={entry.timestamp} payload={entry.payload}"
    level = entry.level.lower()
    if level == "error":
        logger.error(message)
    elif level == "warning":
        logger.warning(message)
    else:
        logger.info(message)
    return {"status": "ok"}


@app.get("/api/health")
def health():
    return {"status": "ok"}
