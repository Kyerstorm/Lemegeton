import assert from "node:assert/strict";
import test from "node:test";
import { componentOpensModal } from "../../helpers/commands/interaction-routing.js";

test("recognizes modal-opening controls for every command expansion", () => {
  const modalControls = [
    "timeline:correct:42:release", "timeline:search:anime", "timeline:review-select",
    "industry:link:token:0", "industry:correct:token:1", "industry:search:anime", "industry:review-select",
    "identify:external-search", "identify:external-report:42", "identify:external-report-hide:42",
    "identify:external-report-dismiss:42", "identify:report-hide:42", "identify:report-reviewed:42",
    "identify:report-dismissed:42", "identify:solved-search", "identify:create", "identify:attachment:42",
    "identify:remove-attachment:42:7", "identify:metadata:42", "identify:channels:42", "identify:merge:42",
    "identify:delete:42", "identify:hide-candidate:42:7", "identify:candidate:42", "identify:provider-search:42",
    "identify:evidence:42", "identify:report:42", "identify:content-list:42", "identify:provider-list:token",
    "exchange:external-report-hide:42", "exchange:external-report-dismissed:42", "exchange:report-dismissed:42",
    "exchange:report-remove:42", "exchange:create", "exchange:external-report:42", "exchange:closing:42",
    "exchange:candidate:42", "exchange:provider-search:42", "exchange:clarify:42", "exchange:provider-list:token",
    "exchange:report-candidate:42",
    "relay:create", "relay:contribute:42:1", "relay:invite:42", "relay:branch-parent:42", "relay:moderate-select:42:1",
    "workshop:create", "workshop:report-hide:42", "workshop:report-dismiss:42", "workshop:section:42",
    "workshop:invite:42", "workshop:milestone:42", "workshop:reviewer:42:1", "workshop:dependencies:42:1",
    "workshop:revision:42:1", "workshop:report:42:1:2", "workshop:reject:42:1:2", "workshop:changes:42:1:2",
    "capsule:create:123", "capsule:contribute:42", "capsule:edit:42", "capsule:move:42",
    "capsule:withdraw:42", "capsule:mark-delivered:42", "capsule:retry:42",
    "council:settings", "council:create", "council:rank:42", "council:eligibility:42", "council:amend:42",
    "council:discussion:42", "council:evidence:42", "council:accept-amendment:42:7",
    "council:reject-amendment:42:7", "council:merge:42", "council:start-voting:42",
    "council:close-voting:42", "council:cancel:42", "council:reopen:42", "council:verify:42",
    "expedition:create", "expedition:dispute:42:7", "expedition:add-stage:42", "expedition:answer:42",
    "expedition:invite:42", "expedition:reorder:42", "expedition:stage-edit:42:1",
    "expedition:stage-correction:42:1", "expedition:dispute-review:42",
    "casebook:create", "casebook:theory:42", "casebook:report:42", "casebook:team-create:42",
    "casebook:manage:42", "casebook:evidence-edit:42", "casebook:report-review:42",
  ];

  for (const customId of modalControls) {
    assert.equal(componentOpensModal(customId), true, customId);
  }
});

test("keeps ordinary expansion controls on the normal loading-and-update path", () => {
  const ordinaryControls = [
    "timeline:select:token", "industry:unpin", "identify:view:42", "identify:report-list",
    "exchange:view:42", "exchange:request-list", "relay:view:42:1", "workshop:project-list",
    "capsule:view:42", "council:view:42", "expedition:view:42", "casebook:view:42",
  ];

  for (const customId of ordinaryControls) {
    assert.equal(componentOpensModal(customId), false, customId);
  }
});
