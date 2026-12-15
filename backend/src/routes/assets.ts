import { AssetStatus, AssetType, Prisma, ReturnCondition, type PrismaClient } from "@prisma/client";
import type { FastifyInstance } from "fastify";
import QRCode from "qrcode";
import { z } from "zod";
import type { Env } from "../config/env.js";
import {
  duplicateCheckQuerySchema,
  formatStatusLabel,
  listAssetsQuerySchema,
  normalizeAssetStatus,
  registerAssetBodySchema,
  returnAssetBodySchema,
  statusPatchBodySchema,
} from "../lib/asset-validation.js";
import { allocateAssetId } from "../lib/id-sequence.js";
import { maskAssetResponse } from "../lib/masking.js";
import { makeRequireOperator, requireCsrf } from "../lib/session-guard.js";

const assetParamsSchema = z.object({
  id: z.string().trim().min(1).max(64),
});

const revealBodySchema = z
  .object({
    field: z.enum(["number", "imei", "iccid"]).optional(),
  })
  .optional();

const HOLDER_SELECT = {
  id: true,
  name: true,
  employeeId: true,
  department: true,
  designation: true,
  mobile: true,
} as const;

/** Builds the short permanent QR resolver URL matching handoverUrl() in frontend/src/lib/store.ts. */
export function buildHandoverArrivalUrl(publicAppUrl: string, assetId: string): string {
  const base = publicAppUrl.replace(/\/$/, "");
  return `${base}/s/${encodeURIComponent(assetId)}`;
}

function splitCsv(raw?: string): string[] {
  if (!raw) return [];
  return raw
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

/** Registers asset registration, duplicate-check, search/filter, QR, status, return, and reveal routes. */
export async function registerAssetRoutes(
  app: FastifyInstance,
  deps: { prisma: PrismaClient; env: Env },
): Promise<void> {
  const { prisma, env } = deps;
  const requireOperator = makeRequireOperator(prisma);

  app.get(
    "/assets/duplicate-check",
    {
      preHandler: [requireOperator],
    },
    async (request) => {
      const { field, value } = duplicateCheckQuerySchema.parse(request.query);

      const where: Prisma.AssetWhereUniqueInput =
        field === "number"
          ? { number: value }
          : field === "iccid"
            ? { iccid: value }
            : { imei: value };

      const existing = await prisma.asset.findUnique({
        where,
        include: { holder: { select: HOLDER_SELECT } },
      });

      return {
        duplicate: Boolean(existing),
        asset: existing ? maskAssetResponse(existing) : null,
      };
    },
  );

  app.post(
    "/assets",
    {
      preHandler: [requireOperator, requireCsrf],
    },
    async (request, reply) => {
      const input = registerAssetBodySchema.parse(request.body);
      const operator = request.operator!;

      if (input.type === "SIM") {
        const dupIccid = await prisma.asset.findUnique({
          where: { iccid: input.iccid },
          select: { id: true },
        });
        if (dupIccid) {
          return reply.status(409).send({
            error: "This ICCID is already registered.",
            duplicateAssetId: dupIccid.id,
            field: "iccid",
          });
        }

        const dupNumber = await prisma.asset.findUnique({
          where: { number: input.number },
          select: { id: true },
        });
        if (dupNumber) {
          return reply.status(409).send({
            error: "This number is already registered.",
            duplicateAssetId: dupNumber.id,
            field: "number",
          });
        }
      } else {
        const dupImei = await prisma.asset.findUnique({
          where: { imei: input.imei },
          select: { id: true },
        });
        if (dupImei) {
          return reply.status(409).send({
            error: "This IMEI is already registered.",
            duplicateAssetId: dupImei.id,
            field: "imei",
          });
        }
      }

      try {
        const asset = await prisma.$transaction(async (tx) => {
          const assetType = input.type === "SIM" ? AssetType.SIM : AssetType.MOBILE;
          const id = await allocateAssetId(tx, assetType);
          const dept = input.department
            ? await tx.department.findUnique({
                where: { name: input.department },
                select: { id: true },
              })
            : null;

          const created =
            input.type === "SIM"
              ? await tx.asset.create({
                  data: {
                    id,
                    type: AssetType.SIM,
                    status: input.status,
                    registeredAt: new Date(`${input.registrationDate}T09:00:00.000Z`),
                    number: input.number,
                    iccid: input.iccid,
                    operator: input.operator,
                    plan: input.plan,
                    charge: input.charge,
                    department: input.department ?? null,
                    departmentId: dept?.id ?? null,
                  },
                  include: { holder: { select: HOLDER_SELECT } },
                })
              : await tx.asset.create({
                  data: {
                    id,
                    type: AssetType.MOBILE,
                    status: input.status,
                    registeredAt: new Date(),
                    device: input.device,
                    imei: input.imei,
                    serial: input.serial ?? null,
                    purchaseDate: input.purchaseDate,
                    charge: input.charge ?? null,
                    department: input.department ?? null,
                    departmentId: dept?.id ?? null,
                  },
                  include: { holder: { select: HOLDER_SELECT } },
                });

          await tx.activityLog.create({
            data: {
              action: input.type === "SIM" ? "SIM created" : "Mobile registered",
              assetId: created.id,
              assetRef: created.id,
              details: input.type === "SIM" ? `${input.operator} ${input.plan}` : input.device,
              actor: operator.name,
            },
          });

          return created;
        });

        return reply.status(201).send({
          ok: true,
          asset: maskAssetResponse(asset),
        });
      } catch (err) {
        if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
          return reply.status(409).send({
            error: "An asset with this identifier is already registered.",
          });
        }
        throw err;
      }
    },
  );

  app.get(
    "/assets",
    {
      preHandler: [requireOperator],
    },
    async (request, reply) => {
      const query = listAssetsQuerySchema.parse(request.query);
      const conditions: Prisma.AssetWhereInput[] = [];

      if (query.type) {
        conditions.push({ type: query.type });
      }

      if (query.status && query.status.toLowerCase() !== "all") {
        if (query.status.toLowerCase() === "lost or damaged") {
          conditions.push({ status: { in: [AssetStatus.LOST, AssetStatus.DAMAGED] } });
        } else {
          const normalized = normalizeAssetStatus(query.status);
          if (!normalized) {
            return reply.status(400).send({ error: `Invalid status filter: ${query.status}` });
          }
          conditions.push({ status: normalized });
        }
      }

      const departments = splitCsv(query.department);
      if (departments.length > 0) {
        conditions.push({
          OR: [
            { holder: { department: { in: departments } } },
            { AND: [{ holderId: null }, { department: { in: departments } }] },
          ],
        });
      }

      const operators = splitCsv(query.operator);
      if (operators.length > 0) {
        conditions.push({ operator: { in: operators } });
      }

      if (query.employee) {
        conditions.push({
          holder: {
            OR: [
              { name: { contains: query.employee, mode: "insensitive" } },
              { employeeId: { contains: query.employee, mode: "insensitive" } },
            ],
          },
        });
      }

      if (query.dateFrom || query.dateTo) {
        const range: Prisma.DateTimeFilter = {};
        if (query.dateFrom) {
          range.gte = new Date(`${query.dateFrom}T00:00:00.000Z`);
        }
        if (query.dateTo) {
          range.lte = new Date(`${query.dateTo}T23:59:59.999Z`);
        }
        conditions.push(query.dateType === "issue" ? { issuedAt: range } : { registeredAt: range });
      }

      if (query.q) {
        const q = query.q;
        conditions.push({
          OR: [
            { id: { contains: q, mode: "insensitive" } },
            { number: { contains: q, mode: "insensitive" } },
            { iccid: { contains: q, mode: "insensitive" } },
            { imei: { contains: q, mode: "insensitive" } },
            { device: { contains: q, mode: "insensitive" } },
            { operator: { contains: q, mode: "insensitive" } },
            { plan: { contains: q, mode: "insensitive" } },
            { department: { contains: q, mode: "insensitive" } },
            { holder: { name: { contains: q, mode: "insensitive" } } },
            { holder: { employeeId: { contains: q, mode: "insensitive" } } },
          ],
        });
      }

      const where: Prisma.AssetWhereInput = conditions.length > 0 ? { AND: conditions } : {};
      const orderBy: Prisma.AssetOrderByWithRelationInput[] =
        query.sortBy === "id"
          ? [{ id: query.sortDir }]
          : [{ [query.sortBy]: query.sortDir }, { id: "asc" }];

      const [assets, total] = await Promise.all([
        prisma.asset.findMany({
          where,
          include: { holder: { select: HOLDER_SELECT } },
          orderBy,
          skip: (query.page - 1) * query.limit,
          take: query.limit,
        }),
        prisma.asset.count({ where }),
      ]);

      return {
        assets: assets.map(maskAssetResponse),
        total,
        page: query.page,
        limit: query.limit,
        totalPages: Math.max(1, Math.ceil(total / query.limit)),
      };
    },
  );

  app.get(
    "/assets/:id",
    {
      preHandler: [requireOperator],
    },
    async (request, reply) => {
      const { id } = assetParamsSchema.parse(request.params);

      const [asset, history] = await Promise.all([
        prisma.asset.findUnique({
          where: { id },
          include: { holder: { select: HOLDER_SELECT } },
        }),
        prisma.activityLog.findMany({
          where: { assetId: id },
          orderBy: { ts: "desc" },
          take: 50,
          select: {
            id: true,
            ts: true,
            action: true,
            assetId: true,
            assetRef: true,
            details: true,
            actor: true,
          },
        }),
      ]);

      if (!asset) {
        return reply.status(404).send({ error: "Asset not found" });
      }

      return {
        asset: maskAssetResponse(asset),
        history: history.map((entry) => ({
          ...entry,
          ts: entry.ts.toISOString(),
        })),
        qrUrl: buildHandoverArrivalUrl(env.PUBLIC_APP_URL, asset.id),
      };
    },
  );

  app.get(
    "/assets/:id/qr.png",
    {
      preHandler: [requireOperator],
    },
    async (request, reply) => {
      const { id } = assetParamsSchema.parse(request.params);
      const asset = await prisma.asset.findUnique({
        where: { id },
        select: { id: true },
      });

      if (!asset) {
        return reply.status(404).send({ error: "Asset not found" });
      }

      const qrUrl = buildHandoverArrivalUrl(env.PUBLIC_APP_URL, asset.id);
      const pngBuffer = await QRCode.toBuffer(qrUrl, {
        type: "png",
        width: 600,
        margin: 4,
        errorCorrectionLevel: "M",
      });

      return reply
        .header("Content-Type", "image/png")
        .header("Cache-Control", "private, max-age=300")
        .send(pngBuffer);
    },
  );

  app.patch(
    "/assets/:id/status",
    {
      preHandler: [requireOperator, requireCsrf],
    },
    async (request, reply) => {
      const { id } = assetParamsSchema.parse(request.params);
      const { status, reason } = statusPatchBodySchema.parse(request.body);
      const operator = request.operator!;

      const result = await prisma.$transaction(async (tx) => {
        const current = await tx.asset.findUnique({
          where: { id },
          include: { holder: { select: HOLDER_SELECT } },
        });

        if (!current) {
          return { kind: "not_found" as const };
        }

        if (current.status === status) {
          return { kind: "noop" as const, asset: current };
        }

        const now = new Date();
        const clearHolder = status === AssetStatus.AVAILABLE;

        const updated = await tx.asset.update({
          where: { id },
          data: {
            status,
            ...(clearHolder ? { holderId: null, issuedAt: null, dueDate: null } : {}),
          },
          include: { holder: { select: HOLDER_SELECT } },
        });

        if (clearHolder) {
          await tx.assignment.updateMany({
            where: { assetId: id, returnedAt: null },
            data: { returnedAt: now },
          });
        } else if (status === AssetStatus.LOST) {
          await tx.assignment.updateMany({
            where: { assetId: id, returnedAt: null, lostAt: null },
            data: { lostAt: now },
          });
        } else if (status === AssetStatus.DAMAGED) {
          await tx.assignment.updateMany({
            where: { assetId: id, returnedAt: null, damagedAt: null },
            data: { damagedAt: now, condition: ReturnCondition.DAMAGED },
          });
        }

        const details = `${formatStatusLabel(current.status)} to ${formatStatusLabel(status)}.${reason ? ` ${reason}` : ""}`;

        await tx.activityLog.create({
          data: {
            action: "Status changed",
            assetId: id,
            assetRef: id,
            details,
            actor: operator.name,
          },
        });

        return { kind: "updated" as const, asset: updated };
      });

      if (result.kind === "not_found") {
        return reply.status(404).send({ error: "Asset not found" });
      }

      return reply.status(200).send({
        asset: maskAssetResponse(result.asset),
        changed: result.kind === "updated",
      });
    },
  );

  app.post(
    "/assets/:id/return",
    {
      preHandler: [requireOperator, requireCsrf],
    },
    async (request, reply) => {
      const { id } = assetParamsSchema.parse(request.params);
      const body = returnAssetBodySchema.parse(request.body ?? {});
      const note = body?.note ?? "Recorded by the operator";
      const operator = request.operator!;

      const result = await prisma.$transaction(async (tx) => {
        const current = await tx.asset.findUnique({
          where: { id },
          include: { holder: { select: HOLDER_SELECT } },
        });

        if (!current) {
          return { kind: "not_found" as const };
        }

        if (current.status !== AssetStatus.ISSUED) {
          return { kind: "not_issued" as const };
        }

        const now = new Date();
        const who = current.holder?.name ?? "employee";

        const updated = await tx.asset.update({
          where: { id },
          data: {
            status: AssetStatus.AVAILABLE,
            holderId: null,
            issuedAt: null,
            dueDate: null,
          },
          include: { holder: { select: HOLDER_SELECT } },
        });

        await tx.assignment.updateMany({
          where: { assetId: id, returnedAt: null },
          data: {
            returnedAt: now,
            condition: ReturnCondition.GOOD,
            note,
          },
        });

        await tx.activityLog.create({
          data: {
            action: "Returned",
            assetId: id,
            assetRef: id,
            details: `Returned by ${who}. ${note}`,
            actor: operator.name,
          },
        });

        return { kind: "returned" as const, asset: updated };
      });

      if (result.kind === "not_found") {
        return reply.status(404).send({ error: "Asset not found" });
      }
      if (result.kind === "not_issued") {
        return reply.status(409).send({ error: "Only Issued assets can be returned." });
      }

      return reply.status(200).send({
        asset: maskAssetResponse(result.asset),
      });
    },
  );

  app.post(
    "/assets/:id/reveal",
    {
      preHandler: [requireOperator, requireCsrf],
    },
    async (request, reply) => {
      const { id } = assetParamsSchema.parse(request.params);
      const parsedBody = revealBodySchema.parse(request.body ?? {});
      const operator = request.operator!;

      const asset = await prisma.asset.findUnique({
        where: { id },
        select: {
          id: true,
          type: true,
          number: true,
          imei: true,
          iccid: true,
        },
      });

      if (!asset) {
        return reply.status(404).send({ error: "Asset not found" });
      }

      const field = parsedBody?.field ?? (asset.type === AssetType.SIM ? "number" : "imei");
      const value = asset[field];

      if (!value) {
        return reply.status(404).send({ error: `Field ${field} is not set on this asset` });
      }

      await prisma.activityLog.create({
        data: {
          action: "Number revealed",
          assetId: asset.id,
          assetRef: asset.id,
          details: `Full ${field} revealed on screen`,
          actor: operator.name,
        },
      });

      return reply.status(200).send({
        id: asset.id,
        field,
        value,
      });
    },
  );
}
