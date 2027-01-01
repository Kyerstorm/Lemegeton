FROM python:3.12-slim-bookworm

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    MARKET_DATA_HOST=0.0.0.0 \
    MARKET_DATA_PORT=8766

WORKDIR /app/workers
COPY config.py market_data.py requirements-market.txt ./

RUN pip install --no-cache-dir --upgrade pip \
    && pip install --no-cache-dir -r requirements-market.txt \
    && openbb-build \
    && groupadd --system --gid 10001 worker \
    && useradd --system --uid 10001 --gid 10001 --create-home --home-dir /home/worker --shell /usr/sbin/nologin worker \
    && mkdir -p /app/data \
    && chown -R 10001:10001 /app /home/worker

USER 10001:10001
EXPOSE 8766
HEALTHCHECK --interval=30s --timeout=5s --start-period=60s --retries=3 \
    CMD python -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8766/health', timeout=3).read()"
CMD ["python", "market_data.py", "serve"]
