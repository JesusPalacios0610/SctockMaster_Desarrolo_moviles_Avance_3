import AsyncStorage from "@react-native-async-storage/async-storage";
import * as Notifications from "expo-notifications";
import { Platform } from "react-native";
import type { Inventory } from "../domain/inventory";
import { usableStock } from "../domain/inventory";
import { validDate } from "../domain/warehouse";

const STORAGE_KEY = "stockmaster.local-reminders.v1";
const EXPIRY_STORAGE_KEY = "stockmaster.expiry-reminders.v1";

export interface DateReminder {
  id: string;
  kind: "date";
  title: string;
  message: string;
  scheduledAt: string;
  notificationId: string;
  createdAt: string;
  status: "scheduled" | "received" | "cancelled";
}

export interface StockReminder {
  id: string;
  kind: "stock";
  title: string;
  message: string;
  productId: string;
  productName: string;
  threshold: number;
  active: boolean;
  lastBelow: boolean;
  createdAt: string;
  lastTriggeredAt?: string;
  lastNotificationId?: string;
  lastNotificationReceivedAt?: string;
  lastError?: string;
}

export type LocalReminder = DateReminder | StockReminder;

let queue: Promise<unknown> = Promise.resolve();

function serialize<T>(operation: () => Promise<T>): Promise<T> {
  const result = queue.then(operation, operation);
  queue = result.then(
    () => undefined,
    () => undefined,
  );
  return result;
}

async function readStore(): Promise<LocalReminder[]> {
  const raw = await AsyncStorage.getItem(STORAGE_KEY);
  if (!raw) return [];
  try {
    const value: unknown = JSON.parse(raw);
    return Array.isArray(value) ? (value as LocalReminder[]) : [];
  } catch {
    return [];
  }
}

export function loadLocalReminders(): Promise<LocalReminder[]> {
  return serialize(readStore);
}

export function updateLocalReminders(
  update: (current: LocalReminder[]) => LocalReminder[],
): Promise<LocalReminder[]> {
  return serialize(async () => {
    const next = update(await readStore());
    await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    return next;
  });
}

export function evaluateStockReminders(
  inventory: Inventory,
): Promise<LocalReminder[]> {
  return serialize(async () => {
    const reminders = await readStore();
    let changed = false;

    for (const reminder of reminders) {
      if (reminder.kind !== "stock" || !reminder.active) continue;
      const product = inventory.products.find(
        (item) => item.id === reminder.productId,
      );
      if (!product) continue;

      const stock = usableStock(inventory, product.id);
      const belowThreshold = stock <= reminder.threshold;
      if (!belowThreshold) {
        if (reminder.lastBelow) {
          reminder.lastBelow = false;
          delete reminder.lastError;
          changed = true;
        }
        continue;
      }
      if (reminder.lastBelow) continue;

      try {
        const permission = await Notifications.getPermissionsAsync();
        if (!permission.granted) {
          reminder.lastError =
            "Activa el permiso de notificaciones para enviar esta alerta.";
          changed = true;
          continue;
        }
        const notificationId = await Notifications.scheduleNotificationAsync({
          content: {
            title: reminder.title,
            body: `${product.name}: ${stock} unidades disponibles (umbral ${reminder.threshold}). ${reminder.message}`,
            data: { reminderId: reminder.id, kind: "stock-threshold" },
          },
          trigger: null,
        });
        reminder.lastBelow = true;
        reminder.lastTriggeredAt = new Date().toISOString();
        reminder.lastNotificationId = notificationId;
        delete reminder.lastNotificationReceivedAt;
        delete reminder.lastError;
        changed = true;
      } catch (error) {
        reminder.lastError =
          (error as Error).message || "No se pudo programar la alerta local.";
        changed = true;
      }
    }

    if (changed)
      await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(reminders));
    return reminders;
  });
}

export function evaluateExpiryReminders(inventory: Inventory): Promise<void> {
  return serialize(async () => {
    if (Platform.OS === "web") return;
    const raw = await AsyncStorage.getItem(EXPIRY_STORAGE_KEY);
    let existing: Record<string, string> = {};
    try {
      const parsed: unknown = raw ? JSON.parse(raw) : {};
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed))
        existing = parsed as Record<string, string>;
    } catch {
      existing = {};
    }

    const lots = inventory.lots.filter(
      (lot) => lot.quantity > 0 && lot.expiresOn && validDate(lot.expiresOn),
    );
    const wanted = new Set(lots.map((lot) => `${lot.id}:${lot.expiresOn}`));
    const permission = await Notifications.getPermissionsAsync().catch(
      () => null,
    );
    const canNotify = permission?.granted ?? false;
    const next: Record<string, string> = {};

    for (const [key, notificationId] of Object.entries(existing)) {
      if (wanted.has(key)) {
        next[key] = notificationId;
      } else {
        await Notifications.cancelScheduledNotificationAsync(
          notificationId,
        ).catch(() => undefined);
      }
    }

    if (canNotify) {
      for (const lot of lots) {
        const key = `${lot.id}:${lot.expiresOn}`;
        if (next[key]) continue;
        const product = inventory.products.find(
          (entry) => entry.id === lot.productId,
        );
        const expiry = new Date(`${lot.expiresOn}T09:00:00`);
        expiry.setDate(expiry.getDate() - 30);
        const scheduledFor = expiry.getTime() > Date.now() ? expiry : null;
        try {
          const notificationId = await Notifications.scheduleNotificationAsync({
            content: {
              title: "Vencimiento próximo",
              body: `${product?.name ?? "Producto"} · lote ${lot.code} · ${lot.quantity} unid. · vence el ${lot.expiresOn}. Revisa el lote en StockMaster.`,
              data: {
                kind: "lot-expiry",
                lotId: lot.id,
                productId: lot.productId,
              },
            },
            trigger: scheduledFor
              ? {
                  type: Notifications.SchedulableTriggerInputTypes.DATE,
                  date: scheduledFor,
                }
              : null,
          });
          next[key] = notificationId;
        } catch {
          // No se guarda un id si Android o el permiso del dispositivo impide programarla.
        }
      }
    }

    await AsyncStorage.setItem(EXPIRY_STORAGE_KEY, JSON.stringify(next));
  });
}
