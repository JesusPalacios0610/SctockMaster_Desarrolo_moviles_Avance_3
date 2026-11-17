import AsyncStorage from "@react-native-async-storage/async-storage";
import seed from "../data/inventory.json";
import { Inventory, parseInventory } from "../domain/inventory";
import { getInventory, saveInventory } from "./api";
const KEY = "@stockmaster/inventory/v1";
export async function loadInventory(token?: string): Promise<Inventory> {
  if (process.env.EXPO_PUBLIC_API_URL) {
    if (!token) throw new Error("Inicia sesión para abrir el inventario del servidor.");
    return parseInventory(await getInventory(token));
  }
  const raw = await AsyncStorage.getItem(KEY);
  if (raw !== null) {
    const source = JSON.parse(raw);
    const parsed = parseInventory(source);
    if (source.version !== 3) {
      await AsyncStorage.setItem(KEY + "/before-v3", raw);
      await persistInventory(parsed);
    }
    return parsed;
  }
  const initial = parseInventory(JSON.parse(JSON.stringify(seed)));
  await persistInventory(initial);
  return initial;
}
export async function persistInventory(data: Inventory, token?: string): Promise<void> {
  if (process.env.EXPO_PUBLIC_API_URL) {
    if (!token) throw new Error("Inicia sesión para guardar cambios en el servidor.");
    await saveInventory(data, token);
    return;
  }
  await AsyncStorage.setItem(KEY, JSON.stringify(data));
}
