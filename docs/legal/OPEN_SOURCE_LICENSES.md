# Project & Third-Party Licences

**Last reviewed: December 25, 2026**

## Project licence

Original Lemegeton project source code is made available under the **MIT + No
Capture License 1.1 (MITNC-1.1)**, published by [The Shop](https://github.com/the-shop/mitnc).
The complete, unmodified text is at the repository root in [LICENSE](../../LICENSE);
[NOTICE](../../NOTICE) and [CREDITS.md](../../CREDITS.md) record the upstream
attribution and Lemegeton's support for the project.

**Licence classification matters:** MITNC-1.1 explicitly describes itself as
source-available and **not OSI open source**. Despite “MIT” in its name, it is
not the standard MIT License. It contains defined exclusions, reserved
text-and-data-mining rights, and conditions that can affect eligibility to use,
copy, modify or redistribute covered material. Read the complete upstream
licence before relying on its grant.

The licence applies only to original Lemegeton material within its scope. It
does not relicense user submissions, external media, provider data, brand
marks, fonts, icons, dependencies or other third-party assets. Each remains
subject to its own rights, licence and notices.

Earlier revisions and releases distributed under Apache-2.0 remain subject to
the terms granted with those versions. The current licence change does not
purport to retroactively withdraw rights already granted.

The [README licensing section](../../README.md#license-and-credits)
summarises the current source-code scope, upstream credit and historical
licence note.

## Direct dependency inventory

The current direct dependencies and declared version ranges are listed in [CREDITS.md](../../CREDITS.md). That inventory follows the manifests below; it is not a resolved transitive dependency or complete licence report.

- [Bot runtime](../../package.json)
- [Dashboard frontend](../../web/frontend/package.json)
- [Dashboard backend](../../web/backend/Cargo.toml)
- [Redis/cache crate](../../src/utility/database/Redis/Cargo.toml)
- [Encrypted storage crate](../../src/utility/database/libsql/rust/storage/Cargo.toml)
- [Storage Node addon](../../src/utility/database/libsql/rust/node-addon/Cargo.toml)
- [Firecrawl worker](../../workers/Cargo.toml)
- [Botasaurus worker](../../workers/requirements.txt)
- [Market data worker](../../workers/requirements-market.txt)

## Outstanding attribution work

A complete release inventory has not yet been generated from the resolved npm and Cargo dependency graphs. Before distributing a bundled release, generate and review a licence report that includes:

- Every direct and transitive dependency actually included in the release;
- Exact package version and declared licence;
- Required copyright and licence notices;
- Any NOTICE or attribution files that must accompany distribution;
- Excluded, dual-licensed, custom-licensed or otherwise restricted packages;
- Font, icon, shader, image and other non-package assets with their own licences.

Do not infer a package's licence from its name, repository default, or a licence listed for another version. Check the resolved package metadata and upstream licence text for the version actually shipped.

The Discord sign-in symbol is a brand identifier, not a grant of Discord trademark rights. Follow [Discord's brand guidelines](https://discord.com/branding). The [Simple Icons project](https://github.com/simple-icons/simple-icons) also warns that individual brand icons may have rights or licence terms distinct from the package's own licence; do not assume every brand icon is released under the package licence.

## Review

Refresh this document when dependency manifests or lockfiles change and before each distributable release. This register is not a substitute for retaining the original third-party licence and notice files.
