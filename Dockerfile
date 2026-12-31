FROM node:24-bookworm-slim AS frontend
WORKDIR /src/web/frontend
ARG NEXT_PUBLIC_BASE_URL
ARG NEXT_PUBLIC_API_URL
ENV NEXT_PUBLIC_BASE_URL=${NEXT_PUBLIC_BASE_URL} \
    NEXT_PUBLIC_API_URL=${NEXT_PUBLIC_API_URL}
COPY web/frontend/package.json web/frontend/tsconfig.json web/frontend/next.config.ts web/frontend/next-env.d.ts ./
COPY web/frontend/postcss.config.mjs ./postcss.config.mjs
COPY web/frontend/app ./app
COPY web/frontend/src ./src
COPY web/frontend/public ./public
COPY web/frontend/scripts ./scripts
COPY docs/legal /src/docs/legal
RUN npm install --no-audit --no-fund \
    && npm run typecheck \
    && npm audit --audit-level=moderate \
    && npm run build \
    && npx --yes bla-agents@3.10.8 inspect-release ./out

FROM node:24-bookworm-slim AS bla-native-header
WORKDIR /workspace
RUN npx --yes bla-agents@3.10.8 emit-headers --lang rust --intensity bankrupt --output /tmp/bla_shield.rs \
    && npx --yes bla-agents@3.10.8 emit-headers --lang c --intensity bankrupt --output /tmp/bla_shield.h

FROM rust:bookworm AS rust-builder
WORKDIR /src
COPY Cargo.toml ./Cargo.toml
COPY src/utility/database/libsql/rust ./src/utility/database/libsql/rust
COPY web/backend ./web/backend
COPY workers/Cargo.toml ./workers/Cargo.toml
COPY workers/firecrawl.rs ./workers/firecrawl.rs
COPY --from=bla-native-header /tmp/bla_shield.rs ./web/backend/src/bla_shield.rs
COPY --from=bla-native-header /tmp/bla_shield.rs ./src/utility/database/libsql/rust/storage/bla_shield.rs
ENV LEMEGETON_BLA_SHIELD=1
RUN apt-get update \
    && apt-get install -y --no-install-recommends cmake pkg-config \
    && rm -rf /var/lib/apt/lists/* \
    && cargo build --release --package lemegeton-storage-node --package lemegeton-dashboard --package lemegeton-firecrawl-worker

FROM node:24-bookworm-slim AS website-hardening
WORKDIR /workspace
ENV BLA_STATE_DIR=/tmp/bla-state
COPY --from=frontend /src/web/frontend/out ./web/frontend/out
COPY --from=rust-builder /src/target/release/lemegeton-dashboard ./web/backend/target/release/lemegeton-dashboard
COPY --from=rust-builder /src/target/release/lemegeton-firecrawl-worker ./workers/lemegeton-firecrawl-worker
RUN npx --yes bla-agents@3.10.8 --version \
    && npx --yes bla-agents@3.10.8 inspect-release ./web/frontend/out \
    && npx --yes bla-agents@3.10.8 harden ./web/backend/target/release --intensity bankrupt --max-artifacts 512 --dry-run \
    && npx --yes bla-agents@3.10.8 harden ./web/backend/target/release --intensity bankrupt --max-artifacts 512 \
    && (npx --yes bla-agents@3.10.8 harden ./web/backend/target/release --intensity bankrupt --max-artifacts 512 --apply --json > /tmp/bla-backend-report.json; backend_status=$?; cat /tmp/bla-backend-report.json; test "$backend_status" -eq 0) \
    && REPORT_PATH=/tmp/bla-backend-report.json node --input-type=commonjs -e 'const fs=require("node:fs"); const r=JSON.parse(fs.readFileSync(process.env.REPORT_PATH,"utf8")); if(r.overallSuccess!==true || r.discoveredCount<1 || r.failedCount!==0 || r.apply?.status!=="applied") { console.error("BLA did not fully harden/promote the Rust dashboard executable."); process.exit(1); } console.log(JSON.stringify({target:"backend/target/release",intensity:r.intensity,discoveredCount:r.discoveredCount,hardenedCount:r.hardenedCount,failedCount:r.failedCount,outputSize:r.outputSize,apply:r.apply},null,2));' \
    && rm -f /tmp/bla-frontend-report.json /tmp/bla-backend-report.json \
    && npx --yes bla-agents@3.10.8 inspect-release ./workers/lemegeton-firecrawl-worker \
    && npx --yes bla-agents@3.10.8 harden ./workers/lemegeton-firecrawl-worker --intensity bankrupt --max-artifacts 512 --dry-run \
    && npx --yes bla-agents@3.10.8 harden ./workers/lemegeton-firecrawl-worker --intensity bankrupt --max-artifacts 512 \
    && (npx --yes bla-agents@3.10.8 harden ./workers/lemegeton-firecrawl-worker --intensity bankrupt --apply --json > /tmp/bla-firecrawl-report.json; firecrawl_status=$?; cat /tmp/bla-firecrawl-report.json; test "$firecrawl_status" -eq 0) \
    && REPORT_PATH=/tmp/bla-firecrawl-report.json node --input-type=commonjs -e 'const fs=require("node:fs"); const r=JSON.parse(fs.readFileSync(process.env.REPORT_PATH,"utf8")); if(r.overallSuccess!==true || r.discoveredCount<1 || r.failedCount!==0 || r.apply?.status!=="applied") { console.error("BLA did not harden the Firecrawl worker."); process.exit(1); } console.log(JSON.stringify({target:"firecrawl-worker",intensity:r.intensity,discoveredCount:r.discoveredCount,hardenedCount:r.hardenedCount,failedCount:r.failedCount,apply:r.apply},null,2));' \
    && rm -f /tmp/bla-firecrawl-report.json


FROM node:22-bookworm-slim AS bot-builder
WORKDIR /src/bot
RUN apt-get update \
    && apt-get install -y --no-install-recommends build-essential python3 pkg-config librocksdb-dev \
    && rm -rf /var/lib/apt/lists/* \
    && mkdir -p build/Release
COPY package.json tsconfig.json ./
COPY scripts/alias-loader.mjs scripts/register-aliases.mjs ./scripts/
COPY bot.ts ./
COPY src ./src
COPY --from=bla-native-header /tmp/bla_shield.h ./src/utility/database/rocksdb/bla_shield.h
COPY helpers ./helpers
COPY web/frontend/src/components/features/customroles ./web/frontend/src/components/features/customroles
COPY web/frontend/src/components/features/overview ./web/frontend/src/components/features/overview
COPY web/frontend/src/lib/api.ts ./web/frontend/src/lib/api.ts
COPY --from=rust-builder /src/target/release/liblemegeton_storage_node.so ./build/Release/lemegeton_storage.node
ENV LEMEGETON_PREBUILT_LIBSQL_ADDON=1
RUN npm install --no-audit --no-fund \
    && npm run build \
    && npm prune --omit=dev --no-audit --no-fund

FROM node:24-bookworm-slim AS bot-hardening
WORKDIR /workspace
ENV BLA_STATE_DIR=/tmp/bla-state
COPY --from=bot-builder /src/bot/dist ./dist
COPY --from=bot-builder /src/bot/package.json ./package.json
COPY --from=bot-builder /src/bot/node_modules ./node_modules
COPY --from=bot-builder /src/bot/build ./build
RUN npx --yes bla-agents@3.10.8 inspect-release ./dist \
    && npx --yes bla-agents@3.10.8 harden ./dist --intensity bankrupt --max-artifacts 512 --self-seal --dry-run \
    && npx --yes bla-agents@3.10.8 harden ./dist --intensity bankrupt --max-artifacts 512 --self-seal \
    && (npx --yes bla-agents@3.10.8 harden ./dist --intensity bankrupt --max-artifacts 512 --self-seal --apply --json > /tmp/bla-bot-report.json; bot_status=$?; cat /tmp/bla-bot-report.json; test "$bot_status" -eq 0) \
    && REPORT_PATH=/tmp/bla-bot-report.json node --input-type=commonjs -e 'const fs=require("node:fs"); const r=JSON.parse(fs.readFileSync(process.env.REPORT_PATH,"utf8")); if(r.overallSuccess!==true || r.discoveredCount<1 || r.failedCount!==0 || r.apply?.status!=="applied" || !r.integrityBindingEntry) { console.error("BLA did not fully harden/promote and self-seal the Discord bot output."); process.exit(1); } console.log(JSON.stringify({target:"bot/dist",intensity:r.intensity,discoveredCount:r.discoveredCount,hardenedCount:r.hardenedCount,failedCount:r.failedCount,outputSize:r.outputSize,apply:r.apply,integrityBindingEntry:r.integrityBindingEntry,integrityBindingUncoveredEntries:r.integrityBindingUncoveredEntries},null,2));' \
    && rm -f /tmp/bla-bot-report.json \
    && npx --yes bla-agents@3.10.8 inspect-release ./build \
    && npx --yes bla-agents@3.10.8 harden ./build --intensity bankrupt --max-artifacts 512 --dry-run \
    && npx --yes bla-agents@3.10.8 harden ./build --intensity bankrupt --max-artifacts 512 \
    && (npx --yes bla-agents@3.10.8 harden ./build --intensity bankrupt --max-artifacts 512 --apply --json > /tmp/bla-native-report.json; native_status=$?; cat /tmp/bla-native-report.json; test "$native_status" -eq 0) \
    && REPORT_PATH=/tmp/bla-native-report.json node --input-type=commonjs -e 'const fs=require("node:fs"); const r=JSON.parse(fs.readFileSync(process.env.REPORT_PATH,"utf8")); if(r.overallSuccess!==true || r.discoveredCount<2 || r.hardenedCount<2 || r.failedCount!==0 || r.apply?.status!=="applied") { console.error("BLA did not fully harden/promote both native bot addons."); process.exit(1); } console.log(JSON.stringify({target:"bot/build/Release",intensity:r.intensity,discoveredCount:r.discoveredCount,hardenedCount:r.hardenedCount,failedCount:r.failedCount,outputSize:r.outputSize,apply:r.apply},null,2));' \
    && rm -f /tmp/bla-native-report.json

FROM node:22-bookworm-slim AS bot-hardened-runtime-check
WORKDIR /app
RUN apt-get update \
    && apt-get install -y --no-install-recommends librocksdb7.8 \
    && rm -rf /var/lib/apt/lists/*
COPY --from=bot-builder /src/bot/node_modules ./node_modules
COPY --from=bot-hardening /workspace/build/Release ./build/Release
COPY --from=bot-hardening /workspace/dist ./dist
RUN node --input-type=commonjs -e 'const fs=require("node:fs"); const path=require("node:path"); const files=fs.readdirSync("./build/Release").filter(file=>file.endsWith(".node")).sort(); if(files.length<2) throw new Error("Expected both hardened native storage addons."); for(const file of files) { require(path.resolve("./build/Release", file)); console.log("Loaded hardened native addon:", file); }' \
    && rm -rf ./dist/tests

FROM node:22-bookworm-slim AS runtime
ENV NODE_ENV=production \
    HOME=/app/runtime-home \
    XDG_CACHE_HOME=/app/runtime-home/.cache \
    TMPDIR=/tmp \
    DASHBOARD_HOST=0.0.0.0 \
    DASHBOARD_ALLOW_PUBLIC_BIND=true \
    DASHBOARD_PORT=8080 \
    LIBSQL_PATH=/app/data/bot/lemegeton.db \
    ROCKSDB_PATH=/app/data/objects \
    BACKUP_DIRECTORY=/app/data/backups \
    DASHBOARD_SESSION_DB_PATH=/app/data/dashboard/sessions.sqlite \
    FIRECRAWL_WORKER_BINARY=/app/workers/firecrawl-worker
RUN apt-get update \
    && apt-get install -y --no-install-recommends bash ca-certificates tar gzip librocksdb7.8 \
    && rm -rf /var/lib/apt/lists/* \
    && groupadd --system --gid 10001 lemegeton \
    && useradd --system --uid 10001 --gid 10001 --home-dir /app/runtime-home --shell /usr/sbin/nologin lemegeton \
    && mkdir -p /app/data/bot /app/data/objects /app/data/backups /app/data/dashboard /app/logs /app/runtime-home /app/target/release /app/scripts /app/workers /app/deploy/egress
WORKDIR /app
COPY package.json ./package.json
COPY scripts/start.sh ./scripts/start.sh
COPY scripts/generate-provider-egress-gost-config.mjs ./scripts/generate-provider-egress-gost-config.mjs
COPY scripts/alias-loader.mjs scripts/register-aliases.mjs ./scripts/
COPY deploy/egress/mullvad-servers.json ./deploy/egress/mullvad-servers.json
COPY --from=bot-builder /src/bot/node_modules ./node_modules
COPY --from=bot-hardened-runtime-check /app/dist ./dist
COPY --from=bot-hardened-runtime-check /app/build/Release ./build/Release
COPY --from=website-hardening /workspace/web/backend/target/release/lemegeton-dashboard /app/target/release/lemegeton-dashboard
COPY --from=website-hardening /workspace/web/frontend/out /app/web/frontend/out
COPY --from=website-hardening /workspace/workers/lemegeton-firecrawl-worker /app/workers/firecrawl-worker
RUN chmod 0755 /app/scripts/start.sh /app/workers/firecrawl-worker \
    && chown -R 10001:10001 /app/data /app/logs /app/runtime-home /app/target /app/web /app/build /app/workers
USER 10001:10001
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=45s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:8080/health/ready').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
ENTRYPOINT ["/app/scripts/start.sh"]
