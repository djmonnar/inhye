import type { SupplierKind } from "./types";

/**
 * 구매처 구분 (스키마 v17, 2026-12-05) — 사장님이 정한 다섯 가지:
 * 온라인 · 네이버밴드 · 남도마켓 · 오프라인 · 기타.
 * ‘도매’(wholesale)는 예전 값이라 DB엔 남겨 두지만 새로 고를 땐 안 보여요 (구매처를 열어 다섯 중 하나로 바꾸면 돼요).
 * 앱 화면·챗봇·엑셀이 같이 써요.
 */
export const KIND_ORDER: SupplierKind[] = ["online", "band", "namdo", "offline", "etc"];

export const KIND_LABEL: Record<SupplierKind, string> = {
  online: "온라인",
  band: "네이버밴드",
  namdo: "남도마켓",
  offline: "오프라인",
  etc: "기타",
  wholesale: "도매(예전)",
};

/** 고를 수 있는 구분 — 지금 값이 예전 ‘도매’면 그것도 같이 (안 그러면 고르는 칸이 비어 보여요) */
export const kindChoices = (current?: SupplierKind): SupplierKind[] =>
  current && !KIND_ORDER.includes(current) ? [...KIND_ORDER, current] : KIND_ORDER;

/** 말·엑셀 글자에서 구분 읽기 */
export function parseKind(s: string): SupplierKind | null {
  if (/밴드|band/i.test(s)) return "band";
  if (/남도/.test(s)) return "namdo";
  if (/온라인|인터넷|online/i.test(s)) return "online";
  if (/오프라인|매장|시장|offline/i.test(s)) return "offline";
  if (/도매|wholesale/i.test(s)) return "wholesale";
  if (/기타|etc/i.test(s)) return "etc";
  return null;
}
