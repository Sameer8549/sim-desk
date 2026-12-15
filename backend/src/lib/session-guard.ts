import type { PrismaClient } from "@prisma/client";
import type { FastifyReply, FastifyRequest } from "fastify";
import type { Env } from "../config/env.js";
import { constantTimeEqual, sha256Hex } from "./crypto.js";

export const SESSION_COOKIE_NAME = "simdesk_session";
export const CSRF_HEADER_NAME = "x-csrf-token";

export interface AuthenticatedOperator {
  id: string;
  email: string;
  name: string;
  sessionId: string;
  csrfToken: string;
}

declare module "fastify" {
  interface FastifyRequest {
    operator?: AuthenticatedOperator;
  }
}

/** Determines whether session cookies require the Secure attribute. */
export function isCookieSecure(env: Env): boolean {
  if (env.COOKIE_SECURE === "true") return true;
  if (env.COOKIE_SECURE === "false") return false;
  return env.NODE_ENV !== "development";
}

/** Authenticates the incoming session cookie against OperatorSession. */
export function makeRequireOperator(prisma: PrismaClient) {
  return async function requireOperator(
    request: FastifyRequest,
    reply: FastifyReply,
  ): Promise<void> {
    const rawToken = request.cookies?.[SESSION_COOKIE_NAME];
    if (!rawToken) {
      await reply.status(401).send({ error: "Authentication required" });
      return;
    }

    const tokenHash = sha256Hex(rawToken);
    const session = await prisma.operatorSession.findUnique({
      where: { tokenHash },
      include: {
        operator: {
          select: { id: true, email: true, name: true },
        },
      },
    });

    if (!session || session.revokedAt !== null || session.expiresAt.getTime() <= Date.now()) {
      await reply.status(401).send({ error: "Invalid or expired session" });
      return;
    }

    request.operator = {
      id: session.operator.id,
      email: session.operator.email,
      name: session.operator.name,
      sessionId: session.id,
      csrfToken: session.csrfToken,
    };
  };
}

/** Enforces CSRF token header verification for cookie-authenticated mutations. */
export async function requireCsrf(request: FastifyRequest, reply: FastifyReply): Promise<void> {
  const operator = request.operator;
  if (!operator) {
    await reply.status(401).send({ error: "Authentication required" });
    return;
  }

  const rawHeader = request.headers[CSRF_HEADER_NAME];
  const headerToken = Array.isArray(rawHeader) ? rawHeader[0] : rawHeader;
  if (!headerToken || !constantTimeEqual(headerToken, operator.csrfToken)) {
    await reply.status(403).send({ error: "Invalid CSRF token" });
    return;
  }
}
