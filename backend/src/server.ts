import { buildApp } from "./app.js";
import { parseEnv } from "./config/env.js";
import { checkDatabaseHealth, createPrismaClient } from "./db/prisma.js";

async function main(): Promise<void> {
  const env = parseEnv();
  const prisma = createPrismaClient(env.DATABASE_URL);

  const app = await buildApp({
    env,
    prisma,
    checkDb: () => checkDatabaseHealth(prisma),
  });

  app.addHook("onClose", async () => {
    await prisma.$disconnect();
  });

  const shutdown = async (signal: string) => {
    app.log.info({ signal }, "Shutting down SIM Desk backend");
    try {
      await app.close();
      process.exit(0);
    } catch (err) {
      app.log.error({ err }, "Error during shutdown");
      process.exit(1);
    }
  };

  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));

  await app.listen({ host: env.HOST, port: env.PORT });
}

main().catch((err) => {
  console.error("Failed to start SIM Desk backend:", err);
  process.exit(1);
});
