import multipart from "@fastify/multipart";
import { BillLineCategory, BillStatus, SavingStatus, type PrismaClient } from "@prisma/client";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { Env } from "../config/env.js";
import { makeRequireOperator, requireCsrf } from "../lib/session-guard.js";
import { BILL_NO_USAGE_BANNER, MAX_BILL_FILE_BYTES } from "../bills/constants.js";
import type { OcrExtractFn } from "../bills/parser.js";
import {
  applyManualBillMapping,
  BillServiceError,
  compareBillWithInventory,
  processBillParsing,
  serializeBillLine,
  serializeSaving,
} from "../bills/service.js";
import { BillUploadError, saveUploadedBillFile } from "../bills/storage.js";

const billIdParamSchema = z.object({
  id: z.string().trim().min(1).max(128),
});

const billLineIdParamSchema = z.object({
  lineId: z.string().trim().min(1).max(128),
});

const listBillsQuerySchema = z.object({
  month: z
    .string()
    .trim()
    .regex(/^\d{4}-(0[1-9]|1[0-2])$/, "month must be in YYYY-MM format")
    .optional(),
});

const mappingBodySchema = z.object({
  provider: z.string().trim().min(1).max(80).optional(),
  numberColumn: z.string().trim().min(1).max(120),
  amountColumn: z.string().trim().min(1).max(120),
  planColumn: z.string().trim().max(120).nullable().optional(),
  taxColumn: z.string().trim().max(120).nullable().optional(),
});

const reviewOrVerifyBodySchema = z.object({
  note: z.string().trim().max(500).optional(),
});

const compareBodySchema = z
  .object({
    now: z.string().datetime().optional(),
  })
  .optional();

function currentMonthString(): string {
  return new Date().toISOString().slice(0, 7);
}

/** Registers bill upload, column mapping, inventory comparison, review/verify, and savings routes. */
export async function registerBillRoutes(
  app: FastifyInstance,
  deps: {
    prisma: PrismaClient;
    env: Env;
    ocrExtract?: OcrExtractFn;
    onQueueParseBill?: (billId: string, actor: string) => Promise<void>;
  },
): Promise<void> {
  const { prisma, env, ocrExtract, onQueueParseBill } = deps;
  const requireOperator = makeRequireOperator(prisma);

  await app.register(async (scope) => {
    await scope.register(multipart, {
      limits: {
        files: 1,
        fileSize: MAX_BILL_FILE_BYTES + 1024,
      },
    });

    scope.post(
      "/bills",
      {
        preHandler: [requireOperator, requireCsrf],
      },
      async (request, reply) => {
        if (!request.isMultipart()) {
          return reply.status(400).send({
            error: "Upload must use multipart/form-data with a bill file.",
            banner: BILL_NO_USAGE_BANNER,
          });
        }

        const operator = request.operator!;
        let month = currentMonthString();
        let provider: string | undefined;
        let asyncMode = false;
        let fileBuffer: Buffer | null = null;
        let fileName = "";
        let mimeType = "";

        try {
          for await (const part of request.parts()) {
            if (part.type === "file") {
              fileName = part.filename || "bill.csv";
              mimeType = part.mimetype || "application/octet-stream";
              const chunks: Buffer[] = [];
              let totalBytes = 0;
              for await (const chunk of part.file) {
                const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
                totalBytes += buf.length;
                if (totalBytes > MAX_BILL_FILE_BYTES) {
                  throw new BillUploadError(413, "File exceeds the 20 MB maximum upload limit.");
                }
                chunks.push(buf);
              }
              if (part.file.truncated) {
                throw new BillUploadError(413, "File exceeds the 20 MB maximum upload limit.");
              }
              fileBuffer = Buffer.concat(chunks);
            } else if (part.fieldname === "month") {
              const rawMonth = String(part.value ?? "").trim();
              if (rawMonth) {
                if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(rawMonth)) {
                  return reply.status(400).send({
                    error: "month must be formatted as YYYY-MM",
                    banner: BILL_NO_USAGE_BANNER,
                  });
                }
                month = rawMonth;
              }
            } else if (part.fieldname === "provider") {
              const val = String(part.value ?? "").trim();
              if (val) provider = val.slice(0, 80);
            } else if (part.fieldname === "async") {
              asyncMode = String(part.value ?? "").toLowerCase() === "true";
            }
          }

          if (!fileBuffer) {
            return reply.status(400).send({
              error: "No bill file uploaded.",
              banner: BILL_NO_USAGE_BANNER,
            });
          }

          const saved = await saveUploadedBillFile({
            uploadDir: env.UPLOAD_DIR,
            originalFileName: fileName,
            buffer: fileBuffer,
            maxBytes: MAX_BILL_FILE_BYTES,
          });

          const created = await prisma.$transaction(async (tx) => {
            const bill = await tx.bill.create({
              data: {
                month,
                provider: provider ?? null,
                fileName: saved.safeOriginalName,
                mimeType,
                fileSizeBytes: saved.fileSizeBytes,
                storagePath: saved.storagePath,
                sha256: saved.sha256,
                status: BillStatus.READING,
              },
            });

            await tx.activityLog.create({
              data: {
                action: "Bill uploaded",
                assetRef: "—",
                details: `Uploaded bill ${saved.safeOriginalName} for ${month} (${saved.fileSizeBytes} bytes)`,
                actor: operator.name,
              },
            });

            return bill;
          });

          if (asyncMode && onQueueParseBill) {
            await onQueueParseBill(created.id, operator.name);
            return reply.status(202).send({
              bill: {
                id: created.id,
                month: created.month,
                provider: created.provider,
                fileName: created.fileName,
                status: created.status,
                statusMessage: created.statusMessage,
                lineCount: created.lineCount,
                totalBilled: Number(created.totalBilled),
                totalExpected: Number(created.totalExpected),
                uploadedAt: created.uploadedAt.toISOString(),
              },
              initialStatus: BillStatus.READING,
              banner: BILL_NO_USAGE_BANNER,
            });
          }

          const parsed = await processBillParsing(prisma, created.id, {
            uploadDir: env.UPLOAD_DIR,
            enableOcr: env.ENABLE_BILL_OCR === "true",
            ocrExtract,
            actor: operator.name,
          });

          return reply.status(201).send({
            bill: {
              id: parsed.id,
              month: parsed.month,
              provider: parsed.provider,
              fileName: parsed.fileName,
              status: parsed.status,
              statusMessage: parsed.statusMessage,
              ocrUsed: parsed.ocrUsed,
              lineCount: parsed.lineCount,
              totalBilled: Number(parsed.totalBilled),
              totalExpected: Number(parsed.totalExpected),
              uploadedAt: parsed.uploadedAt.toISOString(),
            },
            initialStatus: BillStatus.READING,
            preview: parsed.previewRows ?? null,
            banner: BILL_NO_USAGE_BANNER,
          });
        } catch (err) {
          if (err instanceof BillUploadError) {
            return reply.status(err.statusCode).send({
              error: err.message,
              banner: BILL_NO_USAGE_BANNER,
            });
          }
          if (err instanceof BillServiceError) {
            return reply.status(err.statusCode).send({
              error: err.message,
              banner: BILL_NO_USAGE_BANNER,
            });
          }
          const fastifyErr = err as { code?: string; statusCode?: number; message?: string };
          if (fastifyErr?.code === "FST_REQ_FILE_TOO_LARGE" || fastifyErr?.statusCode === 413) {
            return reply.status(413).send({
              error: "File exceeds the 20 MB maximum upload limit.",
              banner: BILL_NO_USAGE_BANNER,
            });
          }
          throw err;
        }
      },
    );
  });

  app.get(
    "/bills",
    {
      preHandler: [requireOperator],
    },
    async (request) => {
      const { month } = listBillsQuerySchema.parse(request.query);

      const bills = await prisma.bill.findMany({
        where: month ? { month } : {},
        orderBy: [{ month: "desc" }, { uploadedAt: "desc" }],
      });

      if (month && bills.length === 0) {
        return {
          month,
          status: "No bill uploaded",
          message: "No bill uploaded",
          bills: [],
          summary: {
            totalBilled: 0,
            totalExpected: 0,
            lineCount: 0,
          },
          banner: BILL_NO_USAGE_BANNER,
        };
      }

      const serialized = bills.map((b) => ({
        id: b.id,
        month: b.month,
        provider: b.provider,
        fileName: b.fileName,
        status: b.status,
        statusMessage: b.statusMessage,
        ocrUsed: b.ocrUsed,
        lineCount: b.lineCount,
        totalBilled: Number(b.totalBilled),
        totalExpected: Number(b.totalExpected),
        uploadedAt: b.uploadedAt.toISOString(),
        comparedAt: b.comparedAt?.toISOString() ?? null,
      }));

      const totalBilled = serialized.reduce((s, b) => s + b.totalBilled, 0);
      const totalExpected = serialized.reduce((s, b) => s + b.totalExpected, 0);
      const lineCount = serialized.reduce((s, b) => s + b.lineCount, 0);

      return {
        month: month ?? null,
        status: serialized[0]?.status ?? "No bill uploaded",
        bills: serialized,
        summary: {
          totalBilled: Math.round(totalBilled * 100) / 100,
          totalExpected: Math.round(totalExpected * 100) / 100,
          lineCount,
        },
        banner: BILL_NO_USAGE_BANNER,
      };
    },
  );

  app.get(
    "/bills/:id",
    {
      preHandler: [requireOperator],
    },
    async (request, reply) => {
      const { id } = billIdParamSchema.parse(request.params);
      const bill = await prisma.bill.findUnique({
        where: { id },
        include: {
          lines: {
            include: {
              asset: {
                select: {
                  id: true,
                  status: true,
                  operator: true,
                  plan: true,
                  holder: { select: { id: true, name: true, department: true } },
                },
              },
            },
            orderBy: { lineNumber: "asc" },
          },
          savings: {
            orderBy: { createdAt: "desc" },
          },
        },
      });

      if (!bill) {
        return reply.status(404).send({
          error: "Bill not found",
          banner: BILL_NO_USAGE_BANNER,
        });
      }

      return {
        bill: {
          id: bill.id,
          month: bill.month,
          provider: bill.provider,
          fileName: bill.fileName,
          status: bill.status,
          statusMessage: bill.statusMessage,
          ocrUsed: bill.ocrUsed,
          lineCount: bill.lineCount,
          totalBilled: Number(bill.totalBilled),
          totalExpected: Number(bill.totalExpected),
          uploadedAt: bill.uploadedAt.toISOString(),
          comparedAt: bill.comparedAt?.toISOString() ?? null,
          preview: bill.previewRows ?? null,
        },
        lines: bill.lines.map(serializeBillLine),
        savings: bill.savings.map(serializeSaving),
        counts: {
          matched: bill.lines.filter((l) => l.category === BillLineCategory.MATCHED).length,
          unmatched: bill.lines.filter((l) => l.category === BillLineCategory.UNMATCHED).length,
          exceptions: bill.lines.filter((l) => l.category === BillLineCategory.EXCEPTION).length,
        },
        banner: BILL_NO_USAGE_BANNER,
      };
    },
  );

  app.post(
    "/bills/:id/mapping",
    {
      preHandler: [requireOperator, requireCsrf],
    },
    async (request, reply) => {
      const { id } = billIdParamSchema.parse(request.params);
      const body = mappingBodySchema.parse(request.body);
      const operator = request.operator!;

      try {
        const updated = await applyManualBillMapping(prisma, id, {
          uploadDir: env.UPLOAD_DIR,
          provider: body.provider,
          numberColumn: body.numberColumn,
          amountColumn: body.amountColumn,
          planColumn: body.planColumn,
          taxColumn: body.taxColumn,
          actor: operator.name,
        });

        return reply.status(200).send({
          ok: true,
          bill: {
            id: updated.id,
            month: updated.month,
            provider: updated.provider,
            fileName: updated.fileName,
            status: updated.status,
            columnMappingId: updated.columnMappingId,
            lineCount: updated.lineCount,
            totalBilled: Number(updated.totalBilled),
          },
          preview: updated.previewRows ?? null,
          banner: BILL_NO_USAGE_BANNER,
        });
      } catch (err) {
        if (err instanceof BillServiceError) {
          return reply.status(err.statusCode).send({
            error: err.message,
            banner: BILL_NO_USAGE_BANNER,
          });
        }
        throw err;
      }
    },
  );

  app.post(
    "/bills/:id/compare",
    {
      preHandler: [requireOperator, requireCsrf],
    },
    async (request, reply) => {
      const { id } = billIdParamSchema.parse(request.params);
      const body = compareBodySchema.parse(request.body);
      const operator = request.operator!;
      const now = body?.now ? new Date(body.now) : new Date();

      try {
        const result = await compareBillWithInventory(prisma, id, operator.name, now);
        return reply.status(200).send(result);
      } catch (err) {
        if (err instanceof BillServiceError) {
          return reply.status(err.statusCode).send({
            error: err.message,
            banner: BILL_NO_USAGE_BANNER,
          });
        }
        throw err;
      }
    },
  );

  app.post(
    "/bill-lines/:lineId/review",
    {
      preHandler: [requireOperator, requireCsrf],
    },
    async (request, reply) => {
      const { lineId } = billLineIdParamSchema.parse(request.params);
      const { note } = reviewOrVerifyBodySchema.parse(request.body ?? {});
      const operator = request.operator!;

      const existing = await prisma.billLine.findUnique({
        where: { id: lineId },
        include: { bill: { select: { month: true, fileName: true } } },
      });

      if (!existing) {
        return reply.status(404).send({
          error: "Bill line not found",
          banner: BILL_NO_USAGE_BANNER,
        });
      }

      const now = new Date();
      const updated = await prisma.$transaction(async (tx) => {
        const row = await tx.billLine.update({
          where: { id: lineId },
          data: {
            reviewedAt: now,
            reviewedBy: operator.name,
            ...(note ? { manualNote: note } : {}),
          },
          include: {
            asset: {
              select: {
                id: true,
                status: true,
                operator: true,
                plan: true,
                holder: { select: { id: true, name: true, department: true } },
              },
            },
          },
        });

        await tx.activityLog.create({
          data: {
            action: "Bill line reviewed",
            assetId: existing.assetId,
            assetRef: existing.assetId ?? "—",
            details: `Reviewed line #${existing.lineNumber} on ${existing.bill.fileName} (${existing.bill.month})${note ? `: ${note}` : ""}`,
            actor: operator.name,
          },
        });

        return row;
      });

      return reply.status(200).send({
        ok: true,
        line: serializeBillLine(updated),
        banner: BILL_NO_USAGE_BANNER,
      });
    },
  );

  app.post(
    "/bill-lines/:lineId/verify",
    {
      preHandler: [requireOperator, requireCsrf],
    },
    async (request, reply) => {
      const { lineId } = billLineIdParamSchema.parse(request.params);
      const { note } = reviewOrVerifyBodySchema.parse(request.body ?? {});
      const operator = request.operator!;

      const existing = await prisma.billLine.findUnique({
        where: { id: lineId },
        include: { bill: { select: { month: true, fileName: true } } },
      });

      if (!existing) {
        return reply.status(404).send({
          error: "Bill line not found",
          banner: BILL_NO_USAGE_BANNER,
        });
      }

      const now = new Date();
      const updated = await prisma.$transaction(async (tx) => {
        const row = await tx.billLine.update({
          where: { id: lineId },
          data: {
            verified: true,
            verifiedAt: now,
            verifiedBy: operator.name,
            uncertain: false,
            ...(note ? { manualNote: note } : {}),
          },
          include: {
            asset: {
              select: {
                id: true,
                status: true,
                operator: true,
                plan: true,
                holder: { select: { id: true, name: true, department: true } },
              },
            },
          },
        });

        await tx.activityLog.create({
          data: {
            action: "Bill line verified",
            assetId: existing.assetId,
            assetRef: existing.assetId ?? "—",
            details: `Verified line #${existing.lineNumber} on ${existing.bill.fileName} (${existing.bill.month})${note ? `: ${note}` : ""}`,
            actor: operator.name,
          },
        });

        return row;
      });

      return reply.status(200).send({
        ok: true,
        line: serializeBillLine(updated),
        banner: BILL_NO_USAGE_BANNER,
      });
    },
  );

  app.get(
    "/savings",
    {
      preHandler: [requireOperator],
    },
    async () => {
      const savings = await prisma.saving.findMany({
        orderBy: [{ status: "asc" }, { month: "desc" }, { createdAt: "desc" }],
      });

      const pendingMonthly = savings
        .filter((s) => s.status === SavingStatus.PENDING)
        .reduce((acc, s) => acc + Number(s.monthlyAmount), 0);
      const realisedMonthly = savings
        .filter((s) => s.status === SavingStatus.REALISED)
        .reduce((acc, s) => acc + Number(s.monthlyAmount), 0);

      return {
        savings: savings.map(serializeSaving),
        totals: {
          pendingMonthly: Math.round(pendingMonthly * 100) / 100,
          realisedMonthly: Math.round(realisedMonthly * 100) / 100,
          pendingCount: savings.filter((s) => s.status === SavingStatus.PENDING).length,
          realisedCount: savings.filter((s) => s.status === SavingStatus.REALISED).length,
        },
        banner: BILL_NO_USAGE_BANNER,
      };
    },
  );

  app.get(
    "/column-mappings",
    {
      preHandler: [requireOperator],
    },
    async () => {
      const mappings = await prisma.columnMapping.findMany({
        orderBy: { provider: "asc" },
      });
      return { mappings, banner: BILL_NO_USAGE_BANNER };
    },
  );
}
