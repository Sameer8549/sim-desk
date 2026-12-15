import { PrismaClient } from "@prisma/client";
import { createInterface } from "node:readline/promises";
import { z } from "zod";
import { hashPassword } from "../lib/crypto.js";

const createOperatorSchema = z.object({
  email: z.string().trim().email("Valid email is required").max(254),
  name: z.string().trim().min(2, "Name must be at least 2 characters").max(120),
  password: z.string().min(8, "Password must be at least 8 characters").max(128),
});

export type CreateOperatorInput = z.infer<typeof createOperatorSchema>;

/** Creates an operator account with Argon2id password hashing and logs the action. */
export async function createOperatorUser(prisma: PrismaClient, input: CreateOperatorInput) {
  const parsed = createOperatorSchema.parse(input);
  const email = parsed.email.toLowerCase();
  const passwordHash = await hashPassword(parsed.password);

  return prisma.$transaction(async (tx) => {
    const existing = await tx.operator.findUnique({ where: { email } });
    if (existing) {
      throw new Error(`An operator with email ${email} already exists.`);
    }

    const operator = await tx.operator.create({
      data: {
        email,
        name: parsed.name,
        passwordHash,
      },
      select: {
        id: true,
        email: true,
        name: true,
        createdAt: true,
      },
    });

    await tx.activityLog.create({
      data: {
        action: "Operator created",
        assetRef: "—",
        details: `Operator ${operator.name} added via CLI`,
        actor: "CLI",
      },
    });

    return operator;
  });
}

function readArg(flag: string): string | undefined {
  const idx = process.argv.indexOf(flag);
  if (idx !== -1 && idx + 1 < process.argv.length) {
    return process.argv[idx + 1];
  }
  const eq = process.argv.find((arg) => arg.startsWith(`${flag}=`));
  return eq ? eq.slice(flag.length + 1) : undefined;
}

async function runCli(): Promise<void> {
  let email = readArg("--email") ?? process.env.OPERATOR_EMAIL;
  let name = readArg("--name") ?? process.env.OPERATOR_NAME;
  let password = readArg("--password") ?? process.env.OPERATOR_PASSWORD;

  if (!email || !name || !password) {
    const rl = createInterface({ input: process.stdin, output: process.stdout });
    try {
      if (!email) email = await rl.question("Operator email: ");
      if (!name) name = await rl.question("Operator name: ");
      if (!password) password = await rl.question("Password (min 8 chars): ");
    } finally {
      rl.close();
    }
  }

  const prisma = new PrismaClient();
  try {
    const created = await createOperatorUser(prisma, {
      email: email ?? "",
      name: name ?? "",
      password: password ?? "",
    });
    console.log(`Created operator ${created.id} (${created.name})`);
  } finally {
    await prisma.$disconnect();
  }
}

const isMain =
  typeof process !== "undefined" &&
  Array.isArray(process.argv) &&
  process.argv[1]?.endsWith("user-create.ts");

if (isMain) {
  runCli().catch((err) => {
    console.error("Failed to create operator:", err instanceof Error ? err.message : err);
    process.exit(1);
  });
}
