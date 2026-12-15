import type { PrismaClient } from "@prisma/client";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { Env } from "../config/env.js";
import { generate128BitToken, hashPassword, sha256Hex, verifyPassword } from "../lib/crypto.js";
import {
  isCookieSecure,
  makeRequireOperator,
  requireCsrf,
  SESSION_COOKIE_NAME,
} from "../lib/session-guard.js";

// Precomputed dummy Argon2id hash so non-existent emails spend comparable CPU time.
const DUMMY_PASSWORD_HASH =
  "$argon2id$v=19$m=19456,t=2,p=1$AAAAAAAAAAAAAAAAAAAAAA$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";

const loginBodySchema = z.object({
  email: z.string().trim().email().max(254),
  password: z.string().min(1).max(128),
});

const resetRequestBodySchema = z.object({
  email: z.string().trim().email().max(254),
});

const resetConfirmBodySchema = z.object({
  token: z.string().trim().min(16).max(256),
  newPassword: z.string().min(8, "Password must be at least 8 characters").max(128),
});

export interface PasswordResetLinkPayload {
  operatorId: string;
  email: string;
  resetUrl: string;
  token: string;
}

export interface AuthRouteDeps {
  prisma: PrismaClient;
  env: Env;
  onPasswordResetLink?: (payload: PasswordResetLinkPayload) => void | Promise<void>;
}

/** Registers operator authentication, session, CSRF, and password reset routes. */
export async function registerAuthRoutes(app: FastifyInstance, deps: AuthRouteDeps): Promise<void> {
  const { prisma, env, onPasswordResetLink } = deps;
  const requireOperator = makeRequireOperator(prisma);
  const secureCookie = isCookieSecure(env);

  app.post(
    "/auth/login",
    {
      config: {
        rateLimit: {
          hook: "preHandler",
          max: env.LOGIN_RATE_LIMIT_MAX,
          timeWindow: env.LOGIN_RATE_LIMIT_WINDOW_MS,
          keyGenerator: (request) => {
            const body = request.body as { email?: unknown } | undefined;
            const emailPart =
              typeof body?.email === "string" ? body.email.trim().toLowerCase() : "unknown";
            return `login:${request.ip}:${emailPart}`;
          },
        },
      },
    },
    async (request, reply) => {
      const { email, password } = loginBodySchema.parse(request.body);
      const normalizedEmail = email.toLowerCase();

      const operator = await prisma.operator.findUnique({
        where: { email: normalizedEmail },
      });

      const valid = operator
        ? await verifyPassword(operator.passwordHash, password)
        : await verifyPassword(DUMMY_PASSWORD_HASH, password).then(() => false);

      if (!operator || !valid) {
        return reply.status(401).send({ error: "Invalid email or password" });
      }

      const rawSessionToken = generate128BitToken();
      const csrfToken = generate128BitToken();
      const expiresAt = new Date(Date.now() + env.SESSION_TTL_HOURS * 3_600_000);

      await prisma.$transaction(async (tx) => {
        await tx.operatorSession.create({
          data: {
            tokenHash: sha256Hex(rawSessionToken),
            csrfToken,
            operatorId: operator.id,
            expiresAt,
          },
        });

        await tx.activityLog.create({
          data: {
            action: "Operator signed in",
            assetRef: "—",
            details: "Session started",
            actor: operator.name,
          },
        });
      });

      reply.setCookie(SESSION_COOKIE_NAME, rawSessionToken, {
        httpOnly: true,
        secure: secureCookie,
        sameSite: "lax",
        path: "/",
        expires: expiresAt,
        ...(env.COOKIE_DOMAIN ? { domain: env.COOKIE_DOMAIN } : {}),
      });

      return reply.status(200).send({
        operator: {
          id: operator.id,
          email: operator.email,
          name: operator.name,
        },
        csrfToken,
      });
    },
  );

  app.get(
    "/auth/me",
    {
      preHandler: [requireOperator],
    },
    async (request) => {
      const operator = request.operator!;
      return {
        operator: {
          id: operator.id,
          email: operator.email,
          name: operator.name,
        },
        csrfToken: operator.csrfToken,
      };
    },
  );

  app.post(
    "/auth/logout",
    {
      preHandler: [requireOperator, requireCsrf],
    },
    async (request, reply) => {
      const operator = request.operator!;

      await prisma.operatorSession.update({
        where: { id: operator.sessionId },
        data: { revokedAt: new Date() },
      });

      reply.clearCookie(SESSION_COOKIE_NAME, {
        httpOnly: true,
        secure: secureCookie,
        sameSite: "lax",
        path: "/",
        ...(env.COOKIE_DOMAIN ? { domain: env.COOKIE_DOMAIN } : {}),
      });

      return reply.status(200).send({ ok: true });
    },
  );

  app.post(
    "/auth/password-reset/request",
    {
      config: {
        rateLimit: {
          hook: "preHandler",
          max: env.LOGIN_RATE_LIMIT_MAX,
          timeWindow: env.LOGIN_RATE_LIMIT_WINDOW_MS,
        },
      },
    },
    async (request, reply) => {
      const { email } = resetRequestBodySchema.parse(request.body);
      const operator = await prisma.operator.findUnique({
        where: { email: email.toLowerCase() },
        select: { id: true, email: true, name: true },
      });

      if (operator) {
        const rawToken = generate128BitToken();
        const expiresAt = new Date(Date.now() + 30 * 60_000);

        await prisma.passwordResetToken.create({
          data: {
            tokenHash: sha256Hex(rawToken),
            operatorId: operator.id,
            expiresAt,
          },
        });

        const base = env.APP_URL.replace(/\/$/, "");
        const resetUrl = `${base}/auth/reset?token=${encodeURIComponent(rawToken)}`;
        await onPasswordResetLink?.({
          operatorId: operator.id,
          email: operator.email,
          resetUrl,
          token: rawToken,
        });
      }

      return reply.status(202).send({
        ok: true,
        message: "If that account exists, a password reset link has been issued.",
      });
    },
  );

  app.post(
    "/auth/password-reset/confirm",
    {
      config: {
        rateLimit: {
          hook: "preHandler",
          max: env.LOGIN_RATE_LIMIT_MAX,
          timeWindow: env.LOGIN_RATE_LIMIT_WINDOW_MS,
        },
      },
    },
    async (request, reply) => {
      const { token, newPassword } = resetConfirmBodySchema.parse(request.body);
      const tokenHash = sha256Hex(token);

      const resetRecord = await prisma.passwordResetToken.findUnique({
        where: { tokenHash },
        include: {
          operator: { select: { id: true, name: true } },
        },
      });

      if (
        !resetRecord ||
        resetRecord.usedAt !== null ||
        resetRecord.expiresAt.getTime() <= Date.now()
      ) {
        return reply.status(400).send({ error: "Invalid or expired password reset token" });
      }

      const nextHash = await hashPassword(newPassword);
      const now = new Date();

      await prisma.$transaction(async (tx) => {
        const claimed = await tx.passwordResetToken.updateMany({
          where: { id: resetRecord.id, usedAt: null },
          data: { usedAt: now },
        });
        if (claimed.count === 0) {
          throw new Error("Token already used");
        }

        await tx.operator.update({
          where: { id: resetRecord.operatorId },
          data: { passwordHash: nextHash },
        });

        await tx.operatorSession.updateMany({
          where: { operatorId: resetRecord.operatorId, revokedAt: null },
          data: { revokedAt: now },
        });

        await tx.activityLog.create({
          data: {
            action: "Password reset",
            assetRef: "—",
            details: "Password reset via one-time link; active sessions revoked",
            actor: resetRecord.operator.name,
          },
        });
      });

      return reply.status(200).send({ ok: true });
    },
  );
}
