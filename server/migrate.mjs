import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Pool } from "pg";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const env = await readFile(join(root, ".env"), "utf8").catch(() => "");
for (const line of env.split(/\r?\n/)) {
  const match = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/);
  if (match && !Object.hasOwn(process.env, match[1]))
    process.env[match[1]] = match[2].replace(/^(['"])(.*)\1$/, "$2");
}
if (!process.env.DATABASE_URL) {
  console.error("Configura DATABASE_URL antes de inicializar PostgreSQL.");
  process.exit(1);
}
const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
try {
  const sql = await readFile(
    join(
      dirname(fileURLToPath(import.meta.url)),
      "migrations",
      "001_initial.sql",
    ),
    "utf8",
  );
  await pool.query(sql);
  console.log("Estructura de StockMaster creada o actualizada.");
} finally {
  await pool.end();
}
