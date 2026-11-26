import AsyncStorage from "@react-native-async-storage/async-storage";
import seed from "../data/inventory.json";
import { Inventory, parseInventory } from "../domain/inventory";
import { getInventory, saveInventory } from "./api";
const KEY = "@stockmaster/inventory/v1";
export interface InventorySnapshot {
  inventory: Inventory;
  revision: number;
}
export async function loadSavedLocalInventory(): Promise<Inventory | null> {
  const raw = await AsyncStorage.getItem(KEY);
  if (raw === null) return null;
  return parseInventory(JSON.parse(raw));
}
export async function loadInventory(
  token?: string,
): Promise<InventorySnapshot> {
  if (process.env.EXPO_PUBLIC_API_URL) {
    if (!token)
      throw new Error("Inicia sesión para abrir el inventario del servidor.");
    const result = await getInventory(token);
    return {
      inventory: parseInventory(result.inventory),
      revision: result.revision,
    };
  }
  const raw = await AsyncStorage.getItem(KEY);
  if (raw !== null) {
    const source = JSON.parse(raw);
    const parsed = parseInventory(source);
    if (source.version !== 3) {
      await AsyncStorage.setItem(KEY + "/before-v3", raw);
      await persistInventory(parsed, undefined, 1);
    }
    return { inventory: parsed, revision: 1 };
  }
  const initial = parseInventory(JSON.parse(JSON.stringify(seed)));
  await persistInventory(initial, undefined, 1);
  return { inventory: initial, revision: 1 };
}
export async function persistInventory(
  data: Inventory,
  token: string | undefined,
  revision: number,
): Promise<number> {
  if (process.env.EXPO_PUBLIC_API_URL) {
    if (!token)
      throw new Error("Inicia sesión para guardar cambios en el servidor.");
    const result = await saveInventory(data, token, revision);
    return result.revision;
  }
  await AsyncStorage.setItem(KEY, JSON.stringify(data));
  return revision + 1;
}
