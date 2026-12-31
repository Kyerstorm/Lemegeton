export type DailyFormat = "question" | "quote" | "trivia" | "recommendation" | "archive_spotlight" | "mystery" | "poll" | "creator_feature";
export type CommunityActivity = "watch" | "read" | "play" | "discuss";

export interface DailySchedule {
  guild_id: string;
  channel_id: string;
  time_zone: string;
  local_time: string;
  format: DailyFormat;
  enabled: boolean;
  next_run_at: Date;
}

export interface CommunitySession {
  id: string;
  guild_id: string;
  channel_id: string;
  creator_id: string;
  host_id: string;
  title: string;
  description: string;
  activity_type: CommunityActivity;
  media_title: string | null;
  media_url: string | null;
  scheduled_at: Date;
  capacity: number | null;
  status: string;
  thread_id: string | null;
  scheduled_event_id: string | null;
}

export {
  nextLocalOccurrence,
  saveDailySchedule,
  disableDailySchedule,
  submitDailyItem,
  reviewDailyItem,
  normalizeDailyPollOptions,
  voteDailyPoll,
  dueDailySchedules,
  prepareDailyDelivery,
  dueDailyDeliveries,
  releaseDailyDeliveryClaim,
  markDailyDelivery,
} from "@/helpers/community/community-daily.js";
export {
  createRanking,
  addRankingCandidate,
  reviewRankingCandidate,
  voteForRanking,
  closeRanking,
  rankingResults,
  filterMediaNightCandidates,
  sampleMediaNightCandidates,
  createMediaNight,
  claimDueMediaNightResults,
  releaseMediaNightResultClaim,
  markMediaNightResultPublished,
} from "@/helpers/community/community-rankings.js";
export {
  createCommunitySession,
  normalizeCommunitySessionNomination,
  submitCommunitySessionNomination,
  listPendingCommunitySessionNominations,
  reviewCommunitySessionNomination,
  setSessionRsvp,
  getCommunitySession,
  createSpoilerDiscussion,
  closeDiscussion,
  listUpcomingSessions,
  upcomingCommunitySessions,
  mergeCommunityCalendarEntries,
  normalizeCommunityCalendarSelection,
  formatCommunityCalendarTime,
  filterCommunityCalendarEntries,
  getCommunityHistory,
  upcomingProviderReleases,
  formatActivity,
} from "@/helpers/community/community-sessions.js";
export {
  nextReleaseOccurrence,
  normalizeReleaseCategories,
  saveReleaseSchedule,
  disableReleaseSchedule,
  getReleaseSchedule,
  dueReleaseSchedules,
  prepareReleaseDelivery,
  dueReleaseDeliveries,
  releaseReleaseDeliveryClaim,
  markReleaseDelivery,
} from "@/helpers/community/community-releases.js";
