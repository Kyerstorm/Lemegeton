# CI and repository verification

This guide covers the main CI pipeline and the separate pull-request checklist gate for Lemegeton 3.0.

## Branch scope

The unified workflow is triggered by pushes to `lemegeton-v3`, pull requests targeting `multi_guild` (the base of Draft PR #17), and manual dispatch. CI does not push commits, generate stats, or deploy to `multi_guild`.

The workflow file is intentionally maintained only on `lemegeton-v3`. The release SBOM attestation job is skipped for pull-request events, so an untrusted PR build never receives the OIDC and attestation permissions. GitHub requires a `workflow_dispatch` definition to exist on the repository's default branch before it can be manually dispatched. The current default branch is `multi_guild`; this change does not modify it or make the manual-dispatch UI available yet. Do not copy the workflow to `multi_guild` or change the default branch without explicit approval.

## Main CI workflow

`.github/workflows/ci.yml` owns the full build and verification pipeline. `.github/workflows/pr-checklist.yml` is a separate, small PR-body check; it does not replace or split the main CI run.

The jobs are deliberately chained. No branch-wide concurrency cancellation is configured, so a newer push cannot cancel an earlier commit's pipeline. Each push to lemegeton-v3 receives its own run; GitHub may queue runs when runner capacity is busy. There are no artificial sleep steps or fabricated progress.

The first `ci_start` job opens a dedicated GitHub Check Run named `Lemegeton CI` as `in_progress`, before the first verification job starts. For pull requests it is attached to the PR head SHA; for pushes it is attached to the pushed commit. This check remains in progress even when an individual step or job records a failure. Verification steps retain their raw outcomes and later jobs continue, so no early failure completes the spinner. The final `ci-result` job waits for every configured check, then completes that same Check Run as `success`, `failure`, or `cancelled`. The existing `Final CI status (after every check)` job remains the branch-protection gate. Fork-originated pull requests may not be able to create the write-scoped marker because their workflow token is read-only; this does not prevent verification jobs or the final gate from running. A manually cancelled workflow is reported as cancelled; no artificial sleeps or fabricated progress are used.

## Automated checks

| Stage | Checks |
|---|---|
| Bot | Root TypeScript type-check; native Rust and RocksDB addon build; emitted Node test suite |
| Dashboard frontend | Next.js type-check; unit/component tests; Webpack static production export; protected browser bundles with verified source maps; Chromium browser E2E; required routes and assets |
| Dashboard backend | Rust formatting check; Clippy with warnings denied; storage and workspace tests; optimized Rust build |
| Container | Startup script and ShellCheck; root and Cap Compose validation; production Docker build; non-root runtime contract; hardened route/header smoke tests; Trivy image scan; Nuclei and OWASP ZAP DAST against a disposable local dashboard; validated CycloneDX image SBOM artifact |
| Repository hygiene | JSON parsing; `.env.example` validation; maintenance-script and shell syntax; whitespace check |
| Scraper security | URL, DNS, IPv6 and redirect SSRF regression tests |
| Reverse-engineering resilience | Synthetic prompt-injection, fabricated-claim, path/symlink and bounded-resource tests |
| Artifact protection | Source checks and build-output hardening for the compiled bot, dashboard, worker and native outputs |
| CodeQL | Security-extended and security-and-quality analysis for JavaScript/TypeScript, C++, Python, Rust and GitHub Actions; compiles the RocksDB addon and Rust workspace for extraction |
| Dependency audit | Root npm, frontend npm, Rust Cargo and isolated Botasaurus Python dependency audits; script-disabled npm installs verify registry signatures and available provenance attestations |
| Secret detection | Gitleaks scan of current files and full Git history; PR comments disabled |
| Trivy | Full-filesystem and assembled production-image scans for vulnerabilities, configuration mistakes, secrets and licence findings across all severities; validated CycloneDX source and image SBOM artifacts retained for seven days |
| Workflow security | actionlint syntax/expression validation and pinned zizmor supply-chain/permissions audit |
| Semgrep | Security-audit and secrets rules |
| Python worker | Bandit static analysis plus pip-audit against the isolated worker requirements |
| DAST | Nuclei misconfiguration/exposure/CVE templates and OWASP ZAP full active scan against a fresh local dashboard container only; no production endpoints or persistent user data |

The dashboard remains on Next.js 16. Development uses Turbopack; the production export uses Next.js' bundled Webpack with the configured browser-bundle protection plugin. The build fails if a chunk cannot be processed. The export verifier checks that each bundle points to a valid protected source map and rejects ordinary source maps. The WGSL loader is registered with both bundlers. There is no Vite migration or second bundler.

The production Docker build hardens the remaining shipped outputs: the Rust dashboard executable, Firecrawl worker, compiled Discord bot JavaScript and native Node addons. These targets use the highest configured protection level. The bot JavaScript also enables self-seal, and the generated Rust and C headers are compiled into the native components. The command-line step does not process the dashboard bundles a second time because the Webpack plugin has already protected them. The container job builds and smoke-tests the image. Source checks are review-only; they do not rewrite TypeScript or Rust files.

Protected build outputs remain inside the production build/image rather than being committed as generated binaries or bundles. This keeps platform-specific executables, reproducible static exports and generated code out of source history while the configuration and verification code that produce them remain version-controlled.

GitHub Actions are pinned to full commit SHAs. Downloaded scanner binaries are pinned to release versions and checked against SHA-256 digests. Repository permissions are read-only by default; CodeQL receives only the `security-events: write` permission needed to publish findings, and security tools receive only their required read permissions.

There is still one important reproducibility gap: the repository does not yet contain committed root and frontend `package-lock.json` files or a workspace `Cargo.lock`. The audit jobs create temporary lock graphs on each run, install those exact graphs with npm lifecycle scripts disabled, check registry signatures and available provenance with `npm audit signatures`, and run dependency advisory checks. That makes a single run internally consistent. It does **not** guarantee that the next run will resolve the same transitive versions. CI must not be described as lockfile-enforced until reviewed lockfiles are committed and the build uses them with `npm ci` and `cargo --locked`.

Trivy publishes validated CycloneDX inventories for the source dependency tree and final production image. The image SBOM is uploaded with a SHA-256 checksum file. A separate job rechecks that checksum and, on trusted branch pushes, asks GitHub to publish a build-provenance attestation for the SBOM. The checksum helps detect a damaged or changed file; it does not establish who built it. The attestation connects the SBOM digest to the GitHub workflow identity, but it does not prove that the image is reproducible, that the image itself has been attested, or that its dependencies are safe.

The DAST checks never target a production URL. Nuclei runs from a checksum-verified v3.11.1 release binary and is restricted to misconfiguration, exposure and CVE templates while excluding intrusive, fuzzing, denial-of-service and brute-force tags. OWASP ZAP runs its active scan only against the newly started local dashboard test container, which uses disposable local storage and no production credentials; its raw report and scanner logs stay on the ephemeral runner, while the public job summary exposes only finding counts.

## Manual live acceptance

Manual dispatch also runs these live checks after the automated pipeline, in sequence. Each job requires the selected ref to be `lemegeton-v3`:

| Check | Required configuration |
|---|---|
| Dashboard OAuth | `DASHBOARD_CLIENT_ID`, `DASHBOARD_CLIENT_SECRET`, `DASHBOARD_REDIRECT_URI`, `DASHBOARD_PUBLIC_URL`, and a 32+ character `DASHBOARD_BRIDGE_SECRET` |
| Cap sign-in acceptance | A reachable staging capd instance, its public site key, and the paired server-only `CAP_SECRET`; browser solve, real form submission, single-use replay and outage checks are deployment tests, not CI network tests |
| Discord | `DISCORD_TOKEN`, `DISCORD_TEST_GUILD_ID`, `DISCORD_TEST_INVITER_ID`, `DISCORD_TEST_CHANNEL_ID`, and `DISCORD_TEST_MODERATOR_GUILD_ID` |
| Providers | Steam API key and test profile ID, IGDB client ID/secret, TMDB bearer token; Google Books key is optional |

These require dedicated test accounts and credentials. Because `workflow_dispatch` must exist on the default branch, they are not yet manually runnable from the Actions UI while this workflow exists only on `lemegeton-v3`.

## Runtime and provider coverage

The bot test suite uses disposable local libSQL and RocksDB directories. It does not require a PostgreSQL server, S3 endpoint, production credentials or remote data. Provider API and real Discord checks remain in manual acceptance.

Provider search results are normalized to the shared `SearchRecord` union before aggregation. This keeps Kitsu, MangaDex, Open Library, Google Books, IGDB and Steam results type-safe without widening provider-specific item types. Bot type-check, the full test build and the production image use the same root TypeScript project.

A green CI result is necessary but does not prove production OAuth configuration, live Discord permission behavior, external provider uptime, RocksDB filesystem permissions, VPS firewall state or production backup recoverability. Those require owner-controlled staging acceptance.

## Pull-request gate and branch protection

The root [Contributor checklist](../CONTRIBUTOR_CHECKLIST.md) is the single review checklist. The PR template requires four declarations, and the **PR checklist** workflow fails while any declaration remains unchecked.

The workflow is currently defined on `lemegeton-v3`. Its push trigger checks the existing Draft PR #17 by reading the PR body for the pushed branch. GitHub runs `pull_request` workflows from the base branch, so the PR-event trigger becomes available to future PRs after this workflow reaches `multi_guild`.

The source branch `lemegeton-v3` is unprotected; the PR targets the protected `multi_guild` branch. A repository maintainer must require both **PR checklist** and **Final CI status (after every check)** in the target branch's rules before these results block merges. The workflow reports the result but cannot change branch-protection settings.

## Repository scripts tooling

Run `npm run doctor`, `npm run verify`, and the focused `npm run *:audit` commands to inspect the repository. `npm run release:preflight` runs the local release checks; `npm run test:scripts` runs the isolated tooling tests. Worker health checks require explicit loopback URLs. Storage acceptance uses `BACKUP_ID` to locate an existing backup in the initialized libSQL metadata store, verifies its encrypted archive, then runs the actual isolated libSQL and RocksDB restore rehearsal. The rehearsal extracts only into a private temporary directory and never overwrites live database or object-store files; it updates only the backup's verification/rehearsal metadata and security-audit record. Run `npm run acceptance:storage-restore` after setting `BACKUP_ID` and the normal storage/encryption environment. Cleanup is preview-only unless both `--apply` and `--yes` are supplied, and is restricted to `.cache`, `coverage`, and `tmp`.
