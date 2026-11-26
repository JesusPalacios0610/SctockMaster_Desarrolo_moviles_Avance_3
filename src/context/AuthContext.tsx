import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
} from "react";
import { Platform } from "react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";
import * as SecureStore from "expo-secure-store";
import {
  ApiUser,
  apiConfigured,
  currentUser,
  getWorkspace,
  loginRequest,
  registerRequest,
  rotateWorkspaceInvite,
  WorkspaceInfo,
} from "../services/api";

const TOKEN_KEY = "@stockmaster/auth/token-v1";
const SECURE_STORE_TOKEN_KEY = "stockmaster-auth-token-v1";
interface AuthStore {
  configured: boolean;
  loading: boolean;
  token: string | null;
  user: ApiUser | null;
  error: string | null;
  workspace: WorkspaceInfo | null;
  login: (email: string, password: string) => Promise<void>;
  register: (
    email: string,
    password: string,
    workspaceName?: string,
    inviteCode?: string,
  ) => Promise<void>;
  refreshWorkspace: () => Promise<void>;
  rotateInvite: () => Promise<void>;
  logout: () => Promise<void>;
  retry: () => Promise<void>;
}
const AuthContext = createContext<AuthStore | null>(null);

async function readToken() {
  return Platform.OS === "web"
    ? AsyncStorage.getItem(TOKEN_KEY)
    : SecureStore.getItemAsync(SECURE_STORE_TOKEN_KEY);
}
async function writeToken(token: string) {
  if (Platform.OS === "web") await AsyncStorage.setItem(TOKEN_KEY, token);
  else await SecureStore.setItemAsync(SECURE_STORE_TOKEN_KEY, token);
}
async function deleteToken() {
  if (Platform.OS === "web") await AsyncStorage.removeItem(TOKEN_KEY);
  else await SecureStore.deleteItemAsync(SECURE_STORE_TOKEN_KEY);
}

export function AuthProvider({ children }: React.PropsWithChildren) {
  const [loading, setLoading] = useState(apiConfigured);
  const [token, setToken] = useState<string | null>(null);
  const [user, setUser] = useState<ApiUser | null>(null);
  const [workspace, setWorkspace] = useState<WorkspaceInfo | null>(null);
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
        setWorkspace(null);
        return;
      }
      const result = await currentUser(saved);
      const workspaceResult = await getWorkspace(saved);
      setToken(saved);
      setUser(result.user);
      setWorkspace(workspaceResult.workspace);
    } catch (e) {
      await deleteToken().catch(() => undefined);
      setToken(null);
      setUser(null);
      setWorkspace(null);
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void retry();
  }, [retry]);

  const authenticate = useCallback(
    async (
      email: string,
      password: string,
      create: boolean,
      workspaceName?: string,
      inviteCode?: string,
    ) => {
      setLoading(true);
      setError(null);
      try {
        const result = create
          ? await registerRequest(email, password, workspaceName, inviteCode)
          : await loginRequest(email, password);
        const workspaceResult = await getWorkspace(result.token);
        await writeToken(result.token);
        setToken(result.token);
        setUser(result.user);
        setWorkspace(workspaceResult.workspace);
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
    setWorkspace(null);
    setError(null);
  }, []);

  const refreshWorkspace = useCallback(async () => {
    if (!token) return;
    const result = await getWorkspace(token);
    setWorkspace(result.workspace);
  }, [token]);
  const rotateInvite = useCallback(async () => {
    if (!token || user?.role !== "admin")
      throw new Error("Solo el administrador puede renovar la invitación.");
    const result = await rotateWorkspaceInvite(token);
    setWorkspace((current) =>
      current ? { ...current, inviteCode: result.inviteCode } : current,
    );
    setUser((current) =>
      current ? { ...current, inviteCode: result.inviteCode } : current,
    );
  }, [token, user?.role]);

  return (
    <AuthContext.Provider
      value={{
        configured: apiConfigured,
        loading,
        token,
        user,
        workspace,
        error,
        login: (email, password) => authenticate(email, password, false),
        register: (email, password, workspaceName, inviteCode) =>
          authenticate(email, password, true, workspaceName, inviteCode),
        refreshWorkspace,
        rotateInvite,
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
