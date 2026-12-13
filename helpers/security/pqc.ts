import {
  generatePqcKemKeyPair as generateNativeKeyPair,
  getPqcSigningPublicKey as getNativeSigningPublicKey,
  pqcActiveKeyId as getNativeActiveKeyId,
  signPqcMessage as signNativeMessage,
  verifyPqcMessage as verifyNativeMessage,
  unwrapPqcSecret as unwrapNativeSecret,
  wrapPqcSecret as wrapNativeSecret,
  type PqcKemKeyPair,
  type PqcWrappedSecret,
} from "../../src/utility/database/libsql/libsql-client.js";

export type { PqcKemKeyPair, PqcWrappedSecret };

const PRIVATE_KEY_BYTES = 2400;
const PUBLIC_KEY_BYTES = 1184;

function decodeCanonicalBase64Url(value: string): Buffer {
  if (!/^[A-Za-z0-9_-]+$/.test(value)) throw new Error("The PQC key contains invalid base64url characters.");
  const decoded = Buffer.from(value, "base64url");
  if (decoded.toString("base64url") !== value) {
    decoded.fill(0);
    throw new Error("The PQC key is not canonical base64url.");
  }
  return decoded;
}

/** Validate the key ring shape before database startup; native startup checks the key-pair consistency. */
export function validatePqcEncryptionConfig(env: NodeJS.ProcessEnv = process.env): void {
  const raw = env.DATABASE_PQC_KEM_KEYS?.trim() ?? "";
  const active = env.DATABASE_PQC_ACTIVE_KEY_ID?.trim() ?? "";
  if (!raw || !/^[A-Za-z0-9_-]{1,32}$/.test(active)) {
    throw new Error("DATABASE_PQC_KEM_KEYS and DATABASE_PQC_ACTIVE_KEY_ID are required.");
  }
  const ids = new Set<string>();
  for (const entry of raw.split(",").map(value => value.trim()).filter(Boolean)) {
    const fields = entry.split(":");
    if (fields.length !== 3 || !/^[A-Za-z0-9_-]{1,32}$/.test(fields[0] ?? "")) {
      throw new Error("DATABASE_PQC_KEM_KEYS must use key-id:private-key:public-key entries.");
    }
    const id = fields[0]!;
    if (ids.has(id)) throw new Error("DATABASE_PQC_KEM_KEYS contains a duplicate key ID.");
    ids.add(id);
    const privateKey = decodeCanonicalBase64Url(fields[1]!);
    try {
      const publicKey = decodeCanonicalBase64Url(fields[2]!);
      try {
        if (privateKey.length !== PRIVATE_KEY_BYTES || publicKey.length !== PUBLIC_KEY_BYTES) {
          throw new Error("ML-KEM-768 requires a 2400-byte private key and a 1184-byte public key.");
        }
        if (ids.size > 8) throw new Error("At most eight ML-KEM-768 key pairs may be retained for rotation.");
      } finally {
        publicKey.fill(0);
      }
    } finally {
      privateKey.fill(0);
    }
  }
  if (!ids.has(active)) throw new Error("DATABASE_PQC_ACTIVE_KEY_ID must identify a key in DATABASE_PQC_KEM_KEYS.");
  if (env === process.env && getNativeActiveKeyId() !== active) {
    throw new Error("The native ML-KEM key ring does not match DATABASE_PQC_ACTIVE_KEY_ID.");
  }
}

export function generatePqcKemKeyPair(): PqcKemKeyPair {
  return generateNativeKeyPair();
}

export function activePqcKemKeyId(): string {
  return getNativeActiveKeyId();
}

export function wrapPqcSecret(secret: Uint8Array, context: string): PqcWrappedSecret {
  return wrapNativeSecret(secret, context);
}

export function unwrapPqcSecret(envelope: PqcWrappedSecret, context: string): Buffer {
  return unwrapNativeSecret(envelope, context);
}

/** FIPS 204 ML-DSA-65 signs application attestations; it is not an encryption primitive. */
export function signPqcMessage(context: string, message: string): string {
  return signNativeMessage(context, message);
}

export function verifyPqcMessage(context: string, message: string, signature: string): boolean {
  return verifyNativeMessage(context, message, signature);
}

export function getPqcSigningPublicKey(keyId: string): string {
  return getNativeSigningPublicKey(keyId);
}
