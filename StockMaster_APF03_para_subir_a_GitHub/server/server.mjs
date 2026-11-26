import { createServer } from "node:http";
import { createHmac, randomBytes, scrypt as scryptCallback, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const scrypt = promisify(scryptCallback);
const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const dataDirectory = join(dirname(fileURLToPath(import.meta.url)), "data");
const dataFile = join(dataDirectory, "stockmaster.json");

async function loadEnvironment() {
  const content = await readFile(join(root, ".env"), "utf8").catch(() => "");
  for (const line of content.split(/\r?\n/)) {
    const match = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/);
    if (match && !Object.hasOwn(process.env, match[1]))
      process.env[match[1]] = match[2].replace(/^(['"])(.*)\1$/, "$2");
  }
}
await loadEnvironment();
const secret = process.env.STOCKMASTER_JWT_SECRET ?? "";
if (secret.length < 32 || /CAMBIA|REEMPLAZA|PLACEHOLDER/i.test(secret)) {
  console.error("Configura STOCKMASTER_JWT_SECRET en .env con al menos 32 caracteres aleatorios.");
  process.exit(1);
}

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}
const emptyDatabase = () => ({ version: 1, users: [], inventories: {} });
const emptyInventory = () => ({
  version: 3,
  locations: [],
  lots: [],
  orders: [],
  trackingSince: new Date().toISOString(),
  products: [],
  movements: [],
  suppliers: [],
});
let database = emptyDatabase();
let writeQueue = Promise.resolve();

await mkdir(dataDirectory, { recursive: true });
try {
  database = JSON.parse(await readFile(dataFile, "utf8"));
  if (!Array.isArray(database.users) || typeof database.inventories !== "object")
    throw new Error("Formato de datos incompatible.");
} catch (error) {
  if (error.code !== "ENOENT") throw error;
  await writeFile(dataFile, JSON.stringify(database, null, 2), { mode: 0o600 });
}

async function persistDatabase() {
  const snapshot = JSON.stringify(database, null, 2);
  const task = writeQueue.then(async () => {
    const temporary = `${dataFile}.tmp`;
    await writeFile(temporary, snapshot, { mode: 0o600 });
    await rename(temporary, dataFile);
  });
  writeQueue = task.catch(() => undefined);
  await task;
}

function base64url(value) {
  return Buffer.from(value).toString("base64url");
}
function signToken(user) {
  const now = Math.floor(Date.now() / 1000);
  const header = base64url(JSON.stringify({ alg: "HS256", typ: "JWT" }));
  const payload = base64url(JSON.stringify({
    sub: user.id,
    email: user.email,
    iss: "stockmaster-api",
    iat: now,
    exp: now + 8 * 60 * 60,
  }));
  const content = `${header}.${payload}`;
  const signature = createHmac("sha256", secret).update(content).digest("base64url");
  return `${content}.${signature}`;
}
function verifyToken(req) {
  const value = req.headers.authorization ?? "";
  const match = value.match(/^Bearer\s+([A-Za-z0-9_.-]+)$/i);
  if (!match) throw new HttpError(401, "Inicia sesión para continuar.");
  const parts = match[1].split(".");
  if (parts.length !== 3) throw new HttpError(401, "Token no válido.");
  const expected = createHmac("sha256", secret).update(`${parts[0]}.${parts[1]}`).digest();
  let supplied;
  try { supplied = Buffer.from(parts[2], "base64url"); }
  catch { throw new HttpError(401, "Token no válido."); }
  if (expected.length !== supplied.length || !timingSafeEqual(expected, supplied))
    throw new HttpError(401, "Token no válido.");
  let header;
  let payload;
  try {
    header = JSON.parse(Buffer.from(parts[0], "base64url").toString("utf8"));
    payload = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8"));
  }
  catch { throw new HttpError(401, "Token no válido."); }
  if (header.alg !== "HS256" || payload.iss !== "stockmaster-api" || !payload.sub || payload.exp <= Date.now() / 1000)
    throw new HttpError(401, "La sesión venció. Inicia sesión otra vez.");
  const user = database.users.find((entry) => entry.id === payload.sub);
  if (!user) throw new HttpError(401, "La cuenta ya no está disponible.");
  return { id: user.id, email: user.email };
}

async function readJson(req) {
  let raw = "";
  for await (const chunk of req) {
    raw += chunk;
    if (raw.length > 10_000_000) throw new HttpError(413, "La solicitud supera el tamaño permitido.");
  }
  try { return JSON.parse(raw || "{}"); }
  catch { throw new HttpError(400, "El cuerpo de la solicitud no contiene JSON válido."); }
}
function reply(res, status, payload) {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
  res.end(JSON.stringify(payload));
}
function validateEmail(value) {
  return typeof value === "string" && value.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
}
function validateInventory(value) {
  const arrays = ["locations", "lots", "orders", "products", "movements", "suppliers"];
  if (!value || value.version !== 3 || arrays.some((key) => !Array.isArray(value[key])))
    throw new HttpError(400, "El inventario enviado no tiene un formato compatible.");
  if (JSON.stringify(value).length > 9_000_000)
    throw new HttpError(413, "El inventario supera el tamaño permitido.");
}

async function authenticate(body, createAccount) {
  const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  const password = typeof body.password === "string" ? body.password : "";
  if (!validateEmail(email)) throw new HttpError(400, "Ingresa un correo electrónico válido.");
  if (createAccount && (password.length < 10 || password.length > 128))
    throw new HttpError(400, "La contraseña debe tener entre 10 y 128 caracteres.");
  if (!createAccount && (password.length < 1 || password.length > 128))
    throw new HttpError(400, "Ingresa tu contraseña.");

  const existing = database.users.find((entry) => entry.email === email);
  if (createAccount && existing) throw new HttpError(409, "Ya existe una cuenta con ese correo.");
  if (!createAccount && !existing) throw new HttpError(401, "Correo o contraseña incorrectos.");

  let user = existing;
  if (createAccount) {
    const salt = randomBytes(16).toString("base64url");
    const passwordHash = (await scrypt(password, salt, 64)).toString("base64url");
    user = { id: randomBytes(16).toString("hex"), email, salt, passwordHash, createdAt: new Date().toISOString() };
    database.users.push(user);
    database.inventories[user.id] = emptyInventory();
    await persistDatabase();
  } else {
    const candidate = (await scrypt(password, user.salt, 64)).toString("base64url");
    const expected = Buffer.from(user.passwordHash, "base64url");
    const supplied = Buffer.from(candidate, "base64url");
    if (expected.length !== supplied.length || !timingSafeEqual(expected, supplied))
      throw new HttpError(401, "Correo o contraseña incorrectos.");
  }
  return { token: signToken(user), user: { id: user.id, email: user.email } };
}

const server = createServer(async (req, res) => {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Headers", "Authorization, Content-Type");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, PUT, OPTIONS");
  if (req.method === "OPTIONS") { res.writeHead(204); res.end(); return; }
  try {
    const url = new URL(req.url ?? "/", "http://localhost");
    if (req.method === "GET" && url.pathname === "/api/health") {
      reply(res, 200, { status: "ok", service: "StockMaster API", version: 1 });
      return;
    }
    if (req.method === "POST" && url.pathname === "/api/auth/register") {
      reply(res, 201, await authenticate(await readJson(req), true));
      return;
    }
    if (req.method === "POST" && url.pathname === "/api/auth/login") {
      reply(res, 200, await authenticate(await readJson(req), false));
      return;
    }
    if (req.method === "GET" && url.pathname === "/api/auth/me") {
      reply(res, 200, { user: verifyToken(req) });
      return;
    }
    if (url.pathname === "/api/inventory" && (req.method === "GET" || req.method === "PUT")) {
      const user = verifyToken(req);
      if (req.method === "GET") {
        reply(res, 200, database.inventories[user.id] ?? emptyInventory());
        return;
      }
      const inventory = await readJson(req);
      validateInventory(inventory);
      database.inventories[user.id] = inventory;
      await persistDatabase();
      reply(res, 200, { saved: true });
      return;
    }
    throw new HttpError(404, "Ruta no encontrada.");
  } catch (error) {
    const status = error instanceof HttpError ? error.status : 500;
    if (status === 500) console.error("API request failed:", error.message);
    reply(res, status, { error: status === 500 ? "Error interno del servidor." : error.message });
  }
});

const port = Number(process.env.API_PORT ?? 4000);
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("API_PORT no es válido.");
server.listen(port, "0.0.0.0", () => {
  console.log(`StockMaster API disponible en http://0.0.0.0:${port}`);
  console.log("Rutas: GET /api/health, POST /api/auth/register, POST /api/auth/login, GET /api/auth/me, GET/PUT /api/inventory");
});

process.on("SIGINT", () => server.close(() => process.exit(0)));
process.on("SIGTERM", () => server.close(() => process.exit(0)));
