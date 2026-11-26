import AsyncStorage from "@react-native-async-storage/async-storage";
import * as Notifications from "expo-notifications";
import type { Inventory } from "../domain/inventory";
import { usableStock } from "../domain/inventory";

const STORAGE_KEY = "stockmaster.local-reminders.v1";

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
  queue = result.then(() => undefined, () => undefined);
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

export function evaluateStockReminders(inventory: Inventory): Promise<LocalReminder[]> {
  return serialize(async () => {
    const reminders = await readStore();
    let changed = false;

    for (const reminder of reminders) {
      if (reminder.kind !== "stock" || !reminder.active) continue;
      const product = inventory.products.find((item) => item.id === reminder.productId);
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
          reminder.lastError = "Activa el permiso de notificaciones para enviar esta alerta.";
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
        reminder.lastError = (error as Error).message || "No se pudo programar la alerta local.";
        changed = true;
      }
    }

    if (changed) await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(reminders));
    return reminders;
  });
}
