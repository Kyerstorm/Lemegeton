import { Resolver, lookup as systemLookup } from "node:dns/promises";
import type { LookupFunction } from "node:net";
import { isIP } from "node:net";
import { Agent as UndiciAgent } from "undici";
import { isPublicUnicastAddress } from "@/helpers/security/public-address.js";

export interface ProviderAddress {
  address: string;
  family: 4 | 6;
}

type ProviderAddressLookup = (hostname: string) => Promise<ProviderAddress[]>;
type CachedAddresses = { addresses: ProviderAddress[]; expiresAt: number };
type LookupCallback = (...args: unknown[]) => void;

let configuredDnsServers: string[] = [];
let configuredResolver: Resolver | null = null;
let dispatcher: UndiciAgent | null = null;
const addressCache = new Map<string, CachedAddresses>();
const addressRequests = new Map<string, Promise<ProviderAddress[]>>();

function normalizeHostname(hostname: string): string {
  return hostname.toLowerCase().replace(/^\[/, "").replace(/\]$/, "").replace(/\.$/, "");
}

function validateAddressList(addresses: ProviderAddress[]): ProviderAddress[] {
  if (!addresses.length || addresses.some(address =>
    !isPublicUnicastAddress(address.address) || isIP(address.address) !== address.family
  )) {
    throw new Error("The provider endpoint hostname resolves to a private or reserved address.");
  }
  return [...new Map(addresses.map(address => [address.address + "/" + address.family, address])).values()];
}

async function systemProviderAddressLookup(hostname: string): Promise<ProviderAddress[]> {
  const addresses = await systemLookup(hostname, { all: true, verbatim: true });
  return addresses.map(address => ({ address: address.address, family: address.family as 4 | 6 }));
}

async function configuredProviderAddressLookup(hostname: string): Promise<{ addresses: ProviderAddress[]; ttlMs: number }> {
  if (!configuredResolver) {
    return { addresses: await systemProviderAddressLookup(hostname), ttlMs: 30_000 };
  }

  const answers = await Promise.allSettled([
    configuredResolver.resolve4(hostname, { ttl: true }),
    configuredResolver.resolve6(hostname, { ttl: true }),
  ]);
  const addresses: ProviderAddress[] = [];
  const ttls: number[] = [];
  const ipv4 = answers[0];
  const ipv6 = answers[1];

  if (ipv4.status === "fulfilled") {
    for (const answer of ipv4.value) {
      addresses.push({ address: answer.address, family: 4 });
      ttls.push(answer.ttl);
    }
  }
  if (ipv6.status === "fulfilled") {
    for (const answer of ipv6.value) {
      addresses.push({ address: answer.address, family: 6 });
      ttls.push(answer.ttl);
    }
  }
  if (!addresses.length) {
    throw new Error("The provider endpoint hostname could not be resolved by the configured DNS servers.");
  }

  const ttlMs = ttls.length ? Math.min(...ttls) * 1_000 : 30_000;
  return { addresses, ttlMs: Math.max(5_000, Math.min(300_000, ttlMs)) };
}

export function configureProviderNetwork(options: { dnsServers?: readonly string[] } = {}): void {
  const servers = [...new Set((options.dnsServers ?? []).map(server => server.trim()).filter(Boolean))];
  if (servers.length > 8 || servers.some(server => isIP(server) === 0 || !isPublicUnicastAddress(server))) {
    throw new Error("PROVIDER_DNS_SERVERS must contain up to eight public unicast IP addresses.");
  }

  configuredDnsServers = servers;
  configuredResolver = null;
  if (servers.length) {
    const resolver = new Resolver({ timeout: 2_000, tries: 2 });
    resolver.setServers(servers.map(server => isIP(server) === 6 ? "[" + server + "]" : server));
    configuredResolver = resolver;
  }
  addressCache.clear();
  addressRequests.clear();
}

export async function resolveProviderAddresses(
  hostname: string,
  lookupAll?: ProviderAddressLookup,
): Promise<ProviderAddress[]> {
  const normalized = normalizeHostname(hostname);
  const family = isIP(normalized);
  if (family) {
    return validateAddressList([{ address: normalized, family: family as 4 | 6 }]);
  }
  if (!normalized || normalized.length > 253) {
    throw new Error("The provider endpoint hostname is invalid.");
  }

  if (lookupAll) {
    return validateAddressList(await lookupAll(normalized));
  }

  const cached = addressCache.get(normalized);
  if (cached && cached.expiresAt > Date.now()) {
    addressCache.delete(normalized);
    addressCache.set(normalized, cached);
    return cached.addresses;
  }

  const pending = addressRequests.get(normalized);
  if (pending) return pending;

  const request = (async () => {
    const resolved = await configuredProviderAddressLookup(normalized);
    const addresses = validateAddressList(resolved.addresses);
    addressCache.set(normalized, { addresses, expiresAt: Date.now() + resolved.ttlMs });
    if (addressCache.size > 2_048) {
      const oldest = addressCache.keys().next().value;
      if (oldest) addressCache.delete(oldest);
    }
    return addresses;
  })();
  addressRequests.set(normalized, request);
  try {
    return await request;
  } catch (error) {
    if (error instanceof Error && /private or reserved/i.test(error.message)) throw error;
    throw new Error("The provider endpoint hostname could not be resolved safely.");
  } finally {
    if (addressRequests.get(normalized) === request) addressRequests.delete(normalized);
  }
}

export function createProviderLookup(): LookupFunction {
  const lookup = (
    requestedHost: string,
    options: number | { family?: number; all?: boolean },
    callback: LookupCallback,
  ): void => {
    void resolveProviderAddresses(requestedHost).then(addresses => {
      const family = typeof options === "number" ? options : options.family;
      const candidates = addresses.filter(address => !family || family === 0 || address.family === family);
      if (!candidates.length) {
        callback(Object.assign(new Error("No validated address is available for this provider hostname."), { code: "ENOTFOUND" }), "", 0);
        return;
      }
      if (typeof options === "object" && options.all) callback(null, candidates);
      else callback(null, candidates[0]!.address, candidates[0]!.family);
    }).catch(error => {
      const message = error instanceof Error ? error.message : "The provider endpoint hostname could not be resolved safely.";
      callback(Object.assign(new Error(message), { code: "ENOTFOUND" }), "", 0);
    });
  };
  return lookup as unknown as LookupFunction;
}

export function getProviderDispatcher(): UndiciAgent {
  dispatcher ??= new UndiciAgent({
    connect: { lookup: createProviderLookup() },
    connections: 16,
    keepAliveTimeout: 10_000,
    keepAliveMaxTimeout: 30_000,
  });
  return dispatcher;
}

export function providerNetworkStatus(): { dnsServers: string[]; cachedHostnames: number; pendingLookups: number } {
  return {
    dnsServers: [...configuredDnsServers],
    cachedHostnames: addressCache.size,
    pendingLookups: addressRequests.size,
  };
}
