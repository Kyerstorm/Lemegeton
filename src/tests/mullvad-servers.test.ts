import assert from "node:assert/strict";
import test from "node:test";
import {
  buildGostConfig,
  getMullvadEgressRoutes,
  parseMullvadServerManifest,
} from "@/helpers/integration/mullvad-servers.js";

test("Mullvad manifest creates one GOST listener and provider route per enabled relay", () => {
  const manifest = parseMullvadServerManifest({
    version: 1,
    proxyBasePort: 18_080,
    relays: [
      { id: "se-mma-004", hostname: "se-mma-wg-socks5-004.relays.mullvad.net" },
      { id: "nl-1", hostname: "nl1-wg-socks5-001.relays.mullvad.net", enabled: false },
      { id: "se-mma-005", hostname: "se-mma-wg-socks5-005.relays.mullvad.net", port: 1080 },
    ],
  });

  assert.deepEqual(
    getMullvadEgressRoutes(manifest).map(route => [route.id, route.proxyUrl]),
    [
      ["se-mma-004", "http://mullvad-vpn:18080"],
      ["se-mma-005", "http://mullvad-vpn:18081"],
    ],
  );

  const gost = buildGostConfig(manifest);
  assert.deepEqual(gost.services.map(service => service.addr), [
    "0.0.0.0:18080",
    "0.0.0.0:18081",
  ]);
  assert.equal(gost.services.length, gost.chains.length);
  assert.equal(gost.chains[0]?.hops[0]?.nodes[0]?.connector.type, "socks5");
});

test("Mullvad manifest rejects non-Mullvad hosts and duplicate relays", () => {
  assert.throws(() => parseMullvadServerManifest({
    version: 1,
    relays: [{ id: "bad", hostname: "proxy.example.com" }],
  }), /Mullvad relay hostname/);

  assert.throws(() => parseMullvadServerManifest({
    version: 1,
    relays: [
      { id: "one", hostname: "se-mma-wg-socks5-004.relays.mullvad.net" },
      { id: "two", hostname: "se-mma-wg-socks5-004.relays.mullvad.net" },
    ],
  }), /unique/);
});

test("Mullvad proxy ports cannot exceed the Gluetun firewall range", () => {
  assert.throws(() => parseMullvadServerManifest({
    version: 1,
    proxyBasePort: 18_112,
    relays: [{ id: "one", hostname: "se-got-wg-socks5-001.relays.mullvad.net" }],
  }), /Gluetun firewall range/);

  assert.throws(() => parseMullvadServerManifest({
    version: 1,
    proxyBasePort: 18_111,
    relays: [
      { id: "one", hostname: "se-got-wg-socks5-001.relays.mullvad.net" },
      { id: "two", hostname: "se-got-wg-socks5-002.relays.mullvad.net" },
    ],
  }), /exceed the Gluetun firewall range/);
});

test("GOST listeners are restricted to loopback or the private container interface", () => {
  const manifest = parseMullvadServerManifest({
    version: 1,
    relays: [{ id: "one", hostname: "se-mma-wg-socks5-004.relays.mullvad.net" }],
  });
  assert.throws(
    () => buildGostConfig(manifest, "192.0.2.10"),
    /loopback or the private container interface/,
  );
});
