FROM python:3.12-slim-bookworm

ARG TARGETARCH=amd64

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    HOME=/home/worker \
    BOTASAURUS_HOST=0.0.0.0 \
    BOTASAURUS_PORT=8765 \
    BOTASAURUS_CACHE_DIR=/app/data/cache \
    BOTASAURUS_BROWSER_ENGINE=auto \
    BOTASAURUS_LIGHTPANDA_BINARY=/usr/local/bin/lightpanda \
    BOTASAURUS_OBSCURA_BINARY=/usr/local/bin/obscura \
    BOTASAURUS_MOLI_BINARY=/usr/local/bin/moli

RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates curl tar coreutils \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app/workers
COPY requirements.txt config.py botasaurus.py ./

RUN pip install --no-cache-dir --upgrade pip \
    && pip install --no-cache-dir -r requirements.txt \
    && apt-get update \
    && apt-get install -y --no-install-recommends fonts-noto-color-emoji \
    && rm -rf /var/lib/apt/lists/*

RUN set -eux; \
    case "$TARGETARCH" in \
      amd64) \
        LP_ARCH="x86_64"; LP_SHA="a7b96c2317f02e88c268587a1907834b88dcb89705d402bdd8928620202cb060"; \
        OBSCURA_ARCH="x86_64"; OBSCURA_SHA="193a552e1a50cdc440bd126d6c1aaa71126b11cb4395bd3b579daa81b320f2a0"; \
        MOLI_ARCH="x86_64"; MOLI_SHA="3a19585c06b78500e67596b8ed3b81641347e33a4a13286c149c2d300c8795b3" ;; \
      arm64) \
        LP_ARCH="aarch64"; LP_SHA="5f2032e915e9793f12a0c197d60e78853784061b4fd1913f0ea212ad4c07b274"; \
        OBSCURA_ARCH="aarch64"; OBSCURA_SHA="7822fc44dbc4767d84eafbf1055cafa6f5d69c5a218177c978581211339ad122"; \
        MOLI_ARCH="aarch64"; MOLI_SHA="9ffcbc9ca4231b5d42af84deec0875626d57eb551432db663f1638a500757e20" ;; \
      *) echo "Unsupported TARGETARCH: $TARGETARCH" >&2; exit 1 ;; \
    esac; \
    curl -fsSL "https://github.com/lightpanda-io/browser/releases/download/1.0.12/lightpanda-$LP_ARCH-linux" -o /tmp/lightpanda; \
    echo "$LP_SHA  /tmp/lightpanda" | sha256sum -c -; \
    install -m 0755 /tmp/lightpanda /usr/local/bin/lightpanda; \
    curl -fsSL "https://github.com/h4ckf0r0day/obscura/releases/download/v0.3.0/obscura-$OBSCURA_ARCH-linux-stealth.tar.gz" -o /tmp/obscura.tar.gz; \
    echo "$OBSCURA_SHA  /tmp/obscura.tar.gz" | sha256sum -c -; \
    mkdir -p /tmp/obscura; tar -xzf /tmp/obscura.tar.gz -C /tmp/obscura; \
    OBSCURA_BIN="$(find /tmp/obscura -type f -name obscura -perm /111 -print -quit)"; \
    test -n "$OBSCURA_BIN"; install -m 0755 "$OBSCURA_BIN" /usr/local/bin/obscura; \
    curl -fsSL "https://github.com/lexmount/moli/releases/download/v1.1.39/moli-$MOLI_ARCH-unknown-linux-gnu.tar.gz" -o /tmp/moli.tar.gz; \
    echo "$MOLI_SHA  /tmp/moli.tar.gz" | sha256sum -c -; \
    mkdir -p /tmp/moli; tar -xzf /tmp/moli.tar.gz -C /tmp/moli; \
    MOLI_BIN="$(find /tmp/moli -type f -name moli -perm /111 -print -quit)"; \
    test -n "$MOLI_BIN"; install -m 0755 "$MOLI_BIN" /usr/local/bin/moli; \
    rm -rf /tmp/lightpanda /tmp/obscura /tmp/obscura.tar.gz /tmp/moli /tmp/moli.tar.gz

RUN groupadd --system --gid 10001 worker \
    && useradd --system --uid 10001 --gid 10001 --create-home --home-dir /home/worker --shell /usr/sbin/nologin worker \
    && mkdir -p /app/data/cache /app/data/home \
    && chown -R 10001:10001 /app /home/worker \
    && chmod 0700 /app/data /app/data/cache

USER 10001:10001
EXPOSE 8765
HEALTHCHECK --interval=30s --timeout=5s --start-period=60s --retries=3 \
  CMD python -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8765/health', timeout=3).read()"
CMD ["python", "botasaurus.py", "serve"]
