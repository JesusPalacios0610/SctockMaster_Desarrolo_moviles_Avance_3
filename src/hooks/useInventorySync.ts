import { useCallback } from "react";
import { AppState } from "react-native";
import { useFocusEffect } from "@react-navigation/native";
import { useInventory } from "./useInventory";
import { useAuth } from "../context/AuthContext";

export function useInventorySync() {
  const { reload } = useInventory();
  const auth = useAuth();
  useFocusEffect(
    useCallback(() => {
      if (!auth.configured || !auth.token) return;
      void reload();
      const timer = setInterval(() => void reload(), 20_000);
      const appState = AppState.addEventListener("change", (state) => {
        if (state === "active") void reload();
      });
      return () => {
        clearInterval(timer);
        appState.remove();
      };
    }, [auth.configured, auth.token, reload]),
  );
}
