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
