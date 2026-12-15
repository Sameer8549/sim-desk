import { execFileSync } from "node:child_process";

/**
 * Dev-only database reset script (Decision 1).
 * Drops and re-applies migrations so ActivityLog append-only triggers are recreated cleanly,
 * then runs the seed script. Guarded by NODE_ENV !== "production" and ALLOW_DB_RESET === "true".
 */
function main(): void {
  if (process.env.NODE_ENV === "production") {
    console.error("Refusing to reset database when NODE_ENV=production.");
    process.exit(1);
  }

  if (process.env.ALLOW_DB_RESET !== "true") {
    console.error("Refusing to reset database without ALLOW_DB_RESET=true.");
    process.exit(1);
  }

  execFileSync("pnpm", ["exec", "prisma", "migrate", "reset", "--force"], {
    stdio: "inherit",
    shell: process.platform === "win32",
  });
}

main();
