import { hash as argon2Hash, verify as argon2Verify, Algorithm } from "@node-rs/argon2";
import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";

const ARGON2ID_OPTIONS = {
  algorithm: Algorithm.Argon2id,
  memoryCost: 19_456, // 19 MiB (OWASP minimum recommendation for Argon2id)
  timeCost: 2,
  parallelism: 1,
} as const;

/** Hashes an operator password with Argon2id. */
export async function hashPassword(password: string): Promise<string> {
  return argon2Hash(password, ARGON2ID_OPTIONS);
}

/** Verifies an operator password against an Argon2id hash. */
export async function verifyPassword(passwordHash: string, password: string): Promise<boolean> {
  try {
    return await argon2Verify(passwordHash, password);
  } catch {
    return false;
  }
}

/** Generates a cryptographically random 128-bit (16-byte) URL-safe token. */
export function generate128BitToken(): string {
  return randomBytes(16).toString("base64url");
}

/** Computes a SHA-256 hex digest for storing opaque tokens at rest. */
export function sha256Hex(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

/** Constant-time equality check for equal-semantic strings (e.g., CSRF tokens, hashes). */
export function constantTimeEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.length !== bufB.length) {
    // Compare against dummy buffer of same length to avoid length timing leaks
    timingSafeEqual(bufA, bufA);
    return false;
  }
  return timingSafeEqual(bufA, bufB);
}

/**
 * Hashes a 6-digit handover verification code using a random 128-bit per-handover salt
 * and HMAC-SHA256, returning `<saltHex>:<digestHex>`.
 */
export function hashHandoverCode(code: string): string {
  const salt = randomBytes(16).toString("hex");
  const digest = createHmac("sha256", salt).update(code.trim(), "utf8").digest("hex");
  return `${salt}:${digest}`;
}

/**
 * Verifies a 6-digit handover code against `<saltHex>:<digestHex>` using constant-time compare.
 */
export function verifyHandoverCodeHash(code: string, storedHash: string): boolean {
  const parts = storedHash.split(":");
  if (parts.length !== 2) return false;
  const [salt, expectedDigest] = parts;
  if (!salt || !expectedDigest) return false;

  const actualDigest = createHmac("sha256", salt).update(code.trim(), "utf8").digest("hex");
  const expectedBuf = Buffer.from(expectedDigest, "hex");
  const actualBuf = Buffer.from(actualDigest, "hex");
  if (expectedBuf.length !== actualBuf.length || expectedBuf.length === 0) {
    return false;
  }
  return timingSafeEqual(actualBuf, expectedBuf);
}
