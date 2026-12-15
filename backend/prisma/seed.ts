import { PrismaClient } from "@prisma/client";
import { seedDatabase } from "../src/db/seed.js";

const prisma = new PrismaClient();

seedDatabase(prisma)
  .then(async () => {
    console.log("Seeded SIM Desk database.");
    await prisma.$disconnect();
  })
  .catch(async (err) => {
    console.error("Failed to seed database:", err);
    await prisma.$disconnect();
    process.exit(1);
  });
