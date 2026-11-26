import React, { createContext, useCallback, useContext, useEffect, useState } from "react";
import { Platform } from "react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";
import * as SecureStore from "expo-secure-store";
import {
  ApiUser,
  apiConfigured,
  currentUser,
  loginRequest,
  registerRequest,
} from "../services/api";

const TOKEN_KEY = "@stockmaster/auth/token-v1";
interface AuthStore {
  configured: boolean;
  loading: boolean;
  token: string | null;
  user: ApiUser | null;
  error: string | null;
  login: (email: string, password: string) => Promise<void>;
  register: (email: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
  retry: () => Promise<void>;
}
const AuthContext = createContext<AuthStore | null>(null);

async function readToken() {
  return Platform.OS === "web"
    ? AsyncStorage.getItem(TOKEN_KEY)
    : SecureStore.getItemAsync(TOKEN_KEY);
}
async function writeToken(token: string) {
  if (Platform.OS === "web") await AsyncStorage.setItem(TOKEN_KEY, token);
  else await SecureStore.setItemAsync(TOKEN_KEY, token);
}
async function deleteToken() {
  if (Platform.OS === "web") await AsyncStorage.removeItem(TOKEN_KEY);
  else await SecureStore.deleteItemAsync(TOKEN_KEY);
}

export function AuthProvider({ children }: React.PropsWithChildren) {
  const [loading, setLoading] = useState(apiConfigured);
  const [token, setToken] = useState<string | null>(null);
  const [user, setUser] = useState<ApiUser | null>(null);
  const [error, setError] = useState<string | null>(null);

  const retry = useCallback(async () => {
    if (!apiConfigured) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const saved = await readToken();
      if (!saved) {
        setToken(null);
        setUser(null);
        return;
      }
      const result = await currentUser(saved);
      setToken(saved);
      setUser(result.user);
    } catch (e) {
      await deleteToken().catch(() => undefined);
      setToken(null);
      setUser(null);
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void retry();
  }, [retry]);

  const authenticate = useCallback(
    async (email: string, password: string, create: boolean) => {
      setLoading(true);
      setError(null);
      try {
        const result = create
          ? await registerRequest(email, password)
          : await loginRequest(email, password);
        await writeToken(result.token);
        setToken(result.token);
        setUser(result.user);
      } catch (e) {
        setError((e as Error).message);
        throw e;
      } finally {
        setLoading(false);
      }
    },
    [],
  );

  const logout = useCallback(async () => {
    await deleteToken().catch(() => undefined);
    setToken(null);
    setUser(null);
    setError(null);
  }, []);

  return (
    <AuthContext.Provider
      value={{
        configured: apiConfigured,
        loading,
        token,
        user,
        error,
        login: (email, password) => authenticate(email, password, false),
        register: (email, password) => authenticate(email, password, true),
        logout,
        retry,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const value = useContext(AuthContext);
  if (!value) throw new Error("useAuth debe usarse dentro de AuthProvider.");
  return value;
}
