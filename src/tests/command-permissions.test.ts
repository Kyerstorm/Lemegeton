import assert from "node:assert/strict";
import test from "node:test";
import { PermissionFlagsBits, PermissionsBitField } from "discord.js";
import {
  canManageGuild,
  canModerateGuild,
  memberRoleIds,
} from "../../helpers/commands/permissions.js";

function context(...permissions: bigint[]) {
  return { memberPermissions: new PermissionsBitField(permissions) };
}

test("guild management checks preserve manager and administrator access", () => {
  assert.equal(canManageGuild(context(PermissionFlagsBits.ManageGuild)), true);
  assert.equal(canManageGuild(context(PermissionFlagsBits.Administrator)), true);
  assert.equal(canManageGuild(context(PermissionFlagsBits.ViewChannel)), false);
  assert.equal(canManageGuild({ memberPermissions: null }), false);
});

test("guild moderation checks accept message moderators and guild managers", () => {
  assert.equal(canModerateGuild(context(PermissionFlagsBits.ManageMessages)), true);
  assert.equal(canModerateGuild(context(PermissionFlagsBits.ManageGuild)), true);
  assert.equal(canModerateGuild(context(PermissionFlagsBits.Administrator)), true);
  assert.equal(canModerateGuild(context(PermissionFlagsBits.ViewChannel)), false);
});

test("member role IDs support API arrays and Discord role caches", () => {
  assert.deepEqual(memberRoleIds({ roles: ["role-a", "role-b"] }), ["role-a", "role-b"]);
  assert.deepEqual(memberRoleIds({
    roles: { cache: new Map([["role-c", {}], ["role-d", {}]]) },
  }), ["role-c", "role-d"]);
  assert.deepEqual(memberRoleIds({ roles: { cache: {} } }), []);
  assert.deepEqual(memberRoleIds(null), []);
});
