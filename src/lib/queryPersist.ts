import type { Query } from "@tanstack/react-query";
import type { PersistedClient, Persister } from "@tanstack/react-query-persist-client";
import { createStore, del, get, set, type UseStore } from "idb-keyval";
import { getRemember } from "./supabase";
import { readCachedUser } from "./userCache";

/**
 * 받아 온 데이터를 이 기기에 저장해 두고(IndexedDB), 앱을 다시 열면 그것부터 보여 줘요 (2026-12-06, 로딩 줄이기).
 * 보여 준 뒤에는 늘 하던 대로 새로 받아서 바꿔요 — 저장된 건 ‘잠깐 먼저 보이는 지난 화면’이에요.
 *
 * 지킬 것:
 * - 사용자마다 따로: 저장할 때 사용자 id를 같이 적고, 꺼낼 때 지금 사용자와 다르면 버려요. 로그아웃하면 지워요.
 * - 자동 로그인을 끈 기기(공용 기기)에는 저장하지 않아요 — 탭을 닫으면 로그인도 풀리는 기기라서요.
 * - 실시간이어야 하는 것(CCTV·인쇄 대기열·노트북 켜짐)과 직원 목록은 저장하지 않아요 (PERSIST_KEYS에 없는 건 안 저장).
 */

/** 저장 모양을 바꾸면 올려요 — 올리면 기기에 저장된 지난 데이터를 한 번 버려요 */
export const CACHE_VERSION = "1";
/** 이보다 오래된 저장분은 안 꺼내요 */
export const CACHE_MAX_AGE = 7 * 24 * 3600_000;

/** 저장해 두는 조회 (queryKey의 첫 칸) */
const PERSIST_KEYS = new Set([
  "products",
  "suppliers",
  "moves",
  "orders",
  "sources",
  "barcode-issues",
  "label-design",
  "pos",
  "pos-live",
  "pos-receipts",
  "pos-sold",
  "kakao",
  "kakao-bot",
  "logen",
  "alerts",
]);

/** 저장할 조회인지 — 잘 받은 것만, 그리고 일주일 넘게 새로 안 받은 건 빼요(날짜별 매출·상품별 기록이 끝없이 쌓이지 않게) */
export function shouldPersistQuery(q: Query): boolean {
  return q.state.status === "success" && PERSIST_KEYS.has(String(q.queryKey[0])) && q.state.dataUpdatedAt > Date.now() - CACHE_MAX_AGE;
}

const KEY = "client";
let db: UseStore | null = null;
function idb(): UseStore {
  db ??= createStore("popo-cache", "query");
  return db;
}

interface Saved {
  uid: string;
  client: PersistedClient;
}

/** 지금 저장해도 되는 사용자 id (없으면 저장·꺼내기 안 함) */
function owner(): string | null {
  return getRemember() ? (readCachedUser()?.id ?? null) : null;
}

export function createQueryPersister(throttleMs = 1000): Persister {
  let pending: PersistedClient | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;

  const flush = () => {
    if (timer) clearTimeout(timer);
    timer = null;
    const client = pending;
    pending = null;
    const uid = owner();
    if (!client || !uid) return;
    // 저장이 안 되면(용량·사생활 보호 모드) 그냥 넘어가요 — 다음에 새로 받으면 돼요
    set(KEY, { uid, client } satisfies Saved, idb()).catch(() => {});
  };

  if (typeof window !== "undefined") {
    // 앱을 내리거나 닫을 때 마지막 1초치를 놓치지 않게
    window.addEventListener("pagehide", flush);
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "hidden") flush();
    });
  }

  return {
    persistClient(client) {
      pending = client;
      timer ??= setTimeout(flush, throttleMs);
    },
    async restoreClient() {
      const uid = owner();
      if (!uid) return undefined;
      // 꺼내는 동안은 새로 받기도 기다려요 → 저장소가 답이 없거나 못 열면(드물게 아이폰·사생활 보호 모드) 1.5초만 보고 그냥 새로 받아요
      const saved = await Promise.race([
        (get(KEY, idb()) as Promise<Saved | undefined>).catch(() => undefined),
        new Promise<undefined>((done) => setTimeout(done, 1500)),
      ]);
      return saved && saved.uid === uid ? saved.client : undefined;
    },
    async removeClient() {
      pending = null;
      await del(KEY, idb()).catch(() => {});
    },
  };
}
