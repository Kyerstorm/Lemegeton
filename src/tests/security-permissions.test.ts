import test from "node:test";
import assert from "node:assert/strict";
import { PermissionFlagsBits } from "discord.js";
import {
  hasGuildManagementPermissions,
  hasGuildModerationPermissions,
} from "../../helpers/security/security.js";
import {
  canManageGuild,
  canModerateGuild,
} from "../../helpers/commands/permissions.js";

function permissions(...granted: bigint[]) {
  return {
    has(permission: bigint) {
      return granted.includes(permission);
    },
  };
}

test("management permission requires Manage Guild or Administrator", () => {
  assert.equal(hasGuildManagementPermissions(permissions(PermissionFlagsBits.ManageMessages)), false);
  assert.equal(canManageGuild({ memberPermissions: permissions(PermissionFlagsBits.ManageGuild) }), true);
  assert.equal(canManageGuild({ memberPermissions: permissions(PermissionFlagsBits.Administrator) }), true);
  assert.equal(canManageGuild({ memberPermissions: null }), false);
});

test("moderation permission also accepts Manage Messages", () => {
  assert.equal(hasGuildModerationPermissions(permissions(PermissionFlagsBits.ManageMessages)), true);
  assert.equal(canModerateGuild({ memberPermissions: permissions(PermissionFlagsBits.ManageMessages) }), true);
  assert.equal(canModerateGuild({ memberPermissions: permissions(PermissionFlagsBits.ManageGuild) }), true);
  assert.equal(canModerateGuild({ memberPermissions: null }), false);
});
