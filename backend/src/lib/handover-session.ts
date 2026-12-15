import { createHmac } from "node:crypto";
import type { FastifyReply, FastifyRequest } from "fastify";
import type { Env } from "../config/env.js";
import { constantTimeEqual, sha256Hex } from "./crypto.js";
import { isCookieSecure } from "./session-guard.js";

export const HANDOVER_COOKIE_NAME = "simdesk_handover";
export const HANDOVER_COOKIE_TTL_SECONDS = 15 * 60;

interface HandoverCookiePayload {
  t: string;
  exp: number;
}

function cookieSigningKey(env: Env): string {
  return sha256Hex(`simdesk-handover-session:${env.DATABASE_URL}`);
}

/** Signs an opaque handover token into a short-lived (15 min) cookie value. */
export function signHandoverSessionCookie(
  token: string,
  env: Env,
  nowMs: number = Date.now(),
): string {
  const payload: HandoverCookiePayload = {
    t: token,
    exp: nowMs + HANDOVER_COOKIE_TTL_SECONDS * 1000,
  };
  const encoded = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const sig = createHmac("sha256", cookieSigningKey(env)).update(encoded, "utf8").digest("hex");
  return `${encoded}.${sig}`;
}

/** Verifies the short-lived handover cookie and returns the handover token or null. */
export function verifyHandoverSessionCookie(
  cookieValue: string | undefined,
  env: Env,
  nowMs: number = Date.now(),
): string | null {
  if (!cookieValue) return null;
  const dot = cookieValue.indexOf(".");
  if (dot <= 0) return null;
  const encoded = cookieValue.slice(0, dot);
  const sig = cookieValue.slice(dot + 1);
  if (!encoded || !sig) return null;

  const expectedSig = createHmac("sha256", cookieSigningKey(env))
    .update(encoded, "utf8")
    .digest("hex");
  if (!constantTimeEqual(sig, expectedSig)) {
    return null;
  }

  try {
    const parsed = JSON.parse(
      Buffer.from(encoded, "base64url").toString("utf8"),
    ) as Partial<HandoverCookiePayload>;
    if (
      typeof parsed.t !== "string" ||
      parsed.t.length === 0 ||
      typeof parsed.exp !== "number" ||
      parsed.exp <= nowMs
    ) {
      return null;
    }
    return parsed.t;
  } catch {
    return null;
  }
}

/** Attaches the 15-minute httpOnly SameSite=Lax handover verification cookie to the response. */
export function setHandoverSessionCookie(reply: FastifyReply, token: string, env: Env): void {
  reply.setCookie(HANDOVER_COOKIE_NAME, signHandoverSessionCookie(token, env), {
    path: "/",
    httpOnly: true,
    sameSite: "lax",
    secure: isCookieSecure(env),
    maxAge: HANDOVER_COOKIE_TTL_SECONDS,
    ...(env.COOKIE_DOMAIN ? { domain: env.COOKIE_DOMAIN } : {}),
  });
}

/** Reads the verified handover token from the request's httpOnly session cookie, if present. */
export function readHandoverTokenFromCookie(request: FastifyRequest, env: Env): string | null {
  const raw = request.cookies?.[HANDOVER_COOKIE_NAME];
  return verifyHandoverSessionCookie(raw, env);
}
