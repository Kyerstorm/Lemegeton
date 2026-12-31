import test from "node:test";
import assert from "node:assert/strict";
import { configureProviderNetwork, providerNetworkStatus } from "@/helpers/integration/provider-network.js";

test("configures public DNS resolvers and clears cached lookup state", () => {
  configureProviderNetwork({ dnsServers: ["1.1.1.1", "2606:4700:4700::1111", "1.1.1.1"] });
  assert.deepEqual(providerNetworkStatus(), {
    dnsServers: ["1.1.1.1", "2606:4700:4700::1111"],
    cachedHostnames: 0,
    pendingLookups: 0,
  });

  configureProviderNetwork();
  assert.deepEqual(providerNetworkStatus(), {
    dnsServers: [],
    cachedHostnames: 0,
    pendingLookups: 0,
  });
});

test("rejects private and malformed DNS resolver addresses", () => {
  assert.throws(
    () => configureProviderNetwork({ dnsServers: ["192.168.1.1"] }),
    /public unicast IP addresses/,
  );
  assert.throws(
    () => configureProviderNetwork({ dnsServers: ["resolver.example"] }),
    /public unicast IP addresses/,
  );
  assert.throws(
    () => configureProviderNetwork({
      dnsServers: ["1.1.1.1", "8.8.8.8", "9.9.9.9", "1.0.0.1", "8.8.4.4", "149.112.112.112", "76.76.2.0", "76.76.10.0", "208.67.222.222"],
    }),
    /public unicast IP addresses/,
  );
});
