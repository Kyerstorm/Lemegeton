export interface ProviderHealthOptions {
  failureThreshold?: number;
  cooldownMs?: number;
  now?: () => number;
}

export interface ProviderHealthSnapshot {
  providerId: string;
  state: "closed" | "open" | "half-open";
  consecutiveFailures: number;
  openedUntil: number | null;
}

interface ProviderState {
  consecutiveFailures: number;
  openedUntil: number | null;
  probeInFlight: boolean;
}

export class ProviderCircuitOpenError extends Error {
  constructor(readonly providerId: string) {
    super("Provider circuit is cooling down: " + providerId);
    this.name = "ProviderCircuitOpenError";
  }
}

function statusCode(error: unknown): number | null {
  if (!error || typeof error !== "object") return null;
  const value = error as { status?: unknown; statusCode?: unknown; message?: unknown };
  const direct = typeof value.statusCode === "number" ? value.statusCode
    : typeof value.status === "number" ? value.status : null;
  if (direct !== null) return direct;
  if (typeof value.message !== "string") return null;
  const match = /HTTP\s+(\d{3})\b/i.exec(value.message);
  return match ? Number(match[1]) : null;
}

export function isTransientProviderStatus(status: number): boolean {
  return status === 408 || status === 425 || status >= 500;
}

function isProviderFailure(error: unknown): boolean {
  if (error instanceof ProviderCircuitOpenError) return false;
  if (error && typeof error === "object" && (error as { name?: unknown }).name === "ScrapeBlockedError") {
    return false;
  }
  const status = statusCode(error);
  if (status !== null) return isTransientProviderStatus(status);
  return true;
}

/** Bounded in-memory circuit state; successful traffic closes and resets a circuit. */
export class ProviderHealthRegistry {
  private readonly states = new Map<string, ProviderState>();
  private readonly failureThreshold: number;
  private readonly cooldownMs: number;
  private readonly now: () => number;

  constructor(options: ProviderHealthOptions = {}) {
    this.failureThreshold = Math.max(1, Math.min(10, Math.floor(options.failureThreshold ?? 3)));
    this.cooldownMs = Math.max(1_000, Math.min(300_000, Math.floor(options.cooldownMs ?? 30_000)));
    this.now = options.now ?? Date.now;
  }

  canRequest(providerId: string): boolean {
    const state = this.states.get(providerId);
    if (!state || state.openedUntil === null) return true;
    return this.now() >= state.openedUntil && !state.probeInFlight;
  }

  async run<T>(
    providerId: string | null,
    operation: () => Promise<T>,
    isFailure?: (value: T) => boolean,
  ): Promise<T> {
    if (!providerId) return operation();

    const state = this.state(providerId);
    const halfOpen = state.openedUntil !== null;
    if (halfOpen) {
      if (this.now() < state.openedUntil! || state.probeInFlight) {
        throw new ProviderCircuitOpenError(providerId);
      }
      state.probeInFlight = true;
    }

    try {
      const result = await operation();
      if (isFailure?.(result)) this.recordFailure(state);
      else this.recordSuccess(state);
      return result;
    } catch (error) {
      if (isProviderFailure(error)) this.recordFailure(state);
      else this.recordSuccess(state);
      throw error;
    } finally {
      if (halfOpen && state.openedUntil !== null && this.now() >= state.openedUntil) {
        state.probeInFlight = false;
      }
    }
  }

  snapshot(): ProviderHealthSnapshot[] {
    return [...this.states.entries()].map(([providerId, state]) => ({
      providerId,
      state: state.openedUntil === null ? "closed" : state.probeInFlight ? "half-open" : "open",
      consecutiveFailures: state.consecutiveFailures,
      openedUntil: state.openedUntil,
    }));
  }

  reset(providerId?: string): void {
    if (providerId) this.states.delete(providerId);
    else this.states.clear();
  }

  private state(providerId: string): ProviderState {
    let state = this.states.get(providerId);
    if (!state) {
      state = { consecutiveFailures: 0, openedUntil: null, probeInFlight: false };
      this.states.set(providerId, state);
    }
    return state;
  }

  private recordFailure(state: ProviderState): void {
    state.consecutiveFailures += 1;
    state.probeInFlight = false;
    if (state.consecutiveFailures >= this.failureThreshold) {
      state.openedUntil = this.now() + this.cooldownMs;
    }
  }

  private recordSuccess(state: ProviderState): void {
    state.consecutiveFailures = 0;
    state.openedUntil = null;
    state.probeInFlight = false;
  }
}

export const providerHealth = new ProviderHealthRegistry();
