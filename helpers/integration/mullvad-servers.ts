import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { ProviderEgressRoute } from "@/helpers/integration/provider-egress.js";

export interface MullvadRelay {
  id: string;
  hostname: string;
  port: number;
  enabled: boolean;
}

export interface MullvadServerManifest {
  version: 1;
  proxyBasePort: number;
  relays: MullvadRelay[];
}

export interface GostConfig {
  services: Array<{
    name: string;
    addr: string;
    handler: { type: "http"; chain: string };
    listener: { type: "tcp" };
  }>;
  chains: Array<{
    name: string;
    hops: Array<{
      name: string;
      nodes: Array<{
        name: string;
        addr: string;
        connector: { type: "socks5" };
        dialer: { type: "tcp" };
      }>;
    }>;
  }>;
}

const DEFAULT_MANIFEST = "deploy/egress/mullvad-servers.json";
const MAX_RELAYS = 32;
const FIRST_PROXY_PORT = 18_080;
const LAST_PROXY_PORT = 18_111;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function portValue(value: unknown, fallback: number, label: string): number {
  const port = value === undefined ? fallback : value;
  if (!Number.isInteger(port) || Number(port) < 1_024 || Number(port) > 65_535) {
    throw new Error(label + " must be an integer between 1024 and 65535.");
  }
  return Number(port);
}

function relayHostname(value: unknown, label: string): string {
  if (typeof value !== "string") throw new Error(label + " must be a hostname.");
  const hostname = value.trim().toLowerCase().replace(/\.$/, "");
  if (hostname.length > 253
    || !hostname.endsWith(".relays.mullvad.net")
    || hostname.split(".").some(part => !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(part))) {
    throw new Error(label + " must be a valid Mullvad relay hostname ending in .relays.mullvad.net.");
  }
  return hostname;
}

export function parseMullvadServerManifest(value: unknown): MullvadServerManifest {
  if (!isRecord(value) || value.version !== 1 || !Array.isArray(value.relays)) {
    throw new Error("The Mullvad server manifest must use version 1 and contain a relays array.");
  }

  const proxyBasePort = portValue(value.proxyBasePort, FIRST_PROXY_PORT, "proxyBasePort");
  if (proxyBasePort < FIRST_PROXY_PORT || proxyBasePort > LAST_PROXY_PORT) {
    throw new Error("proxyBasePort must be within the Gluetun firewall range 18080–18111.");
  }
  if (value.relays.length > MAX_RELAYS) {
    throw new Error("The Mullvad server manifest supports at most " + MAX_RELAYS + " relay entries.");
  }

  const ids = new Set<string>();
  const hostnames = new Set<string>();
  const relays = value.relays.map((entry, index): MullvadRelay => {
    if (!isRecord(entry)) throw new Error("Mullvad relay entry " + index + " must be an object.");
    const id = typeof entry.id === "string" ? entry.id.trim().toLowerCase() : "";
    if (!/^[a-z0-9](?:[a-z0-9-]{0,46}[a-z0-9])?$/.test(id)) {
      throw new Error("Mullvad relay entry " + index + " has an invalid ID.");
    }
    const hostname = relayHostname(entry.hostname, "Mullvad relay " + id);
    const port = portValue(entry.port, 1_080, "Mullvad relay " + id + " port");
    if (entry.enabled !== undefined && typeof entry.enabled !== "boolean") {
      throw new Error("Mullvad relay " + id + " enabled must be a boolean.");
    }
    if (ids.has(id) || hostnames.has(hostname)) {
      throw new Error("Mullvad relay IDs and hostnames must be unique.");
    }
    ids.add(id);
    hostnames.add(hostname);
    return { id, hostname, port, enabled: entry.enabled !== false };
  });

  const enabled = relays.filter(relay => relay.enabled);
  if (enabled.length && proxyBasePort + enabled.length - 1 > LAST_PROXY_PORT) {
    throw new Error("The enabled Mullvad relays exceed the Gluetun firewall range 18080–18111.");
  }
  return { version: 1, proxyBasePort, relays };
}

export function loadMullvadServerManifest(
  filePath = process.env.MULLVAD_SERVERS_FILE?.trim() || DEFAULT_MANIFEST,
): MullvadServerManifest {
  const path = resolve(process.cwd(), filePath);
  let contents: string;
  try {
    contents = readFileSync(path, "utf8");
  } catch (error) {
    if (isRecord(error) && error.code === "ENOENT") {
      return { version: 1, proxyBasePort: 18_080, relays: [] };
    }
    throw error;
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(contents);
  } catch {
    throw new Error("MULLVAD_SERVERS_FILE must contain valid JSON.");
  }
  return parseMullvadServerManifest(parsed);
}

export function getMullvadEgressRoutes(
  manifest: MullvadServerManifest,
  proxyHost = "mullvad-vpn",
): ProviderEgressRoute[] {
  let parsedHost: URL;
  try {
    parsedHost = new URL("http://" + proxyHost.trim());
  } catch {
    throw new Error("PROVIDER_EGRESS_PROXY_HOST must be a hostname or IP address.");
  }
  if (!parsedHost.hostname || parsedHost.username || parsedHost.password || parsedHost.port
    || parsedHost.pathname !== "/" || parsedHost.search || parsedHost.hash) {
    throw new Error("PROVIDER_EGRESS_PROXY_HOST must contain only a hostname or IP address.");
  }
  const host = parsedHost.hostname.includes(":") ? "[" + parsedHost.hostname + "]" : parsedHost.hostname;
  return manifest.relays
    .filter(relay => relay.enabled)
    .map((relay, index) => ({
      id: relay.id,
      proxyUrl: "http://" + host + ":" + (manifest.proxyBasePort + index),
    }));
}

export function buildGostConfig(
  manifest: MullvadServerManifest,
  listenHost = "0.0.0.0",
): GostConfig {
  if (listenHost !== "127.0.0.1" && listenHost !== "0.0.0.0") {
    throw new Error("GOST may only bind to loopback or the private container interface.");
  }

  const relays = manifest.relays.filter(relay => relay.enabled);
  return {
    services: relays.map((relay, index) => ({
      name: "provider-egress-" + relay.id,
      addr: listenHost + ":" + (manifest.proxyBasePort + index),
      handler: { type: "http", chain: "mullvad-chain-" + relay.id },
      listener: { type: "tcp" },
    })),
    chains: relays.map(relay => ({
      name: "mullvad-chain-" + relay.id,
      hops: [{
        name: "mullvad-hop-" + relay.id,
        nodes: [{
          name: "mullvad-socks5-" + relay.id,
          addr: relay.hostname + ":" + relay.port,
          connector: { type: "socks5" },
          dialer: { type: "tcp" },
        }],
      }],
    })),
  };
}
