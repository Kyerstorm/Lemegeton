import assert from "node:assert/strict";
import test from "node:test";
import {
  fetchPublicPage,
  MAX_RESPONSE_BYTES,
  validatePublicHttpUrl,
} from "../../helpers/integration/web-scraper.js";
import { isPublicUnicastAddress } from "../../helpers/security/public-address.js";

test("URL parsing blocks non-canonical IPv4 spellings before any request", () => {
  const addresses = [
    "http://2130706433/",
    "http://0177.0.0.1/",
    "http://0x7f000001/",
    "http://127.1/",
    "http://0xA9FEA9FE/",
    "http://169.254.169.254/",
    "http://[::ffff:7f00:1]/",
    "http://[::ffff:a9fe:a9fe]/",
    "http://[fe80::1]/",
    "http://[fc00::1]/",
    "http://[2001:db8::1]/",
  ];

  for (const address of addresses) {
    assert.throws(
      () => validatePublicHttpUrl(address),
      (error: unknown) => error instanceof TypeError,
      address,
    );
  }
});

test("bounded address corpus fails closed across private and special-use networks", () => {
  const blocked = [
    "0.0.0.0",
    "10.0.0.1",
    "100.64.0.1",
    "100.127.255.254",
    "127.0.0.1",
    "169.254.169.254",
    "172.16.0.1",
    "172.31.255.254",
    "192.0.0.1",
    "192.0.2.1",
    "192.168.1.1",
    "198.18.0.1",
    "198.51.100.1",
    "203.0.113.1",
    "224.0.0.1",
    "255.255.255.255",
    "::",
    "::1",
    "fc00::1",
    "fdff:ffff::1",
    "fe80::1",
    "ff02::1",
    "2001::1",
    "2001:db8::1",
    "2002:0808:0808::1",
  ];

  for (const address of blocked) {
    assert.equal(isPublicUnicastAddress(address), false, address);
  }

  for (let thirdOctet = 0; thirdOctet < 256; thirdOctet += 1) {
    const address = "10.24." + thirdOctet + ".1";
    assert.equal(isPublicUnicastAddress(address), false, address);
  }

  for (let secondGroup = 0; secondGroup < 256; secondGroup += 1) {
    const address = "fd" + secondGroup.toString(16).padStart(2, "0") + "::1";
    assert.equal(isPublicUnicastAddress(address), false, address);
  }
});

test("redirects are revalidated on every hop and stop at the fixed hop limit", async () => {
  let calls = 0;
  const fetchImpl: typeof fetch = async () => {
    calls += 1;
    return new Response(null, {
      status: 302,
      headers: { location: "/next-" + calls },
    });
  };

  await assert.rejects(
    () => fetchPublicPage("https://example.com/start", { fetchImpl, retries: 0 }),
    /five-redirect limit/,
  );
  assert.equal(calls, 6);
});

test("callers cannot raise the scraper response ceiling", async () => {
  const body = new Uint8Array(MAX_RESPONSE_BYTES + 1);
  const fetchImpl: typeof fetch = async () => new Response(body, {
    status: 200,
    headers: { "content-type": "text/html" },
  });

  await assert.rejects(
    () => fetchPublicPage("https://example.com/large", {
      fetchImpl,
      maxResponseBytes: MAX_RESPONSE_BYTES * 64,
      includeText: false,
    }),
    new RegExp(String(MAX_RESPONSE_BYTES) + "-byte limit"),
  );
});

test("callers may lower the scraper response ceiling", async () => {
  const fetchImpl: typeof fetch = async () => new Response(new Uint8Array(1_025), {
    status: 200,
    headers: { "content-type": "text/html" },
  });

  await assert.rejects(
    () => fetchPublicPage("https://example.com/small-limit", {
      fetchImpl,
      maxResponseBytes: 1_024,
      includeText: false,
    }),
    /1024-byte limit/,
  );
});
