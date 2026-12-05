import { won } from "./format";
import type { PosReceipt } from "./types";

/**
 * 매출 알림 (2026-12-04) — 빅솔론 영수증에서 ‘새로 생긴 결제’를 골라 알림 글을 만들어요.
 * 서버(10분마다 확인)와 시험에서 같이 써요. DB·네트워크 없이 시험할 수 있게 여기엔 계산만.
 */

export interface SeenState {
  /** 마지막으로 본 날 (한국 날짜 YYYY-MM-DD) */
  day: string | null;
  /** 그날 이미 본 영수증 */
  seen: string[];
  /** 처음 켠 뒤 한 번 훑었는지 — 안 훑었으면 지금까지 결제는 알리지 않고 ‘본 것’으로만 */
  baselineDone: boolean;
}

export const receiptKey = (r: PosReceipt) => r.id || r.billNo || "";

/** 알릴 만한 결제 — 취소·반품된 건 빼요 */
export const isSale = (r: PosReceipt) => r.status === "PAID" && !r.cancelledAt && !r.returnedAt;

const amountOf = (r: PosReceipt) => r.paymentAmount || r.salesAmount;

/**
 * 새로 생긴 결제를 골라요.
 * - 처음 켰을 때는 지금까지 결제를 ‘본 것’으로만 적고 알리지 않아요 (켜자마자 오늘 것이 쏟아지지 않게).
 * - 날이 바뀌면 어제 영수증(prev)에서 못 본 것도 같이 알려요 (자정 직전 결제).
 */
export function pickNewSales(state: SeenState, today: string, todays: PosReceipt[], prev?: PosReceipt[]) {
  const sameDay = state.day === today;
  const seenToday = new Set(sameDay ? state.seen : []);
  const seenPrev = new Set(!sameDay && state.day ? state.seen : []);
  const fresh: PosReceipt[] = [];
  if (state.baselineDone) {
    if (prev && !sameDay) for (const r of prev) if (!seenPrev.has(receiptKey(r)) && isSale(r)) fresh.push(r);
    for (const r of todays) if (!seenToday.has(receiptKey(r)) && isSale(r)) fresh.push(r);
  }
  const seen = [...new Set([...seenToday, ...todays.map(receiptKey)])].filter(Boolean);
  return { fresh, next: { day: today, seen, baselineDone: true } satisfies SeenState };
}

/** 오늘 결제 합계 (취소·반품 빼고) */
export const salesTotal = (rs: PosReceipt[]) => rs.filter(isSale).reduce((n, r) => n + amountOf(r), 0);

const KST_TIME = new Intl.DateTimeFormat("ko-KR", { timeZone: "Asia/Seoul", hour: "numeric", minute: "2-digit" });

/** ‘소프비 피규어 2개 외 1개’ */
export function goodsLine(r: PosReceipt): string {
  const g = r.goods.filter((x) => x.name.trim());
  if (!g.length) return "상품 정보 없음";
  const first = `${g[0].name.trim()}${g[0].qty > 1 ? ` ${g[0].qty}개` : ""}`;
  return g.length > 1 ? `${first} 외 ${g.length - 1}개` : first;
}

/** 알림 제목·내용 — 한 건이면 금액·상품·결제수단·시각, 여러 건이면 건수·합계·상품 몇 개 */
export function salesAlertText(fresh: PosReceipt[], todayTotal: number): { title: string; body: string } {
  if (fresh.length === 1) {
    const r = fresh[0];
    const parts = [goodsLine(r), r.payments[0]?.method, r.at ? KST_TIME.format(new Date(r.at)) : null, `오늘 ${won(todayTotal)}`];
    return { title: `💰 ${won(amountOf(r))} 결제됐어요`, body: parts.filter(Boolean).join(" · ") };
  }
  const sum = fresh.reduce((n, r) => n + amountOf(r), 0);
  const names = [...new Set(fresh.flatMap((r) => r.goods.map((g) => g.name.trim()).filter(Boolean)))];
  const list = names.length ? `${names.slice(0, 3).join(", ")}${names.length > 3 ? ` 외 ${names.length - 3}개` : ""}` : null;
  return { title: `💰 새 결제 ${fresh.length}건 · ${won(sum)}`, body: [list, `오늘 ${won(todayTotal)}`].filter(Boolean).join(" · ") };
}

// ---------------------------------------------------------------------------
// 취소·반품 알림 + 재고 임박 알림 (2026-12-05)
// ---------------------------------------------------------------------------

/** 취소(VOID)·반품(RETURNED)된 영수증 */
export const isCancel = (r: PosReceipt) =>
  r.status === "VOID" || r.status === "RETURNED" || Boolean(r.cancelledAt) || Boolean(r.returnedAt);

const isReturn = (r: PosReceipt) => r.status === "RETURNED" || Boolean(r.returnedAt);

/** 기억해 두는 취소 영수증 수 (오래된 것부터 잊어요 — 살펴보는 건 최근 8일뿐이라 넉넉해요) */
const CANCEL_KEEP = 500;

/**
 * 새로 생긴 취소·반품을 골라요.
 * - seen이 null이면 처음 — 지금까지 취소는 ‘본 것’으로만 적고 알리지 않아요.
 * - 같은 영수증은 한 번만 (결제 취소 → 다시 봐도 조용히).
 */
export function pickCancels(seen: string[] | null, receipts: PosReceipt[]): { fresh: PosReceipt[]; next: string[] } {
  const byKey = new Map<string, PosReceipt>();
  for (const r of receipts) {
    const k = receiptKey(r);
    if (k && isCancel(r)) byKey.set(k, r);
  }
  if (seen === null) return { fresh: [], next: [...byKey.keys()].slice(-CANCEL_KEEP) };
  const had = new Set(seen);
  const fresh = [...byKey.entries()].filter(([k]) => !had.has(k)).map(([, r]) => r);
  return { fresh, next: [...seen, ...fresh.map(receiptKey)].slice(-CANCEL_KEEP) };
}

const KST_DAY = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Seoul", year: "numeric", month: "2-digit", day: "2-digit" });
const kstDayOf = (iso: string | null) => (iso ? KST_DAY.format(new Date(iso)) : null);

/** 취소·반품 때문에 판매 합계를 다시 받아야 하는 날 (결제한 날 + 취소·반품한 날, 한국 날짜) */
export function cancelDays(rs: PosReceipt[]): string[] {
  const days = new Set<string>();
  for (const r of rs) for (const d of [kstDayOf(r.at), kstDayOf(r.cancelledAt), kstDayOf(r.returnedAt)]) if (d) days.add(d);
  return [...days].sort();
}

/** 취소·반품 알림 글. restock = 재고 자동 차감이 켜져 있어 곧 되돌린다는 말을 붙일지 */
export function cancelAlertText(fresh: PosReceipt[], restock: boolean): { title: string; body: string } {
  const tail = restock ? "재고는 곧 되돌려요" : null;
  if (fresh.length === 1) {
    const r = fresh[0];
    const title = isReturn(r) ? `↩️ ${won(amountOf(r))} 반품됐어요` : `↩️ ${won(amountOf(r))} 결제가 취소됐어요`;
    const parts = [goodsLine(r), r.at ? `${KST_TIME.format(new Date(r.at))} 결제분` : null, tail];
    return { title, body: parts.filter(Boolean).join(" · ") };
  }
  const sum = fresh.reduce((n, r) => n + amountOf(r), 0);
  const names = [...new Set(fresh.flatMap((r) => r.goods.map((g) => g.name.trim()).filter(Boolean)))];
  const list = names.length ? `${names.slice(0, 3).join(", ")}${names.length > 3 ? ` 외 ${names.length - 3}개` : ""}` : null;
  return { title: `↩️ 취소·반품 ${fresh.length}건 · ${won(sum)}`, body: [list, tail].filter(Boolean).join(" · ") };
}

export type StockLevelName = "ok" | "low" | "out";

export interface StockDrop {
  name: string;
  /** 빠진 뒤 재고 */
  stock: number;
  level: StockLevelName;
}

const levelOf = (stock: number, safety: number): StockLevelName => (stock <= 0 ? "out" : safety > 0 && stock <= safety ? "low" : "ok");
const RANK: Record<StockLevelName, number> = { ok: 0, low: 1, out: 2 };

/**
 * 이번에 팔려서 ‘임박’이나 ‘품절’로 넘어간 상품만 골라요 (이미 임박·품절이던 건 다시 안 알려요).
 * change = 이번에 바뀐 재고 (팔리면 음수).
 */
export function pickStockDrops(
  rows: { name: string; stock_qty: number; safety_stock: number; is_active: boolean; change: number }[],
): StockDrop[] {
  const out: StockDrop[] = [];
  for (const r of rows) {
    if (!r.is_active || r.change >= 0) continue;
    const before = levelOf(r.stock_qty - r.change, r.safety_stock);
    const after = levelOf(r.stock_qty, r.safety_stock);
    if (RANK[after] > RANK[before]) out.push({ name: r.name, stock: r.stock_qty, level: after });
  }
  return out.sort((a, b) => RANK[b.level] - RANK[a.level] || a.stock - b.stock);
}

/** ‘곰돌이 키링 품절 · 토끼 인형 1개 남음 외 2개’ */
export function stockAlertText(drops: StockDrop[]): { title: string; body: string } {
  const say = (d: StockDrop) => (d.level === "out" ? `${d.name} 품절` : `${d.name} ${d.stock}개 남음`);
  const outs = drops.filter((d) => d.level === "out").length;
  const title =
    drops.length === 1
      ? drops[0].level === "out"
        ? `📦 ${drops[0].name} 다 팔렸어요`
        : `📦 ${drops[0].name} ${drops[0].stock}개 남았어요`
      : outs
        ? `📦 품절 ${outs}개${drops.length > outs ? ` · 임박 ${drops.length - outs}개` : ""}`
        : `📦 재고 임박 ${drops.length}개`;
  const body =
    drops.length === 1
      ? "발주 목록에서 다시 주문할 수 있어요"
      : `${drops.slice(0, 4).map(say).join(" · ")}${drops.length > 4 ? ` 외 ${drops.length - 4}개` : ""}`;
  return { title, body };
}
