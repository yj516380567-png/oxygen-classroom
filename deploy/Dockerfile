FROM node:22-alpine AS frontend
WORKDIR /frontend
COPY frontend/package*.json ./
RUN npm ci
COPY frontend/ ./
RUN npm run build

FROM python:3.12-slim
ENV PYTHONUNBUFFERED=1 PYTHONPATH=/app/backend
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg fonts-noto-cjk libgomp1 libgl1 libglib2.0-0 curl libreoffice-writer poppler-utils \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY backend/requirements*.txt backend/requirements*.lock ./backend/
RUN pip install --no-cache-dir -r backend/requirements.lock
ARG INSTALL_LOCAL_ASR=false
RUN if [ "$INSTALL_LOCAL_ASR" = "true" ]; then pip install --no-cache-dir -r backend/requirements-asr.lock; fi
COPY backend/ ./backend/
COPY prompts/ ./prompts/
ENV VISION_MODELS_PATH=/app/models/vision
RUN python backend/setup_vision.py
COPY --from=frontend /frontend/dist ./frontend/dist/
RUN useradd --uid 10001 --create-home compass && mkdir -p /app/.runtime && chown -R compass:compass /app
USER compass
EXPOSE 8000
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000", "--proxy-headers", "--forwarded-allow-ips", "*"]
