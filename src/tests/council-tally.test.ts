import test from "node:test";
import assert from "node:assert/strict";
import { calculateRankedCouncilTally, type CouncilBallot } from "../../helpers/community/council-tally.js";

const options: CouncilBallot[] = [
  { option_key: "a", option_label: "Option A", position: 0 },
  { option_key: "b", option_label: "Option B", position: 1 },
  { option_key: "c", option_label: "Option C", position: 2 },
];

function votes(...rankings: string[][]): Array<{ ballot_value: string }> {
  return rankings.map(ranking => ({ ballot_value: JSON.stringify(ranking) }));
}

test("ranked-choice tally returns a winner when a candidate has a strict majority", () => {
  const result = calculateRankedCouncilTally(options, votes(
    ["a"], ["a", "b"], ["a", "c"], ["b", "a"],
  ));

  assert.equal(result.winnerOptionKey, "a");
  assert.equal(result.rounds.length, 1);
  assert.equal(result.rounds[0]?.winner_option_key, "a");
  assert.deepEqual(result.tally.map(item => item.votes), [3, 1, 0]);
});

test("ranked-choice tally eliminates the lowest option and transfers preferences", () => {
  const result = calculateRankedCouncilTally(options, votes(
    ["a", "b"], ["a", "c"], ["b", "a"], ["b", "c"], ["c", "b"],
  ));

  assert.equal(result.winnerOptionKey, "b");
  assert.equal(result.rounds.length, 2);
  assert.equal(result.rounds[0]?.eliminated_option_key, "c");
  assert.equal(result.rounds[1]?.winner_option_key, "b");
  assert.deepEqual(result.tally.map(item => item.votes), [2, 3, 0]);
});

test("ranked-choice tally accounts for exhausted ballots after elimination", () => {
  const expandedOptions = [
    ...options,
    { option_key: "d", option_label: "Option D", position: 3 },
  ];
  const result = calculateRankedCouncilTally(expandedOptions, votes(
    ["a"], ["a"], ["a"], ["b"], ["b"], ["c"],
  ));

  assert.equal(result.winnerOptionKey, "a");
  assert.equal(result.rounds[1]?.eliminated_option_key, "c");
  assert.equal(result.rounds[2]?.active_votes, 5);
  assert.equal(result.rounds[2]?.exhausted_votes, 1);
});

test("ranked-choice tally leaves unresolved lowest-option ties undecided", () => {
  const result = calculateRankedCouncilTally(options, votes(
    ["a"], ["b"], ["c"],
  ));

  assert.equal(result.winnerOptionKey, null);
  assert.deepEqual(result.rounds[0]?.tied_option_keys, ["a", "b", "c"]);
});

test("ranked-choice tally safely ignores malformed ballot payloads", () => {
  const result = calculateRankedCouncilTally(options, [{ ballot_value: "not-json" }]);

  assert.equal(result.winnerOptionKey, null);
  assert.equal(result.rounds[0]?.active_votes, 0);
  assert.equal(result.rounds[0]?.exhausted_votes, 1);
});
