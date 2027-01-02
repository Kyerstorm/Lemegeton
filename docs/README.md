# Documentation

Start with the [README](../README.md) for the product overview and setup. Contributors must read [CONTRIBUTING](../CONTRIBUTING.md) and complete the root [Contributor checklist](../CONTRIBUTOR_CHECKLIST.md).

## Product and architecture
- [Architecture](ARCHITECTURE.md) — runtime, data flow, startup and guild boundaries.
- [Dashboard](DASHBOARD.md) — frontend, Rust API, OAuth and deployment.
- [API Guide](API_GUIDE.md) — routes, sessions, authorization and provider HTTP.
- [Database Guide](DATABASE.md) — libSQL, RocksDB, cache, migrations and recovery.
- [Data backups](DATA_BACKUPS.md) — backup format, verification and restore.
- [Dependency integration](DEPENDENCY_INTEGRATION.md) — shared packages and service contracts.
- [Code style](CODE_STYLE_GUIDE.md) — TypeScript, Rust, C++, SQL and testing conventions.

## Media and integrations
- [Media discovery](MEDIA_DISCOVERY.md) — search, relationships, community features and timelines.
- [Media sources](MEDIA_SOURCES.md) — provider status, access methods, scraping and provenance.\n- [Market command](MARKET_COMMAND.md) — exchange status, market-data providers, charts and the isolated Python worker.
- [Media research index](MEDIA_RESEARCH_INDEX.md) — external standards, catalogues and primary sources.
- [Custom Roles](CUSTOM_ROLES_SPEC.md) — eligibility, lifecycle, persistence and picker.
- [Cap CAPTCHA](CAP.md) — login challenge and deployment.
- [Botasaurus worker](../workers/botasaurus.py) — isolated Lightpanda, Obscura and Moli CDP worker.
- [Firecrawl Local](MEDIA_SOURCES.md#optional-local-firecrawl-engine) — isolated local worker.

## Design and security
- [Design System](DESIGN.md) — visual tokens, layout, responsive rules and motion.
- [UX Guidelines](UX_GUIDELINES.md) — Discord interactions, state, errors and content behaviour.
- [Design Attribution](ATTRIBUTION.md) — external visual and interaction references.
- [Security Requirements](SECURITY_REQUIREMENTS.md) — required security controls.
- [Security Architecture](SECURITY_ARCHITECTURE.md) — trust zones and enforcement paths.
- [Threat Model](THREAT_MODEL.md) — risks, actors and mitigations.
- [Post-quantum cryptography](POST_QUANTUM_CRYPTOGRAPHY.md) — algorithms, formats and key operations.
- [Security Policy](legal/SECURITY.md) — private vulnerability reporting.

## Development and operations
- [CI](CI.md) — automated checks, acceptance and branch-protection guidance.
- [Performance testing](PERFORMANCE_TESTING.md) — local benchmarks and dashboard measurements.
- [GitHub Activity Tracker](GITHUB_TRACKER.md) — activity workflow and configuration.
- [Issue reference format](ISSUE_REFERENCE_FORMAT.md) — the 40-character support identifier.
- [Browser automation decision](decisions/2027-01-02-browser-automation-engines.md) — engine selection, CDP lifecycle and browser-test transport.
- [Decision records](decisions/) — accepted implementation decisions.

## Legal and privacy
- [Policy index](legal/README.md)
- [Privacy Policy](legal/PRIVACY_POLICY.md)
- [Terms of Service](legal/TERMS_OF_SERVICE.md)
- [Community Guidelines](legal/COMMUNITY_GUIDELINES.md)
- [Data protection](legal/DATA_PROTECTION_COMPLIANCE.md)
- [Data retention](legal/DATA_RETENTION_SCHEDULE.md)
- [Data deletion requests](legal/DATA_DELETION_AND_PRIVACY_REQUESTS.md)
- [Data breach response](legal/DATA_BREACH_RESPONSE.md)
- [Data Processing Agreement template](legal/DATA_PROCESSING_AGREEMENT_TEMPLATE.md)
- [Subprocessors](legal/SUBPROCESSORS.md)
- [Third-party disclosure](legal/THIRD_PARTY_DISCLOSURE.md)
- [Copyright complaints](legal/COPYRIGHT_AND_CONTENT_COMPLAINTS.md)
- [DMCA](legal/DMCA.md)
- [Intellectual Property](legal/INTELLECTUAL_PROPERTY.md)
- [Open-source licenses](legal/OPEN_SOURCE_LICENSES.md)
