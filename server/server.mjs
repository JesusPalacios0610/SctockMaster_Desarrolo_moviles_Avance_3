import { createServer } from "node:http";
import {
  createHmac,
  randomBytes,
  scrypt as scryptCallback,
  timingSafeEqual,
} from "node:crypto";
import { promisify } from "node:util";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Pool } from "pg";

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
  console.error(
    "Configura STOCKMASTER_JWT_SECRET en .env con al menos 32 caracteres aleatorios.",
  );
  process.exit(1);
}

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}
const emptyDatabase = () => ({
  version: 2,
  users: [],
  organizations: {},
  inventories: {},
});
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
let inventoryWriteQueue = Promise.resolve();

await mkdir(dataDirectory, { recursive: true });
try {
  database = JSON.parse(await readFile(dataFile, "utf8"));
  if (
    !Array.isArray(database.users) ||
    typeof database.inventories !== "object"
  )
    throw new Error("Formato de datos incompatible.");
} catch (error) {
  if (error.code !== "ENOENT") throw error;
  await writeFile(dataFile, JSON.stringify(database, null, 2), { mode: 0o600 });
}

database.organizations ??= {};
for (const user of database.users) {
  user.organizationId ??= `workspace-${user.id}`;
  user.role ??= "admin";
  database.organizations[user.organizationId] ??= {
    id: user.organizationId,
    name: `Almacén de ${user.email.split("@")[0]}`,
    inviteCode: randomBytes(6).toString("hex").toUpperCase(),
    createdAt: user.createdAt ?? new Date().toISOString(),
  };
  if (!database.inventories[user.organizationId]) {
    database.inventories[user.organizationId] =
      database.inventories[user.id] ?? emptyInventory();
  }
  delete database.inventories[user.id];
}

const pool = process.env.DATABASE_URL
  ? new Pool({ connectionString: process.env.DATABASE_URL, max: 10 })
  : null;
if (pool) {
  const schema = await readFile(
    join(
      dirname(fileURLToPath(import.meta.url)),
      "migrations",
      "001_initial.sql",
    ),
    "utf8",
  );
  await pool.query(schema);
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

if (!pool) await persistDatabase();

function mapUser(row) {
  if (!row) return null;
  return {
    id: row.id,
    email: row.email,
    salt: row.salt,
    passwordHash: row.password_hash ?? row.passwordHash,
    organizationId: row.organization_id ?? row.organizationId,
    role: row.role ?? "admin",
    createdAt: row.created_at ?? row.createdAt,
  };
}
async function findUserByEmail(email) {
  if (pool) {
    const result = await pool.query("SELECT * FROM users WHERE email = $1", [
      email,
    ]);
    return mapUser(result.rows[0]);
  }
  return mapUser(database.users.find((entry) => entry.email === email));
}
async function findUserById(id) {
  if (pool) {
    const result = await pool.query("SELECT * FROM users WHERE id = $1", [id]);
    return mapUser(result.rows[0]);
  }
  return mapUser(database.users.find((entry) => entry.id === id));
}
async function getOrganization(id) {
  if (pool) {
    const result = await pool.query(
      "SELECT * FROM organizations WHERE id = $1",
      [id],
    );
    const row = result.rows[0];
    return row
      ? {
          id: row.id,
          name: row.name,
          inviteCode: row.invite_code,
          createdAt: row.created_at,
        }
      : null;
  }
  return database.organizations[id] ?? null;
}
async function getPublicUser(user) {
  const organization = await getOrganization(user.organizationId);
  return {
    id: user.id,
    email: user.email,
    role: user.role,
    organizationId: user.organizationId,
    workspaceName: organization?.name ?? "Mi almacén",
    ...(user.role === "admin" && organization?.inviteCode
      ? { inviteCode: organization.inviteCode }
      : {}),
  };
}

async function createRegisteredAccount(email, password, body) {
  const salt = randomBytes(16).toString("base64url");
  const passwordHash = (await scrypt(password, salt, 64)).toString("base64url");
  const id = randomBytes(16).toString("hex");
  const createdAt = new Date().toISOString();
  const inviteCode =
    typeof body.inviteCode === "string"
      ? body.inviteCode.trim().toUpperCase()
      : "";
  if (pool) {
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      let organization;
      let role = "admin";
      if (inviteCode) {
        const found = await client.query(
          "SELECT * FROM organizations WHERE invite_code = $1 FOR UPDATE",
          [inviteCode],
        );
        if (!found.rows[0])
          throw new HttpError(400, "El código de invitación no es válido.");
        const row = found.rows[0];
        organization = {
          id: row.id,
          name: row.name,
          inviteCode: row.invite_code,
        };
        role = "employee";
      } else {
        organization = {
          id: `workspace-${randomBytes(16).toString("hex")}`,
          name:
            typeof body.workspaceName === "string" && body.workspaceName.trim()
              ? body.workspaceName.trim().slice(0, 80)
              : `Almacén de ${email.split("@")[0]}`,
          inviteCode: randomBytes(6).toString("hex").toUpperCase(),
        };
        await client.query(
          "INSERT INTO organizations(id, name, invite_code) VALUES($1, $2, $3)",
          [organization.id, organization.name, organization.inviteCode],
        );
        await client.query(
          "INSERT INTO inventories(organization_id, data) VALUES($1, $2::jsonb)",
          [organization.id, JSON.stringify(emptyInventory())],
        );
      }
      await client.query(
        "INSERT INTO users(id, email, salt, password_hash, organization_id, role) VALUES($1, $2, $3, $4, $5, $6)",
        [id, email, salt, passwordHash, organization.id, role],
      );
      await client.query("COMMIT");
      return {
        id,
        email,
        salt,
        passwordHash,
        organizationId: organization.id,
        role,
        createdAt,
      };
    } catch (error) {
      await client.query("ROLLBACK");
      if (error.code === "23505")
        throw new HttpError(409, "Ya existe una cuenta con ese correo.");
      throw error;
    } finally {
      client.release();
    }
  }

  let organization;
  let role = "admin";
  if (inviteCode) {
    organization = Object.values(database.organizations).find(
      (entry) => entry.inviteCode === inviteCode,
    );
    if (!organization)
      throw new HttpError(400, "El código de invitación no es válido.");
    role = "employee";
  } else {
    organization = {
      id: `workspace-${randomBytes(16).toString("hex")}`,
      name:
        typeof body.workspaceName === "string" && body.workspaceName.trim()
          ? body.workspaceName.trim().slice(0, 80)
          : `Almacén de ${email.split("@")[0]}`,
      inviteCode: randomBytes(6).toString("hex").toUpperCase(),
      createdAt,
    };
    database.organizations[organization.id] = organization;
    database.inventories[organization.id] = emptyInventory();
  }
  const user = {
    id,
    email,
    salt,
    passwordHash,
    organizationId: organization.id,
    role,
    createdAt,
  };
  database.users.push(user);
  await persistDatabase();
  return user;
}

async function loadOrganizationInventory(organizationId) {
  if (pool) {
    const result = await pool.query(
      "SELECT data, revision, updated_at FROM inventories WHERE organization_id = $1",
      [organizationId],
    );
    if (result.rows[0])
      return {
        inventory: result.rows[0].data,
        revision: result.rows[0].revision,
        updatedAt: result.rows[0].updated_at,
      };
    await pool.query(
      "INSERT INTO inventories(organization_id, data) VALUES($1, $2::jsonb) ON CONFLICT DO NOTHING",
      [organizationId, JSON.stringify(emptyInventory())],
    );
    return {
      inventory: emptyInventory(),
      revision: 1,
      updatedAt: new Date().toISOString(),
    };
  }
  return {
    inventory: database.inventories[organizationId] ?? emptyInventory(),
    revision: database.revisions?.[organizationId] ?? 1,
    updatedAt: database.updatedAt?.[organizationId] ?? null,
  };
}

function same(a, b) {
  return JSON.stringify(a) === JSON.stringify(b);
}
function validIsoDate(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value))
    return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return (
    Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value
  );
}
function employeeInventoryView(inventory) {
  return {
    ...inventory,
    products: inventory.products.map((product) => {
      const { supplierId: _supplierId, ...visible } = product;
      return { ...visible, cost: 0 };
    }),
    orders: [],
    suppliers: [],
    movements: inventory.movements.map((movement) => {
      const {
        supplierId: _supplierId,
        supplierName: _supplierName,
        orderId: _orderId,
        ...visible
      } = movement;
      return visible;
    }),
  };
}
function restoreEmployeeProtectedData(current, incoming) {
  if (incoming.products.length !== current.products.length)
    throw new HttpError(
      403,
      "El empleado no puede crear ni eliminar productos.",
    );
  return {
    ...incoming,
    products: incoming.products.map((product, index) => {
      const original = current.products[index];
      return {
        ...product,
        cost: original.cost,
        ...(original.supplierId ? { supplierId: original.supplierId } : {}),
      };
    }),
    orders: current.orders,
    suppliers: current.suppliers,
    movements: incoming.movements.map(
      (movement) =>
        current.movements.find((original) => original.id === movement.id) ??
        movement,
    ),
  };
}
function validateEmployeeChange(before, after) {
  if (!before)
    throw new HttpError(
      403,
      "Un empleado no puede crear el inventario inicial.",
    );
  if (
    before.version !== after.version ||
    before.trackingSince !== after.trackingSince ||
    !same(before.locations, after.locations) ||
    !same(before.suppliers, after.suppliers) ||
    !same(before.orders, after.orders) ||
    before.products.length !== after.products.length ||
    after.movements.length !== before.movements.length + 1 ||
    !same(before.movements, after.movements.slice(1))
  )
    throw new HttpError(
      403,
      "Los empleados solo pueden registrar un movimiento de inventario por vez.",
    );
  const movement = after.movements[0];
  if (
    !movement ||
    !["entrada", "salida", "merma"].includes(movement.type) ||
    !Number.isSafeInteger(movement.quantity) ||
    movement.quantity <= 0 ||
    movement.supplierId ||
    movement.supplierName ||
    movement.orderId ||
    !Array.isArray(movement.allocations) ||
    !movement.id ||
    before.movements.some((entry) => entry.id === movement.id) ||
    typeof movement.note !== "string" ||
    !movement.note.trim() ||
    !Number.isFinite(Date.parse(movement.createdAt))
  )
    throw new HttpError(
      403,
      "El movimiento no está permitido para el rol empleado.",
    );
  if (
    movement.allocations.some(
      (entry) => !entry || typeof entry !== "object" || Array.isArray(entry),
    )
  )
    throw new HttpError(
      403,
      "El detalle de lotes del movimiento no es válido.",
    );
  const productIndex = before.products.findIndex(
    (item) => item.id === movement.productId,
  );
  const oldProduct = before.products[productIndex];
  const newProduct = after.products[productIndex];
  if (
    !oldProduct ||
    !newProduct ||
    movement.before !== oldProduct.stock ||
    movement.after !== newProduct.stock ||
    movement.productName !== oldProduct.name ||
    (movement.type === "entrada"
      ? movement.after !== movement.before + movement.quantity
      : movement.after !== movement.before - movement.quantity)
  )
    throw new HttpError(
      403,
      "El stock no coincide con el movimiento registrado.",
    );
  if (
    before.products.some(
      (item, index) =>
        index !== productIndex && !same(item, after.products[index]),
    )
  )
    throw new HttpError(
      403,
      "El empleado no puede modificar la ficha de otros productos.",
    );
  const oldWithoutStock = { ...oldProduct };
  const newWithoutStock = { ...newProduct };
  delete oldWithoutStock.stock;
  delete newWithoutStock.stock;
  if (!same(oldWithoutStock, newWithoutStock))
    throw new HttpError(
      403,
      "El empleado no puede editar la ficha del producto.",
    );

  const deltaByLot = new Map(
    movement.allocations.map((entry) => [entry.lotId, entry.delta]),
  );
  if (movement.type === "entrada") {
    const added = after.lots.filter(
      (lot) => !before.lots.some((old) => old.id === lot.id),
    );
    if (
      added.length !== 1 ||
      after.lots.length !== before.lots.length + 1 ||
      movement.allocations.length !== 1
    )
      throw new HttpError(403, "La entrada debe crear un único lote.");
    const lot = added[0];
    const allocation = movement.allocations[0];
    const validExpiry = !lot.expiresOn || validIsoDate(lot.expiresOn);
    if (
      lot.productId !== movement.productId ||
      lot.quantity !== movement.quantity ||
      lot.id !== allocation.lotId ||
      allocation.delta !== movement.quantity ||
      lot.code !== allocation.code ||
      lot.locationId !== allocation.locationId ||
      !before.locations.some((entry) => entry.id === lot.locationId) ||
      (lot.expiresOn ?? undefined) !== (allocation.expiresOn ?? undefined) ||
      !validExpiry ||
      (lot.expiresOn &&
        lot.expiresOn < new Date().toISOString().slice(0, 10)) ||
      lot.receivedAt !== movement.createdAt ||
      !same(
        before.lots,
        after.lots.filter((entry) => entry.id !== lot.id),
      )
    )
      throw new HttpError(
        403,
        "El lote de entrada no coincide con el movimiento.",
      );
  } else {
    if (
      before.lots.length !== after.lots.length ||
      !same(
        before.lots.map((lot) => lot.id),
        after.lots.map((lot) => lot.id),
      ) ||
      movement.allocations.reduce(
        (sum, entry) => sum + Math.abs(entry.delta),
        0,
      ) !== movement.quantity ||
      movement.allocations.some(
        (entry) => !Number.isSafeInteger(entry.delta) || entry.delta >= 0,
      ) ||
      deltaByLot.size !== movement.allocations.length ||
      movement.allocations.some(
        (entry) => !before.lots.some((lot) => lot.id === entry.lotId),
      )
    )
      throw new HttpError(
        403,
        "Las cantidades por lote no coinciden con el movimiento.",
      );
    for (const oldLot of before.lots) {
      const newLot = after.lots.find((lot) => lot.id === oldLot.id);
      if (!newLot) throw new HttpError(403, "No se permite eliminar lotes.");
      const delta = deltaByLot.get(oldLot.id) ?? 0;
      const expected = { ...oldLot, quantity: oldLot.quantity + delta };
      const allocation = movement.allocations.find(
        (entry) => entry.lotId === oldLot.id,
      );
      if (
        movement.type === "salida" &&
        delta < 0 &&
        oldLot.expiresOn &&
        oldLot.expiresOn < new Date().toISOString().slice(0, 10)
      )
        throw new HttpError(
          403,
          "No se puede registrar una salida de un lote vencido.",
        );
      if (
        !same(expected, newLot) ||
        !Number.isSafeInteger(newLot.quantity) ||
        newLot.quantity < 0 ||
        (delta !== 0 &&
          (oldLot.productId !== movement.productId ||
            allocation?.code !== oldLot.code ||
            allocation?.locationId !== oldLot.locationId ||
            (allocation?.expiresOn ?? undefined) !==
              (oldLot.expiresOn ?? undefined)))
      )
        throw new HttpError(
          403,
          "El cambio de lote no coincide con las cantidades asignadas.",
        );
    }
  }
}

async function saveOrganizationInventory(user, inventory, expectedRevision) {
  if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 1)
    throw new HttpError(
      400,
      "La versión del inventario no es válida. Actualiza los datos e inténtalo de nuevo.",
    );
  if (pool) {
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const result = await client.query(
        "SELECT data, revision FROM inventories WHERE organization_id = $1 FOR UPDATE",
        [user.organizationId],
      );
      const current = result.rows[0] ?? { data: emptyInventory(), revision: 1 };
      if (current.revision !== expectedRevision)
        throw new HttpError(
          409,
          "Otra persona guardó cambios primero. Actualiza el inventario e inténtalo de nuevo.",
        );
      const completeInventory =
        user.role === "employee"
          ? restoreEmployeeProtectedData(current.data, inventory)
          : inventory;
      if (user.role === "employee")
        validateEmployeeChange(current.data, completeInventory);
      const saved = JSON.parse(JSON.stringify(completeInventory));
      const oldIds = new Set(current.data.movements.map((entry) => entry.id));
      saved.movements = saved.movements.map((movement) =>
        oldIds.has(movement.id)
          ? movement
          : user.role === "employee"
            ? {
                id: movement.id,
                productId: movement.productId,
                productName: movement.productName,
                type: movement.type,
                quantity: movement.quantity,
                before: movement.before,
                after: movement.after,
                note: movement.note,
                createdAt: movement.createdAt,
                allocations: movement.allocations,
                actorId: user.id,
                actorName: user.email,
              }
            : { ...movement, actorId: user.id, actorName: user.email },
      );
      const updated = await client.query(
        "INSERT INTO inventories(organization_id, data, revision, updated_at) VALUES($1, $2::jsonb, 2, now()) ON CONFLICT(organization_id) DO UPDATE SET data = EXCLUDED.data, revision = inventories.revision + 1, updated_at = now() RETURNING revision, updated_at",
        [user.organizationId, JSON.stringify(saved)],
      );
      await client.query("COMMIT");
      return {
        saved: true,
        revision: updated.rows[0].revision,
        updatedAt: updated.rows[0].updated_at,
      };
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }
  const localSave = inventoryWriteQueue.then(async () => {
    const current = await loadOrganizationInventory(user.organizationId);
    if (current.revision !== expectedRevision)
      throw new HttpError(
        409,
        "Otra persona guardó cambios primero. Actualiza el inventario e inténtalo de nuevo.",
      );
    const completeInventory =
      user.role === "employee"
        ? restoreEmployeeProtectedData(current.inventory, inventory)
        : inventory;
    if (user.role === "employee")
      validateEmployeeChange(current.inventory, completeInventory);
    const saved = JSON.parse(JSON.stringify(completeInventory));
    const oldIds = new Set(
      current.inventory.movements.map((entry) => entry.id),
    );
    saved.movements = saved.movements.map((movement) =>
      oldIds.has(movement.id)
        ? movement
        : user.role === "employee"
          ? {
              id: movement.id,
              productId: movement.productId,
              productName: movement.productName,
              type: movement.type,
              quantity: movement.quantity,
              before: movement.before,
              after: movement.after,
              note: movement.note,
              createdAt: movement.createdAt,
              allocations: movement.allocations,
              actorId: user.id,
              actorName: user.email,
            }
          : { ...movement, actorId: user.id, actorName: user.email },
    );
    database.inventories[user.organizationId] = saved;
    database.revisions ??= {};
    database.updatedAt ??= {};
    database.revisions[user.organizationId] = current.revision + 1;
    database.updatedAt[user.organizationId] = new Date().toISOString();
    await persistDatabase();
    return {
      saved: true,
      revision: current.revision + 1,
      updatedAt: database.updatedAt[user.organizationId],
    };
  });
  inventoryWriteQueue = localSave.then(
    () => undefined,
    () => undefined,
  );
  return localSave;
}

function base64url(value) {
  return Buffer.from(value).toString("base64url");
}
function signToken(user) {
  const now = Math.floor(Date.now() / 1000);
  const header = base64url(JSON.stringify({ alg: "HS256", typ: "JWT" }));
  const payload = base64url(
    JSON.stringify({
      sub: user.id,
      email: user.email,
      iss: "stockmaster-api",
      iat: now,
      exp: now + 8 * 60 * 60,
    }),
  );
  const content = `${header}.${payload}`;
  const signature = createHmac("sha256", secret)
    .update(content)
    .digest("base64url");
  return `${content}.${signature}`;
}
async function verifyToken(req) {
  const value = req.headers.authorization ?? "";
  const match = value.match(/^Bearer\s+([A-Za-z0-9_.-]+)$/i);
  if (!match) throw new HttpError(401, "Inicia sesión para continuar.");
  const parts = match[1].split(".");
  if (parts.length !== 3) throw new HttpError(401, "Token no válido.");
  const expected = createHmac("sha256", secret)
    .update(`${parts[0]}.${parts[1]}`)
    .digest();
  let supplied;
  try {
    supplied = Buffer.from(parts[2], "base64url");
  } catch {
    throw new HttpError(401, "Token no válido.");
  }
  if (
    expected.length !== supplied.length ||
    !timingSafeEqual(expected, supplied)
  )
    throw new HttpError(401, "Token no válido.");
  let header;
  let payload;
  try {
    header = JSON.parse(Buffer.from(parts[0], "base64url").toString("utf8"));
    payload = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8"));
  } catch {
    throw new HttpError(401, "Token no válido.");
  }
  if (
    header.alg !== "HS256" ||
    payload.iss !== "stockmaster-api" ||
    !payload.sub ||
    payload.exp <= Date.now() / 1000
  )
    throw new HttpError(401, "La sesión venció. Inicia sesión otra vez.");
  const user = await findUserById(payload.sub);
  if (!user) throw new HttpError(401, "La cuenta ya no está disponible.");
  return user;
}

async function readJson(req) {
  let raw = "";
  for await (const chunk of req) {
    raw += chunk;
    if (raw.length > 10_000_000)
      throw new HttpError(413, "La solicitud supera el tamaño permitido.");
  }
  try {
    return JSON.parse(raw || "{}");
  } catch {
    throw new HttpError(
      400,
      "El cuerpo de la solicitud no contiene JSON válido.",
    );
  }
}
function reply(res, status, payload) {
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
  });
  res.end(JSON.stringify(payload));
}
function validateEmail(value) {
  return (
    typeof value === "string" &&
    value.length <= 254 &&
    /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)
  );
}
function validateInventory(value) {
  const arrays = [
    "locations",
    "lots",
    "orders",
    "products",
    "movements",
    "suppliers",
  ];
  if (
    !value ||
    value.version !== 3 ||
    arrays.some(
      (key) =>
        !Array.isArray(value[key]) ||
        value[key].some(
          (entry) =>
            !entry || typeof entry !== "object" || Array.isArray(entry),
        ),
    )
  )
    throw new HttpError(
      400,
      "El inventario enviado no tiene un formato compatible.",
    );
  if (JSON.stringify(value).length > 9_000_000)
    throw new HttpError(413, "El inventario supera el tamaño permitido.");
}

async function authenticate(body, createAccount) {
  const email =
    typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  const password = typeof body.password === "string" ? body.password : "";
  if (!validateEmail(email))
    throw new HttpError(400, "Ingresa un correo electrónico válido.");
  if (createAccount && (password.length < 10 || password.length > 128))
    throw new HttpError(
      400,
      "La contraseña debe tener entre 10 y 128 caracteres.",
    );
  if (!createAccount && (password.length < 1 || password.length > 128))
    throw new HttpError(400, "Ingresa tu contraseña.");

  const existing = await findUserByEmail(email);
  if (createAccount && existing)
    throw new HttpError(409, "Ya existe una cuenta con ese correo.");
  if (!createAccount && !existing)
    throw new HttpError(401, "Correo o contraseña incorrectos.");

  let user = existing;
  if (createAccount) {
    user = await createRegisteredAccount(email, password, body);
  } else {
    const candidate = (await scrypt(password, user.salt, 64)).toString(
      "base64url",
    );
    const expected = Buffer.from(user.passwordHash, "base64url");
    const supplied = Buffer.from(candidate, "base64url");
    if (
      expected.length !== supplied.length ||
      !timingSafeEqual(expected, supplied)
    )
      throw new HttpError(401, "Correo o contraseña incorrectos.");
  }
  return { token: signToken(user), user: await getPublicUser(user) };
}

const server = createServer(async (req, res) => {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Headers", "Authorization, Content-Type");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, PUT, OPTIONS");
  if (req.method === "OPTIONS") {
    res.writeHead(204);
    res.end();
    return;
  }
  try {
    const url = new URL(req.url ?? "/", "http://localhost");
    if (req.method === "GET" && url.pathname === "/api/health") {
      reply(res, 200, {
        status: "ok",
        service: "StockMaster API",
        version: 2,
        storage: pool ? "postgresql" : "json",
      });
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
      const user = await verifyToken(req);
      reply(res, 200, { user: await getPublicUser(user) });
      return;
    }
    if (req.method === "GET" && url.pathname === "/api/workspace") {
      const user = await verifyToken(req);
      const organization = await getOrganization(user.organizationId);
      let members = [];
      if (user.role === "admin") {
        if (pool) {
          const result = await pool.query(
            "SELECT id, email, role, created_at FROM users WHERE organization_id = $1 ORDER BY created_at",
            [user.organizationId],
          );
          members = result.rows.map((row) => ({
            id: row.id,
            email: row.email,
            role: row.role,
            createdAt: row.created_at,
          }));
        } else {
          members = database.users
            .filter((entry) => entry.organizationId === user.organizationId)
            .map((entry) => ({
              id: entry.id,
              email: entry.email,
              role: entry.role,
              createdAt: entry.createdAt,
            }));
        }
      }
      reply(res, 200, {
        workspace: {
          id: user.organizationId,
          name: organization?.name ?? "Mi almacén",
          role: user.role,
          ...(user.role === "admin"
            ? { inviteCode: organization?.inviteCode, members }
            : {}),
        },
      });
      return;
    }
    if (
      req.method === "POST" &&
      url.pathname === "/api/workspace/invite/rotate"
    ) {
      await readJson(req);
      const user = await verifyToken(req);
      if (user.role !== "admin")
        throw new HttpError(
          403,
          "Solo el administrador puede renovar el código de invitación.",
        );
      const inviteCode = randomBytes(6).toString("hex").toUpperCase();
      if (pool)
        await pool.query(
          "UPDATE organizations SET invite_code = $1 WHERE id = $2",
          [inviteCode, user.organizationId],
        );
      else {
        database.organizations[user.organizationId].inviteCode = inviteCode;
        await persistDatabase();
      }
      reply(res, 200, { inviteCode });
      return;
    }
    if (
      url.pathname === "/api/inventory" &&
      (req.method === "GET" || req.method === "PUT")
    ) {
      const user = await verifyToken(req);
      if (req.method === "GET") {
        const snapshot = await loadOrganizationInventory(user.organizationId);
        reply(res, 200, {
          ...snapshot,
          inventory:
            user.role === "employee"
              ? employeeInventoryView(snapshot.inventory)
              : snapshot.inventory,
        });
        return;
      }
      const body = await readJson(req);
      const inventory = body.inventory;
      validateInventory(inventory);
      reply(
        res,
        200,
        await saveOrganizationInventory(user, inventory, body.revision),
      );
      return;
    }
    throw new HttpError(404, "Ruta no encontrada.");
  } catch (error) {
    const status = error instanceof HttpError ? error.status : 500;
    if (status === 500) console.error("API request failed:", error.message);
    reply(res, status, {
      error: status === 500 ? "Error interno del servidor." : error.message,
    });
  }
});

const port = Number(process.env.PORT ?? process.env.API_PORT ?? 4000);
if (!Number.isInteger(port) || port < 1 || port > 65535)
  throw new Error("API_PORT no es válido.");
server.listen(port, "0.0.0.0", () => {
  console.log(
    `StockMaster API disponible en http://0.0.0.0:${port} · ${pool ? "PostgreSQL" : "JSON local"}`,
  );
  console.log(
    "Rutas: autenticación, espacio de trabajo, inventario y roles admin/employee",
  );
});

process.on("SIGINT", () =>
  server.close(async () => {
    await pool?.end();
    process.exit(0);
  }),
);
process.on("SIGTERM", () =>
  server.close(async () => {
    await pool?.end();
    process.exit(0);
  }),
);
