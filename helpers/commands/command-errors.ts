import { emoji } from "@/helpers/emoji.js";
import {
  createInteractionIssueLog,
  issueHashNotice,
  type IssueInteractionContext,
} from "@/helpers/runtime/issue-logs.js";

interface ErrorShape {
  code?: unknown;
  status?: unknown;
}

function errorShape(error: unknown): ErrorShape {
  return typeof error === "object" && error !== null
    ? error as ErrorShape
    : {};
}

export function safeInteractionErrorMessage(error: unknown): string {
  const value = errorShape(error);
  const code = typeof value.code === "number" ? value.code : Number.NaN;
  const status = typeof value.status === "number" ? value.status : Number.NaN;

  if (code === 50013 || code === 50001) {
    return emoji.lock + " Discord denied this action because the bot is missing a required permission or access to the channel.";
  }

  if (code === 10008 || code === 10003) {
    return emoji.search + " The Discord message or channel this action needed is no longer available. Reopen the feature and try again.";
  }

  if (code === 10062) {
    return emoji.hourglass + " This interaction expired before it could be completed. Reopen the feature and try again.";
  }

  if (code === 50035) {
    return emoji.error + " Some of the submitted information was invalid. Check the fields and try again.";
  }

  if (status === 429) {
    return emoji.loading + " Discord is rate-limiting this action. Please wait a moment and try again.";
  }

  if (status >= 500 && status < 600) {
    return emoji.error + " Discord is temporarily unavailable. Please try again shortly.";
  }

  if (error instanceof TypeError) {
    return emoji.error + " The request could not be completed. Check the supplied information and try again.";
  }

  return emoji.error + " Something went wrong while running this feature. Please report it with /feedback and include the issue reference if one is shown.";
}

export async function loggedCommandErrorMessage(
  interaction: IssueInteractionContext,
  command: string,
  error: unknown,
  fallback: string,
  details: Record<string, unknown> = {},
): Promise<string> {
  const message = error instanceof Error ? error.message : fallback;
  const issueHash = await createInteractionIssueLog(interaction, command, error, details);

  return issueHash
    ? message + "\n\n" + issueHashNotice(issueHash)
    : message;
}
