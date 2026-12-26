import test from "node:test";
import assert from "node:assert/strict";
import {
  getUserGuildSession,
  pruneUserGuildSessions,
  USER_GUILD_SESSION_TTL_MS,
  type UserGuildSession,
} from "../../helpers/commands/interaction-sessions.js";

interface TestSession extends UserGuildSession {
  value: string;
}

function session(value: string, createdAt = 1_000): TestSession {
  return {
    ownerId: "111111111111111111",
    guildId: "222222222222222222",
    createdAt,
    value,
  };
}

test("interaction sessions are scoped to their owner and guild", () => {
  const value = session("payload");
  const sessions = new Map([["valid", value]]);

  assert.equal(
    getUserGuildSession(sessions, "valid", value.ownerId, value.guildId, value.createdAt),
    value,
  );
  assert.equal(
    getUserGuildSession(sessions, "valid", "333333333333333333", value.guildId, value.createdAt),
    null,
  );
  assert.equal(sessions.has("valid"), false);

  sessions.set("other-guild", value);
  assert.equal(
    getUserGuildSession(sessions, "other-guild", value.ownerId, "444444444444444444", value.createdAt),
    null,
  );
  assert.equal(sessions.has("other-guild"), false);
});

test("interaction sessions normalize direct-message scope and expire after their TTL", () => {
  const directMessage = { ...session("dm"), guildId: "dm" };
  const sessions = new Map([["dm", directMessage]]);

  assert.equal(getUserGuildSession(sessions, "dm", directMessage.ownerId, null, directMessage.createdAt), directMessage);
  assert.equal(
    getUserGuildSession(
      sessions,
      "dm",
      directMessage.ownerId,
      null,
      directMessage.createdAt + USER_GUILD_SESSION_TTL_MS,
    ),
    directMessage,
  );
  assert.equal(
    getUserGuildSession(
      sessions,
      "dm",
      directMessage.ownerId,
      null,
      directMessage.createdAt + USER_GUILD_SESSION_TTL_MS + 1,
    ),
    null,
  );
  assert.equal(sessions.has("dm"), false);
});

test("pruning removes expired sessions and bounds the map by insertion order", () => {
  const now = 2_000_000;
  const sessions = new Map<string, TestSession>([
    ["expired", session("expired", now - USER_GUILD_SESSION_TTL_MS - 1)],
    ["oldest", session("oldest", now - 3)],
    ["middle", session("middle", now - 2)],
    ["newest", session("newest", now - 1)],
  ]);

  pruneUserGuildSessions(sessions, 2, now);

  assert.deepEqual([...sessions.keys()], ["middle", "newest"]);
});
