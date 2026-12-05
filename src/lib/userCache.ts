import { getRemember } from "./supabase";
import type { AppUser } from "./types";

/**
 * 마지막으로 확인한 로그인 사용자를 이 기기에 기억해 둬요 (2026-12-06, 로딩 줄이기).
 * 앱을 열면 서버에 물어보기 전에 이걸로 화면부터 그리고, 뒤에서 진짜 로그인 상태를 확인해요.
 * 여기 적힌 역할(admin·staff)은 **화면을 고르는 데만** 써요 — 실제 권한은 DB(RLS)와 서버가 따로 확인해요.
 * 자동 로그인이면 localStorage, 아니면 이 탭(sessionStorage)에만 — 로그인 정보(popo.auth)와 같은 곳.
 */
const KEY = "popo.user";

let loaded = false;
let current: AppUser | null = null;
const listeners = new Set<() => void>();

function parse(raw: string | null): AppUser | null {
  if (!raw) return null;
  try {
    const u = JSON.parse(raw) as Partial<AppUser> | null;
    if (!u || typeof u.id !== "string" || typeof u.username !== "string" || typeof u.display_name !== "string") return null;
    if (u.role !== "admin" && u.role !== "staff" && u.role !== "pending") return null;
    return { id: u.id, username: u.username, display_name: u.display_name, role: u.role };
  } catch {
    return null;
  }
}

function load() {
  if (loaded || typeof window === "undefined") return;
  loaded = true;
  try {
    current = parse(localStorage.getItem(KEY) ?? sessionStorage.getItem(KEY));
  } catch {
    current = null; // 사생활 보호 모드 등 — 기억 없이 그대로 동작해요
  }
}

/** 기억해 둔 사용자 (없으면 null). 같은 값이면 늘 같은 객체를 돌려줘요 (useSyncExternalStore용) */
export function readCachedUser(): AppUser | null {
  load();
  return current;
}

export function writeCachedUser(user: AppUser | null) {
  load();
  const a = current;
  if (a === user || (a && user && a.id === user.id && a.role === user.role && a.username === user.username && a.display_name === user.display_name)) return;
  current = user;
  try {
    localStorage.removeItem(KEY);
    sessionStorage.removeItem(KEY);
    if (user) (getRemember() ? localStorage : sessionStorage).setItem(KEY, JSON.stringify(user));
  } catch {
    /* 저장소를 못 써도 이번 화면에서는 current 로 동작해요 */
  }
  for (const cb of listeners) cb();
}

export function subscribeCachedUser(cb: () => void): () => void {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}
