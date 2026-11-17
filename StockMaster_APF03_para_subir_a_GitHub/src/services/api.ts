import { Inventory } from "../domain/inventory";

const API_BASE = (process.env.EXPO_PUBLIC_API_URL ?? "").replace(/\/+$/, "");
export const apiConfigured = API_BASE.length > 0;

export interface ApiUser {
  id: string;
  email: string;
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
      "No se pudo conectar con el servidor. Comprueba la dirección y que ambos equipos estén en la misma red.",
    );
  }
  const body = (await response.json().catch(() => ({}))) as {
    error?: string;
  };
  if (!response.ok)
    throw new Error(body.error ?? `La API respondió con error ${response.status}.`);
  return body as T;
}

export function loginRequest(email: string, password: string) {
  return request<AuthSession>("/api/auth/login", {
    method: "POST",
    body: JSON.stringify({ email, password }),
  });
}

export function registerRequest(email: string, password: string) {
  return request<AuthSession>("/api/auth/register", {
    method: "POST",
    body: JSON.stringify({ email, password }),
  });
}

export function currentUser(token: string) {
  return request<{ user: ApiUser }>("/api/auth/me", {}, token);
}

export function getInventory(token: string) {
  return request<unknown>("/api/inventory", {}, token);
}

export function saveInventory(data: Inventory, token: string) {
  return request<{ saved: true }>(
    "/api/inventory",
    { method: "PUT", body: JSON.stringify(data) },
    token,
  );
}
