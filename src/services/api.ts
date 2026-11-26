import { Inventory } from "../domain/inventory";

const API_BASE = (process.env.EXPO_PUBLIC_API_URL ?? "").replace(/\/+$/, "");
export const apiConfigured = API_BASE.length > 0;

export interface ApiUser {
  id: string;
  email: string;
  role: "admin" | "employee";
  organizationId: string;
  workspaceName: string;
  inviteCode?: string;
}

export interface WorkspaceInfo {
  id: string;
  name: string;
  role: "admin" | "employee";
  inviteCode?: string;
  members?: {
    id: string;
    email: string;
    role: "admin" | "employee";
    createdAt: string;
  }[];
}

export interface InventoryEnvelope {
  inventory: unknown;
  revision: number;
  updatedAt: string | null;
}

export interface AuthSession {
  token: string;
  user: ApiUser;
}

async function request<T>(
  path: string,
  options: RequestInit = {},
  token?: string,
): Promise<T> {
  if (!API_BASE) throw new Error("La URL de la API no está configurada.");
  let response: Response;
  try {
    response = await fetch(`${API_BASE}${path}`, {
      ...options,
      headers: {
        Accept: "application/json",
        "Content-Type": "application/json",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...options.headers,
      },
    });
  } catch {
    throw new Error(
      "No se pudo conectar con el servidor. Comprueba tu conexión y que la dirección pública de la API esté disponible.",
    );
  }
  const body = (await response.json().catch(() => ({}))) as {
    error?: string;
  };
  if (!response.ok)
    throw new Error(
      body.error ?? `La API respondió con error ${response.status}.`,
    );
  return body as T;
}

export function loginRequest(email: string, password: string) {
  return request<AuthSession>("/api/auth/login", {
    method: "POST",
    body: JSON.stringify({ email, password }),
  });
}

export function registerRequest(
  email: string,
  password: string,
  workspaceName?: string,
  inviteCode?: string,
) {
  return request<AuthSession>("/api/auth/register", {
    method: "POST",
    body: JSON.stringify({ email, password, workspaceName, inviteCode }),
  });
}

export function currentUser(token: string) {
  return request<{ user: ApiUser }>("/api/auth/me", {}, token);
}

export function getInventory(token: string) {
  return request<InventoryEnvelope>("/api/inventory", {}, token);
}

export function saveInventory(
  data: Inventory,
  token: string,
  revision: number,
) {
  return request<{ saved: true; revision: number; updatedAt: string }>(
    "/api/inventory",
    { method: "PUT", body: JSON.stringify({ inventory: data, revision }) },
    token,
  );
}

export function getWorkspace(token: string) {
  return request<{ workspace: WorkspaceInfo }>("/api/workspace", {}, token);
}

export function rotateWorkspaceInvite(token: string) {
  return request<{ inviteCode: string }>(
    "/api/workspace/invite/rotate",
    { method: "POST", body: JSON.stringify({}) },
    token,
  );
}
