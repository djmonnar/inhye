"use client";

import { QueryClient, QueryClientProvider, useQueryClient } from "@tanstack/react-query";
import { PersistQueryClientProvider } from "@tanstack/react-query-persist-client";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { IS_DEMO } from "@/lib/config";
import { CACHE_MAX_AGE, CACHE_VERSION, createQueryPersister, shouldPersistQuery } from "@/lib/queryPersist";
import { store } from "@/lib/store";
import type { AppUser } from "@/lib/types";
import { readCachedUser, subscribeCachedUser, writeCachedUser } from "@/lib/userCache";
import { Mascot, type Mood } from "./Mascot";

/* ---------------------------------- auth ---------------------------------- */

interface AuthState {
  user: AppUser | null;
  loading: boolean;
  refresh: () => Promise<void>;
  signOut: () => Promise<void>;
}

const AuthCtx = createContext<AuthState | null>(null);

/** 기기에 저장해 둔 지난 데이터 (체험 모드는 데이터가 이미 이 기기에 있어서 안 써요) */
const persister = IS_DEMO ? null : createQueryPersister();
const noUser = () => null;

/**
 * 로그인 상태. 앱을 열면 기억해 둔 사용자(userCache)로 화면부터 그리고, 뒤에서 진짜 로그인 상태를 확인해요
 * — 예전엔 서버 답을 기다리는 동안 포포만 떠 있었어요.
 */
function AuthProvider({ children }: { children: ReactNode }) {
  const qc = useQueryClient();
  const user = useSyncExternalStore(subscribeCachedUser, readCachedUser, noUser);
  const [checked, setChecked] = useState(false);

  /** 지난 사용자의 데이터를 화면·기기에서 지워요 */
  const forget = useCallback(async () => {
    qc.clear();
    await persister?.removeClient();
  }, [qc]);

  /** 서버가 알려 준 지금 사용자 (null = 로그인 안 됨) */
  const settle = useCallback(
    async (next: AppUser | null) => {
      const before = readCachedUser();
      if (before && before.id !== next?.id) await forget();
      writeCachedUser(next);
      setChecked(true);
    },
    [forget],
  );
  // 인터넷이 안 돼서 확인을 못 했어요 — 기억해 둔 사용자가 있으면 그대로(저장된 화면), 없으면 로그인 화면으로
  const unsure = useCallback(() => setChecked(true), []);

  const refresh = useCallback(() => store().getUser().then(settle, unsure), [settle, unsure]);

  useEffect(() => {
    store().getUser().then(settle, unsure);
    return store().onAuthChange(() => void refresh());
  }, [refresh, settle, unsure]);

  const signOut = useCallback(async () => {
    await store().signOut();
    await forget();
    writeCachedUser(null);
  }, [forget]);

  return <AuthCtx.Provider value={{ user, loading: !checked && !user, refresh, signOut }}>{children}</AuthCtx.Provider>;
}

export function useAuth(): AuthState {
  const ctx = useContext(AuthCtx);
  if (!ctx) throw new Error("useAuth outside provider");
  return ctx;
}

/* --------------------------------- toasts --------------------------------- */

interface Toast {
  id: number;
  text: string;
  mood: Mood;
}

const ToastCtx = createContext<(text: string, mood?: Mood) => void>(() => {});

function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const seq = useRef(0);

  const push = useCallback((text: string, mood: Mood = "happy") => {
    const id = ++seq.current;
    setToasts((t) => [...t.slice(-2), { id, text, mood }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 2800);
  }, []);

  return (
    <ToastCtx.Provider value={push}>
      {children}
      <div
        className="pointer-events-none fixed inset-x-0 top-0 z-[60] flex flex-col items-center gap-2 px-4"
        style={{ paddingTop: "calc(env(safe-area-inset-top) + 0.75rem)" }}
        aria-live="polite"
      >
        {toasts.map((t) => (
          <div
            key={t.id}
            className="card pointer-events-auto flex max-w-sm animate-pop-in items-center gap-2 py-2 pl-2 pr-4 shadow-soft"
          >
            <Mascot mood={t.mood} size={34} />
            <span className="text-[15px] font-medium">{t.text}</span>
          </div>
        ))}
      </div>
    </ToastCtx.Provider>
  );
}

export function useToast() {
  return useContext(ToastCtx);
}

/* -------------------------------- providers ------------------------------- */

export function Providers({ children }: { children: ReactNode }) {
  const [qc] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          // gcTime: 기기에 저장해 둔 지난 데이터가 꺼내자마자 버려지지 않게 하루 (기본 5분)
          queries: { staleTime: 30_000, gcTime: 24 * 3600_000, retry: 1, refetchOnWindowFocus: true },
        },
      }),
  );
  const tree = (
    <AuthProvider>
      <ToastProvider>{children}</ToastProvider>
    </AuthProvider>
  );
  if (!persister) return <QueryClientProvider client={qc}>{tree}</QueryClientProvider>;
  return (
    <PersistQueryClientProvider
      client={qc}
      persistOptions={{
        persister,
        maxAge: CACHE_MAX_AGE,
        buster: CACHE_VERSION,
        dehydrateOptions: { shouldDehydrateQuery: shouldPersistQuery },
      }}
    >
      {tree}
    </PersistQueryClientProvider>
  );
}
