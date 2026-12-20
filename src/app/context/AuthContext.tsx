import { useI18n } from '../i18n';
import { clearPublicSnapshots } from '../lib/publicSnapshots';
import { useDocumentHydration } from './DocumentData';
import { startTransition, createContext, useContext, useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { api, ApiError } from '../lib/api';
import { clearAuthCache } from '../lib/authToken';

type User = {
  id: number;
  username: string;
  email: string;
  role: 'owner' | 'admin' | 'editor' | 'user';
  status?: string;
  can_comment?: number;
};

type AuthContextValue = {
  user: User | null;
  loading: boolean;
  login: (email: string, password: string) => Promise<User>;
  googleLogin: (credential: string, returnTo?:string) => Promise<User>;
  register: (
    username: string,
    email: string,
    password: string,
  ) => Promise<void>;
  logout: () => Promise<boolean>;
  loggingOut: boolean;
  logoutError: string;
  refreshUser: () => Promise<User | null>;
};

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const { t,locale } = useI18n();
  const documentReady = useDocumentHydration();
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const previousUser = useRef(user?.id);
  useEffect(() => { if(previousUser.current !== user?.id) { previousUser.current=user?.id; clearPublicSnapshots(); } }, [user?.id]);

  const [loggingOut, setLoggingOut] = useState(false);
  const [logoutError, setLogoutError] = useState('');
  const authVersion = useRef(0);
  const logoutRequest = useRef<Promise<boolean> | null>(null);
  const loginRequest = useRef<Promise<User> | null>(null);

  const refreshUser = async () => {
    if (logoutRequest.current) return null;
    const version = authVersion.current;
    try {
      const data = await api('/auth/session', { cache: 'no-store' });
      // Fetch immediately, but don't invalidate a still-dehydrated public route.
      await documentReady;
      if (version !== authVersion.current) return null;
      if (!data.user) clearAuthCache();
      // The initial session restores the current visitor. Already rendered public
      // content belongs to this same visit, so avoid clearing it on first paint.
      if (version === 0 && loading) previousUser.current = data.user?.id;
      startTransition(()=>setUser(data.user));
      return data.user;
    } catch (error) {
      if (version !== authVersion.current) return null;
      if (error instanceof ApiError && [401, 403].includes(error.status)) {
        clearAuthCache();
        setUser(null);
      }
      return null;
    }
  };

  useEffect(() => {
    refreshUser().finally(async () => { await documentReady; startTransition(()=>setLoading(false)); });
    const onLogout = (event: StorageEvent) => {
      if (event.key !== 'mooncci:logout' || !event.newValue) return;
      authVersion.current += 1;
      clearAuthCache();
      setUser(null);
      setLogoutError('');
    };
    window.addEventListener('storage', onLogout);
    return () => window.removeEventListener('storage', onLogout);
  }, []);

  const authenticate = (path: string, body: object): Promise<User> => {
    if (logoutRequest.current) throw new Error(t("m_6d470b7808"));
    if (loginRequest.current) throw new Error(t("m_c0279e3436"));
    const version = ++authVersion.current;
    const request = (async () => {
      try {
        const data = await api(path, {
          method: 'POST', body: JSON.stringify(body),
        });
        if (data.registration_required) {
          if (version === authVersion.current) window.location.assign('/complete-registration');
          throw new Error(t("m_59d8fd77de"));
        }
        if (version === authVersion.current) {
          clearAuthCache();
          setLogoutError('');
          setUser(data.user);
        }
        return data.user;
      } finally { loginRequest.current = null; }
    })();
    loginRequest.current = request;
    return request;
  };
  const login = (email: string, password: string) => authenticate('/auth/login', { email, password });

  const register = async (
    username: string,
    email: string,
    password: string,
  ) => {
    await api('/auth/register', {
      method: 'POST',
      body: JSON.stringify({ username, email, password,locale }),
    });
  };

  const googleLogin = (credential: string, returnTo?:string) => authenticate('/auth/google', { credential,return_to:returnTo,locale });

  const logout = (): Promise<boolean> => {
    if (logoutRequest.current) return logoutRequest.current;
    authVersion.current += 1;
    setLoggingOut(true);
    setLogoutError('');
    const request = (async () => {
      const controller = new AbortController();
      const timeout = window.setTimeout(() => controller.abort(), 60000);
      try {
        // Let a pending sign-in install its cookie before the server clears/revokes it.
        if (loginRequest.current) await loginRequest.current.catch(() => {});
        // The HttpOnly cookie must be cleared by the server before showing logout success.
        await api('/auth/logout', {
          method: 'POST',
          cache: 'no-store',
          signal: controller.signal,
        });
        authVersion.current += 1;
        clearAuthCache();
        setUser(null);
        try {
          localStorage.setItem(
            'mooncci:logout',
            `${Date.now()}:${Math.random()}`,
          );
        } catch {
          /* Storage may be disabled; cookie logout still succeeds. */
        }
        return true;
      } catch {
        setLogoutError(t("m_9f4e87a9c6"));
        return false;
      } finally {
        window.clearTimeout(timeout);
        logoutRequest.current = null;
        setLoggingOut(false);
      }
    })();
    logoutRequest.current = request;
    return request;
  };

  return (
    <AuthContext.Provider
      value={{
        user,
        loading,
        login,
        googleLogin,
        register,
        logout,
        loggingOut,
        logoutError,
        refreshUser,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const value = useContext(AuthContext);

  if (!value) {
    throw new Error('useAuth must be used inside AuthProvider');
  }

  return value;
}
