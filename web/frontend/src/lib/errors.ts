export class DashboardApiError extends Error {
  issueReference: string | null = null;

  constructor(
    message: string,
    readonly status: number,
    readonly retryAfter?: number,
    readonly diagnosticMessage?: string,
  ) {
    super(message);
    this.name = "DashboardApiError";
  }
}

export function requestErrorStatus(value: unknown): number | null {
  return value instanceof DashboardApiError ? value.status : null;
}

export function errorMessage(value: unknown): string {
  const message = value instanceof Error ? value.message : "Something went wrong. Please retry.";
  if (value instanceof DashboardApiError && value.status >= 500) {
    const reference = value.issueReference ? " Reference: " + value.issueReference + "." : "";
    return message + reference + " Please open a GitHub issue if this continues.";
  }
  return message;
}
