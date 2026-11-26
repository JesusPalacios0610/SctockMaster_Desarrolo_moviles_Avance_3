import React, {
  createContext,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import {
  Inventory,
  ProductDraft,
  OperationType,
  SupplierDraft,
  saveSupplier,
  recordCount,
  saveProduct,
  saveLocation,
  transferLot,
  recordMovement,
} from "../domain/inventory";
import {
  loadInventory,
  loadSavedLocalInventory,
  persistInventory,
} from "../services/inventoryService";
import { Location, MovementOptions, PurchaseOrder } from "../domain/warehouse";
import { createDrafts, updateOrder } from "../domain/purchasing";
import { useAuth } from "./AuthContext";
import {
  evaluateExpiryReminders,
  evaluateStockReminders,
} from "../services/localReminders";
interface Snapshot {
  data: Inventory;
  revision: number;
}
interface Store {
  data: Inventory;
  isAdmin: boolean;
  loading: boolean;
  error: string | null;
  busy: boolean;
  reload: () => Promise<void>;
  importLocalInventory: () => Promise<void>;
  save: (draft: ProductDraft, id?: string) => Promise<string>;
  saveVendor: (draft: SupplierDraft, id?: string) => Promise<string>;
  move: (
    id: string,
    type: OperationType,
    qty: number,
    note: string,
    supplierId?: string,
    options?: MovementOptions,
  ) => Promise<void>;
  count: (
    id: string,
    quantity: number,
    expected: number,
    note: string,
    lotId?: string,
  ) => Promise<void>;
  addLocation: (location: Location) => Promise<void>;
  transfer: (lotId: string, to: string, note: string) => Promise<void>;
  draftOrders: (coverage: number, lead: number) => Promise<void>;
  changeOrder: (
    id: string,
    status: PurchaseOrder["status"],
    quantities?: Record<string, number>,
  ) => Promise<void>;
}
export const InventoryContext = createContext<Store | null>(null);
const empty: Inventory = {
  version: 3,
  locations: [],
  lots: [],
  orders: [],
  trackingSince: new Date().toISOString(),
  products: [],
  movements: [],
  suppliers: [],
};
export function InventoryProvider({ children }: React.PropsWithChildren) {
  const auth = useAuth();
  const [data, setData] = useState(empty),
    [loading, setLoading] = useState(true),
    [error, setError] = useState<string | null>(null),
    [busy, setBusy] = useState(false);
  const ref = useRef(data),
    revisionRef = useRef(1),
    locked = useRef(false);
  const mounted = useRef(true);
  const publish = useCallback((v: Snapshot) => {
    if (!mounted.current) return;
    ref.current = v.data;
    revisionRef.current = v.revision;
    setData(v.data);
  }, []);
  const refresh = useCallback(
    async (initial = false) => {
      if (locked.current) return;
      locked.current = true;
      if (initial) {
        setLoading(true);
        setError(null);
      }
      try {
        {
          const next = await loadInventory(auth.token ?? undefined);
          publish({ data: next.inventory, revision: next.revision });
        }
      } catch (e) {
        if (mounted.current && initial) setError((e as Error).message);
      } finally {
        locked.current = false;
        if (mounted.current) setLoading(false);
      }
    },
    [publish, auth.token],
  );
  useEffect(() => {
    mounted.current = true;
    void refresh(true);
    return () => {
      mounted.current = false;
    };
  }, [refresh]);
  useEffect(() => {
    if (loading) return;
    void Promise.all([
      evaluateStockReminders(data),
      evaluateExpiryReminders(data),
    ]).catch(() => undefined);
  }, [data, loading]);
  const commit = async (
    update: (s: Inventory) => Inventory,
    stampActor = true,
  ) => {
    if (locked.current)
      throw Error("Espera a que finalice la operación actual.");
    locked.current = true;
    setBusy(true);
    try {
      const draft = update(ref.current);
      const oldMovementIds = new Set(
        ref.current.movements.map((movement) => movement.id),
      );
      const next =
        stampActor && auth.user
          ? {
              ...draft,
              movements: draft.movements.map((movement) =>
                oldMovementIds.has(movement.id)
                  ? movement
                  : {
                      ...movement,
                      actorId: auth.user!.id,
                      actorName: auth.user!.email,
                    },
              ),
            }
          : draft;
      const revision = await persistInventory(
        next,
        auth.token ?? undefined,
        revisionRef.current,
      );
      publish({ data: next, revision });
    } catch (e) {
      if ((e as Error).message.includes("Otra persona guardó cambios")) {
        locked.current = false;
        await refresh(false);
      }
      throw e;
    } finally {
      locked.current = false;
      if (mounted.current) setBusy(false);
    }
  };
  const uid = () =>
    "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
      const r = Math.floor(Math.random() * 16);
      return (c === "x" ? r : (r & 3) | 8).toString(16);
    });
  const isAdmin = !auth.configured || auth.user?.role === "admin";
  const requireAdmin = () => {
    if (!isAdmin)
      throw new Error(
        "Esta acción está disponible para el administrador del almacén.",
      );
  };
  const reload = useCallback(() => refresh(!!error), [refresh, error]);
  const value: Store = {
    data,
    isAdmin,
    loading,
    error,
    busy,
    reload,
    importLocalInventory: async () => {
      requireAdmin();
      if (!auth.configured || !auth.token)
        throw new Error(
          "La importación al servidor requiere una sesión conectada.",
        );
      if (
        ref.current.products.length ||
        ref.current.lots.length ||
        ref.current.movements.length ||
        ref.current.suppliers.length
      )
        throw new Error(
          "El inventario del servidor ya tiene datos. La importación solo está disponible en un almacén vacío.",
        );
      const local = await loadSavedLocalInventory();
      if (!local)
        throw new Error(
          "No hay un inventario guardado en este dispositivo para importar.",
        );
      await commit(() => local, false);
    },
    save: async (draft, id) => {
      requireAdmin();
      const created = id ?? uid();
      const clean = draft;
      await commit((s) => saveProduct(s, clean, created));
      return created;
    },
    saveVendor: async (draft, id) => {
      requireAdmin();
      const created = id ?? uid();
      await commit((s) => saveSupplier(s, draft, created));
      return created;
    },
    move: async (id, type, qty, note, supplierId, options) => {
      if (!isAdmin && !["entrada", "salida", "merma"].includes(type))
        throw new Error(
          "El empleado solo puede registrar entradas, salidas y mermas.",
        );
      await commit((s) =>
        recordMovement(
          s,
          id,
          type,
          qty,
          note,
          uid(),
          new Date().toISOString(),
          isAdmin ? supplierId : undefined,
          isAdmin ? options : { ...options, orderId: undefined },
        ),
      );
    },
    count: async (id, quantity, expected, note, lotId) => {
      requireAdmin();
      await commit((s) =>
        recordCount(
          s,
          id,
          quantity,
          expected,
          note,
          uid(),
          new Date().toISOString(),
          lotId,
        ),
      );
    },
    addLocation: async (location) => {
      requireAdmin();
      await commit((s) => saveLocation(s, location));
    },
    transfer: async (lotId, to, note) => {
      requireAdmin();
      await commit((s) =>
        transferLot(s, lotId, to, note, uid(), new Date().toISOString()),
      );
    },
    draftOrders: async (coverage, lead) => {
      requireAdmin();
      await commit((s) =>
        createDrafts(s, coverage, lead, uid(), new Date().toISOString()),
      );
    },
    changeOrder: async (id, status, quantities) => {
      requireAdmin();
      await commit((s) => updateOrder(s, id, status, quantities));
    },
  };
  return (
    <InventoryContext.Provider value={value}>
      {children}
    </InventoryContext.Provider>
  );
}
