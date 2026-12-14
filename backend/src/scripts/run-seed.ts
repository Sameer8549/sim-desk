import { PrismaClient } from "@prisma/client";
import { seedDatabase } from "../db/seed.js";

/** Standalone CLI entrypoint compiled into dist/scripts/run-seed.js for Docker boot. */
async function main(): Promise<void> {
  const prisma = new PrismaClient();
  try {
    await seedDatabase(prisma);
    console.log("Database seed verified.");
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error("Seed failed:", err);
  process.exit(1);
});
