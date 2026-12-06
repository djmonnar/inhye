import { shiftDay } from "./day";
import type { PosSold, Product } from "./types";

/**
 * 상품별 팔린 개수 — 기간·묶기·찾기 (계산만, 빅솔론·DB 없이 시험할 수 있어요).
 * 숫자는 빅솔론 ‘상품별 판매 합계’ 그대로예요 (취소·반품은 빅솔론이 빼 줘요, 판매 후 최대 10분 뒤 반영).
 */

/** 보여 주는 기간(오늘 포함 며칠). 기간마다 빅솔론을 한 번씩 부르니 함부로 늘리지 않기 (빅솔론은 한 번에 31일까지) */
export const SOLD_SPANS = [1, 7, 30] as const;
export type SoldSpan = (typeof SOLD_SPANS)[number];
export const DEFAULT_SOLD_SPAN: SoldSpan = 30;

export const isSoldSpan = (v: unknown): v is SoldSpan => SOLD_SPANS.includes(v as SoldSpan);

/** "오늘" · "최근 7일" · "최근 30일" */
export const soldSpanLabel = (span: SoldSpan) => (span === 1 ? "오늘" : `최근 ${span}일`);
/** "오늘" · "7일" · "30일" */
export const soldSpanShort = (span: SoldSpan) => (span === 1 ? "오늘" : `${span}일`);

/** 오늘을 넣어 며칠치 (span = 7 → 6일 전 ~ 오늘) */
export function soldRange(today: string, span: SoldSpan): { start: string; end: string } {
  return { start: shiftDay(today, 1 - span), end: today };
}

export interface SoldCount {
  qty: number;
  amount: number;
}

/** 빅솔론 상품별 합계 → 코드별 [개수, 금액]. 같은 코드가 여러 줄이면 더하고, 코드가 없거나 0인 줄은 빼요 */
export function sumByCode(items: { code: string | null; qty: number; amount: number }[]): Record<string, [number, number]> {
  const out: Record<string, [number, number]> = {};
  for (const it of items) {
    const code = (it.code ?? "").trim();
    if (!code) continue;
    const cur = out[code] ?? [0, 0];
    out[code] = [cur[0] + (Number.isFinite(it.qty) ? it.qty : 0), cur[1] + (Number.isFinite(it.amount) ? it.amount : 0)];
  }
  for (const [code, [qty, amount]] of Object.entries(out)) if (qty === 0 && amount === 0) delete out[code];
  return out;
}

/**
 * 이 상품이 그 기간에 팔린 개수. 모르면 null — 아직 못 받았거나, 빅솔론 상품 코드가 없는 상품.
 * 코드는 있는데 합계에 없으면 0개(안 팔림)예요.
 */
export function soldOf(sold: PosSold | null | undefined, product: Pick<Product, "id" | "kiosk_code">, span: SoldSpan): SoldCount | null {
  if (!sold) return null;
  // 체험 모드 샘플은 빅솔론 코드가 없는 상품이 많아서 상품 id로도 찾아요
  const key = product.kiosk_code ?? (sold.sample ? product.id : null);
  if (!key) return null;
  const hit = sold.spans[String(span) as keyof PosSold["spans"]]?.[key];
  return hit ? { qty: hit[0], amount: hit[1] } : { qty: 0, amount: 0 };
}

/** 팔린 순서로 줄 세우는 기준 — 개수(많이 팔린순) · 금액(판매 금액순) */
export const SOLD_SORTS = [
  { by: "qty", label: "많이 팔린순" },
  { by: "amount", label: "판매 금액순" },
] as const;
export type SoldSort = (typeof SOLD_SORTS)[number]["by"];

/**
 * 많이 팔린 것부터 (정렬용). by = "qty"면 개수 → 금액, "amount"면 금액 → 개수 순으로 봐요.
 * 팔린 개수를 모르는 상품(null)은 맨 뒤. 0이면 순서를 못 가린 거예요 (이름순 등은 부르는 쪽에서).
 */
export function compareSold(x: SoldCount | null, y: SoldCount | null, by: SoldSort): number {
  if (!x || !y) return (y ? 1 : 0) - (x ? 1 : 0);
  return by === "qty" ? y.qty - x.qty || y.amount - x.amount : y.amount - x.amount || y.qty - x.qty;
}

/** 팔리는 빠르기 — "하루 2.3개꼴" · "하루 0.8개꼴" · "15일에 1개꼴"(이틀에 하나보다 느릴 때). 안 팔렸거나 하루치면 "" */
export function soldPace(qty: number, span: SoldSpan): string {
  if (qty <= 0 || span <= 1) return "";
  const perDay = qty / span;
  if (perDay >= 0.5) return `하루 ${perDay >= 10 ? Math.round(perDay) : (Math.round(perDay * 10) / 10).toFixed(1).replace(/\.0$/, "")}개꼴`;
  return `${Math.round(span / qty)}일에 1개꼴`;
}
