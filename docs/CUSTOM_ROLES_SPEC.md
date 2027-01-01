# Custom Roles — Lemegeton 3.0 specification

**Status:** Implemented in `lemegeton-v3`. This document describes the current implementation, not a proposal for the previous Python bot.

## 1. Ownership and entry points

The feature is one guild-scoped system exposed through the `/custom-role` slash command. The command opens member or manager panels and also supports direct action options. Discord interaction handling lives in `src/commands/custom-role.ts`; shared validation, persistence, lifecycle and picker behavior live in `helpers/custom-roles/`.

Current implementation is authoritative. Do not copy the legacy `multi_guild` Python, discord.py, PostgreSQL, cog or picker-server design into v3.

| Responsibility | Current owner |
|:--|:--|
| Discord command and interaction panels | `src/commands/custom-role.ts` |
| Role records, per-guild settings and legacy import planning | `helpers/custom-roles/custom-roles.ts` |
| Validation and eligibility rules | `helpers/custom-roles/custom-role-validation.ts` |
| Role archive, restore, event batching and reconciliation | `helpers/custom-roles/custom-role-lifecycle.ts` |
| Browser picker API and private HTTP listener | `helpers/custom-roles/custom-role-picker-server.ts` |
| Picker authorization and role mutations | `helpers/custom-roles/custom-role-picker-service.ts` |
| Picker tokens and request limits | `helpers/custom-roles/custom-role-picker-tokens.ts`, `picker-rate-limit.ts` |
| Image decode, crop, sanitization and palette extraction | `helpers/custom-roles/custom-role-images.ts` |
| Browser picker UI | `web/frontend/src/Components/Features/CustomRoles/` |

## 2. Eligibility and guild boundaries

- A member can use Custom Roles when they are boosting the current server or hold a role explicitly allowlisted by that server.
- Each member record and each server setting is scoped by `guild_id`. Never look up or mutate a role record using a user ID alone.
- The feature is disabled until a server manager configures a valid anchor and enables it.
- A configured command channel restricts member use to that text/announcement channel and its threads. Clearing it restores use in any eligible channel.
- Every button, select, modal, picker request and privileged action must re-check the current guild, member eligibility, permission and record ownership. A hidden panel control is not authorization.
- Normal member operations are ephemeral. Server configuration and moderation actions require the existing manager/role permission checks; role-management settings require Administrator or both Manage Server and Manage Roles.
- The guild retention setup gate applies to the browser picker as well as the bot feature.

## 3. Member experience

The member panel exposes the member's current custom role and its saved state. Supported operations are:

- Create or restore a role, rename it, change solid color, gradient or holographic style, and set a Unicode emoji or image icon.
- Extract a palette from the member's current avatar and apply selected colors.
- Upload an image, crop it, replace it or recrop from the retained original when available.
- Move the role directly above or below the configured anchor, put it on, or take it off without deleting the role.
- Open the browser Color Picker through a short-lived private link.
- View another member's role through the manager panel.

Role changes use the configured per-member cooldown. The default is off; the accepted range is 0–86,400 seconds. Role names are trimmed and whitespace-normalized, limited to 100 characters, and rejected when empty/invisible, colliding with reserved names, using protected names or containing configured blocked words.

Colors accept `#RGB` and `#RRGGBB`. Gradient and holographic styles require the guild's `ENHANCED_ROLE_COLORS` feature. Holographic uses Discord's fixed preset rather than user-selected colors. Emoji and image icons require `ROLE_ICONS`; unsupported server features produce an explicit unavailable result rather than silently pretending the style was applied.

New roles are created without permissions and positioned next to the administrator-selected anchor. The anchor must remain below the bot's highest role. The implementation checks Discord's 250-role guild limit before creating or restoring a role.

## 4. Server management

Managers can:

- Enable or disable the feature and choose the anchor role and whether custom roles sit above or below it.
- Set or clear the member command channel and the audit log channel.
- Configure the cooldown, allow additional eligible roles, and manage blocked words and protected defaults.
- Inspect members and their role status, remove a member's managed role, and review or cancel pending bulk removals.
- Preview and confirm legacy booster-role import.

Audit events are sent only to the configured text/announcement channel. The bot must have View Channel, Send Messages and Embed Links there. Manager actions and component submissions re-check authorization.

## 5. Role lifecycle

Records are guild/member scoped and can be `active`, `saved` or `missing`:

- `active`: the tracked Discord role exists. Taking it off only removes the role from the member; it does not delete the role or its settings.
- `saved`: the member has lost eligibility or left the guild. The Discord role is removed while the member's custom-role configuration is retained.
- `missing`: the tracked Discord role was deleted outside the feature. A later member action can recreate it from saved settings.

When eligibility returns, the lifecycle service restores the role if the feature is enabled, the anchor and bot permissions are valid, and Discord's role limit permits it. Member update, join/remove and role-delete events feed the reconciliation path; reconciliation also checks active records after restart and on its configured interval.

Bulk archive operations above the configured threshold are held for manager approval instead of silently deleting a large set of roles. A cancelled pending removal snoozes the affected members before a later retry. Disabling the feature does not itself archive every member's role.

## 6. Browser Color Picker

The optional picker is served by the TypeScript bot on a loopback-only HTTP listener and is reached through the Rust dashboard proxy. It is not a separately exposed public bot port.

The `/custom-roles` link carries a short-lived token in the URL fragment. The browser sends the token in the `Authorization: Bearer` header; the token is not put into API request URLs. Tokens are random 32-byte values, bound to one guild/member pair, stored only as SHA-256 hashes in memory, and replaced when a new link is issued for that member in that guild. Expiry has an idle limit and a maximum lifetime; restart clears active links.

Current API surface:

| Method | Path | Purpose |
|:--|:--|:--|
| `GET` | `/custom-roles/api/state` | Current role, style, eligibility and server capabilities. |
| `GET` | `/custom-roles/api/palette` | Avatar-derived color palette. |
| `GET` | `/custom-roles/api/icon/source` | Retrieve the retained original image when available. |
| `POST` | `/custom-roles/api/color` | Set a supported color style. |
| `POST` | `/custom-roles/api/name` | Rename the role. |
| `POST` | `/custom-roles/api/icon` | Upload a cropped image. |
| `POST` | `/custom-roles/api/icon/emoji` | Set a Unicode emoji. |
| `POST` | `/custom-roles/api/icon/fetch` | Safely fetch an external image for preview/cropping. |
| `DELETE` | `/custom-roles/api/icon` | Remove the current icon. |

Picker writes require the configured browser Origin and are rate-limited. Each request resolves the current guild/member and revalidates retention setup, eligibility, role ownership, permissions and feature support. External image fetching is HTTPS-only, rejects unsafe/private destinations and uses bounded downloads. Images are decoded and re-encoded; output PNGs are capped at 256 KB. The picker also bounds concurrent image work and token/read/write rates.

The browser interface is a presentation layer only. It must not bypass the TypeScript mutation service, Discord permission checks, guild scoping or the Rust proxy's security boundary.

## 7. Persistence and legacy compatibility

Use the shared libSQL implementation through `src/utility/database/libsql/database.js`. Guild settings are stored in `custom_role_guild_settings`; member role configuration is stored in `custom_role_records`, keyed by `(guild_id, user_id)`. Pending bulk-removal approvals and archive snoozes are also guild-scoped.

Retained image sources use the existing private media-asset/RocksDB storage path. Keep binary bytes in the object store and the associated guild ownership and metadata in libSQL. Do not add a separate database or object store for Custom Roles.

The old `booster_roles` table is a read-only compatibility source for an explicit import workflow. Import first displays a preview; a manager confirms the eligible takeovers and separately chooses whether to archive members who no longer qualify. A member can also take over their own old booster role on first use when it is safe to do so. Do not run a destructive automatic import on startup.

## 8. Configuration and verification

Use `.env.example` as the environment-variable inventory. Current controls include reconciliation interval, mass-archive approval threshold, maximum original icon size, picker enablement, public picker origin and picker listener configuration. Never put secrets, live database content or real guild/member data in the repository.

Relevant automated coverage is in `src/tests/custom-role-*.test.ts` and `web/frontend/tests/` (including picker token, icon validation, rate-limit and browser-flow tests). Extend tests for guild isolation, unauthorized component actions, expiry/revocation, missing Discord roles, failed image fetches, bulk-removal approval and restore/reconcile behavior whenever those contracts change.

Do not document planned work as active functionality. Keep this specification aligned with the actual command, helpers, schema and picker UI.