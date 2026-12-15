import type { PrismaClient } from "@prisma/client";
import type { FastifyInstance } from "fastify";
import { BILL_NO_USAGE_BANNER } from "../bills/constants.js";
import { makeRequireOperator, requireCsrf } from "../lib/session-guard.js";
import {
  generateReportBodySchema,
  generateReportDownload,
  ReportGenerationError,
} from "../reports/generator.js";

/** Registers report generation (POST /reports) and recent downloads (GET /reports/recent). */
export async function registerReportRoutes(
  app: FastifyInstance,
  deps: { prisma: PrismaClient },
): Promise<void> {
  const { prisma } = deps;
  const requireOperator = makeRequireOperator(prisma);

  app.post(
    "/reports",
    {
      preHandler: [requireOperator, requireCsrf],
    },
    async (request, reply) => {
      const input = generateReportBodySchema.parse(request.body);
      const operator = request.operator!;

      try {
        const result = await generateReportDownload(prisma, input, operator.name);
        return reply
          .status(200)
          .header("Content-Type", result.contentType)
          .header("Content-Disposition", `attachment; filename="${result.fileName}"`)
          .header("X-Report-Id", result.record.id)
          .header("X-Row-Count", String(result.rowCount))
          .send(result.buffer);
      } catch (err) {
        if (err instanceof ReportGenerationError) {
          return reply.status(err.statusCode).send({ error: err.message });
        }
        throw err;
      }
    },
  );

  app.get(
    "/reports/recent",
    {
      preHandler: [requireOperator],
    },
    async () => {
      const downloads = await prisma.reportDownload.findMany({
        orderBy: { createdAt: "desc" },
        take: 25,
      });

      return {
        downloads: downloads.map((d) => ({
          id: d.id,
          file: d.fileName,
          report: d.report,
          groupBy: d.groupBy,
          format: d.format,
          rangeFrom: d.rangeFrom,
          rangeTo: d.rangeTo,
          departments: d.departments,
          rowCount: d.rowCount,
          person: d.generatedBy,
          createdAt: d.createdAt.toISOString(),
        })),
        banner: BILL_NO_USAGE_BANNER,
      };
    },
  );
}
