#!/usr/bin/env node
import { createRequire } from "node:module";
import { resolve } from "node:path";

const keyId = process.argv[2] ?? "primary";
if (!/^[A-Za-z0-9_-]{1,32}$/.test(keyId)) {
  process.stderr.write("Usage: node scripts/generate-pqc-keys.mjs [key-id]\n");
  process.exitCode = 2;
} else {
  try {
    const require = createRequire(resolve(process.cwd(), "package.json"));
    const native = require(resolve(process.cwd(), "build/Release/lemegeton_storage.node"));
    const pair = JSON.parse(native.generatePqcKemKeyPair());
    if (pair.algorithm !== "ML-KEM-768" || typeof pair.privateKey !== "string" || typeof pair.publicKey !== "string") {
      throw new Error("The native module returned an unexpected ML-KEM key pair.");
    }
    process.stdout.write(
      "DATABASE_PQC_KEM_KEYS=" + keyId + ":" + pair.privateKey + ":" + pair.publicKey + "\n" +
      "DATABASE_PQC_ACTIVE_KEY_ID=" + keyId + "\n",
    );
  } catch (error) {
    process.stderr.write((error instanceof Error ? error.message : "PQC key generation failed.") + "\n");
    process.exitCode = 1;
  }
}
