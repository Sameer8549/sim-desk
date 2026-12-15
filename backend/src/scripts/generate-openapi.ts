import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { generateOpenApiDocument } from "../openapi/registry.js";

const outPath = path.resolve(process.cwd(), "..", "docs", "openapi.json");
mkdirSync(path.dirname(outPath), { recursive: true });
const doc = generateOpenApiDocument();
writeFileSync(outPath, `${JSON.stringify(doc, null, 2)}\n`, "utf8");
console.log(`Generated OpenAPI 3.1 specification at ${outPath}`);
