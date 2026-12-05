import type { Product } from "./types";

/**
 * 원가표 (2026-12-05) — 거래처에서 묶음(세트)으로 산 값 ÷ 개수 = 1개당 원가, 1개당 판매가와 비교해 마진.
 * 화면·엑셀이 같은 계산을 써요.
 */

/** 세트 원가 ÷ 개수 (원 단위 반올림). 세트 원가가 없으면 null */
export function unitCostOf(packCost: number | null | undefined, packQty: number | null | undefined): number | null {
  if (!packCost || packCost <= 0) return null;
  const q = packQty && packQty >= 1 ? packQty : 1;
  return Math.round(packCost / q);
}

/** 1개당 마진 (판매가 − 원가) — 판매가나 원가가 없으면 null */
export function marginOf(p: Pick<Product, "cost_price" | "sale_price">): number | null {
  if (!p.sale_price || !p.cost_price) return null;
  return p.sale_price - p.cost_price;
}

/** 마진율 % (마진 ÷ 판매가) — 소수 첫째 자리 */
export function marginRateOf(p: Pick<Product, "cost_price" | "sale_price">): number | null {
  const m = marginOf(p);
  if (m === null || !p.sale_price) return null;
  return Math.round((m / p.sale_price) * 1000) / 10;
}

/** 세트 값·개수가 1개당 원가와 맞는지 (상품 화면에서 원가만 따로 고치면 어긋날 수 있어요) */
export const packMatches = (p: Pick<Product, "cost_price" | "pack_cost" | "pack_qty">) => {
  const u = unitCostOf(p.pack_cost, p.pack_qty);
  return u !== null && u === p.cost_price;
};

/** 마진율 색 — 30% 아래면 노랑, 0 아래(손해)면 빨강 */
export const rateTone = (rate: number | null) =>
  rate === null ? "text-ink-faint" : rate < 0 ? "text-danger" : rate < 30 ? "text-butter-700" : "text-matcha-700";
