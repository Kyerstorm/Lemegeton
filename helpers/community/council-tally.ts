export interface CouncilBallot {
  option_key: string;
  option_label: string;
  position: number;
}

export interface CouncilTallyEntry {
  option_key: string;
  option_label: string;
  votes: number;
}

export interface CouncilTallyRound {
  round: number;
  active_votes: number;
  exhausted_votes: number;
  counts: CouncilTallyEntry[];
  eliminated_option_key: string | null;
  winner_option_key: string | null;
  tied_option_keys: string[];
}

export function calculateRankedCouncilTally(
  options: readonly CouncilBallot[],
  votes: readonly { ballot_value: string }[],
): { tally: CouncilTallyEntry[]; rounds: CouncilTallyRound[]; winnerOptionKey: string | null } {
  const rankings = votes.map(({ ballot_value }) => {
    try {
      const parsed: unknown = JSON.parse(ballot_value);
      return Array.isArray(parsed)
        ? parsed.filter((value): value is string => typeof value === "string")
        : [];
    } catch {
      return [];
    }
  });
  const remaining = new Set(options.map(option => option.option_key));
  const rounds: CouncilTallyRound[] = [];
  let winnerOptionKey: string | null = null;

  while (remaining.size > 0) {
    const counts = new Map([...remaining].map(key => [key, 0]));
    let activeVotes = 0;
    for (const ranking of rankings) {
      const preferred = ranking.find(key => remaining.has(key));
      if (!preferred) continue;
      counts.set(preferred, (counts.get(preferred) ?? 0) + 1);
      activeVotes += 1;
    }

    const countRows = options.filter(option => remaining.has(option.option_key)).map(option => ({
      option_key: option.option_key,
      option_label: option.option_label,
      votes: counts.get(option.option_key) ?? 0,
    }));
    const round: CouncilTallyRound = {
      round: rounds.length + 1,
      active_votes: activeVotes,
      exhausted_votes: votes.length - activeVotes,
      counts: countRows,
      eliminated_option_key: null,
      winner_option_key: null,
      tied_option_keys: [],
    };

    if (activeVotes === 0) {
      rounds.push(round);
      break;
    }

    const highest = Math.max(...countRows.map(option => option.votes));
    const leaders = countRows.filter(option => option.votes === highest);
    if (leaders.length === 1 && highest * 2 > activeVotes) {
      winnerOptionKey = leaders[0]!.option_key;
      round.winner_option_key = winnerOptionKey;
      rounds.push(round);
      break;
    }

    const lowestVotes = Math.min(...countRows.map(option => option.votes));
    const lowest = countRows.filter(option => option.votes === lowestVotes);
    if (lowest.length !== 1) {
      round.tied_option_keys = lowest.map(option => option.option_key);
      rounds.push(round);
      break;
    }

    round.eliminated_option_key = lowest[0]!.option_key;
    rounds.push(round);
    remaining.delete(lowest[0]!.option_key);
  }

  const finalRound = rounds[rounds.length - 1];
  const finalCounts = new Map(finalRound?.counts.map(option => [option.option_key, option.votes]) ?? []);
  return {
    tally: options.map(option => ({
      option_key: option.option_key,
      option_label: option.option_label,
      votes: finalCounts.get(option.option_key) ?? 0,
    })),
    rounds,
    winnerOptionKey,
  };
}



