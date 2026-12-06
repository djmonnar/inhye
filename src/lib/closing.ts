import { actDay, shiftDay } from "./day";
import { won } from "./format";
import { isCancel, isSale, salesTotal } from "./salesAlert";
import type { PosReceipt } from "./types";

/**
 * 하루 마감 요약 (2026-12-06, 스키마 v22) — 고른 시각에 그날 매출 · 많이 팔린 것 · 재고 · 다음 날 나갈 주문을 카톡 한 통 + 폰 알림으로.
 * 서버(10분마다 도는 매출 확인에 얹어요)와 시험에서 같이 써요. DB·네트워크 없이 시험할 수 있게 여기엔 계산만.
 */

export const CLOSING_DEFAULT_HOUR = 22;
/** 화면에서 고르는 시각 (한국 시각). 0 = 자정 — 방금 끝난 하루 전체 */
export const CLOSING_HOURS = [17, 18, 19, 20, 21, 22, 23, 0] as const;
/** 이 시각보다 이른 시각을 고르면 ‘어제’ 마감으로 봐요 (자정을 넘겨 보내는 가게) */
const NIGHT_UNTIL = 6;
/** 카카오톡 글 메시지는 200자까지 */
const LIMIT = 200;

export const validClosingHour = (h: unknown): h is number => typeof h === "number" && Number.isInteger(h) && h >= 0 && h <= 23;

/** "밤 10시" · "오후 5시" · "자정 (하루 전체)" */
export function closingHourLabel(h: number): string {
  if (h === 0) return "자정 (하루 전체)";
  if (h < NIGHT_UNTIL) return `새벽 ${h}시 (어제 전체)`;
  if (h < 12) return `오전 ${h}시`;
  if (h === 12) return "낮 12시";
  return h >= 21 ? `밤 ${h - 12}시` : `오후 ${h - 12}시`;
}

const KST_PARTS = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Seoul",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  hourCycle: "h23",
});

/**
 * 지금 마감 요약을 보낼 때인지, 보낸다면 어느 날 것인지.
 * - 저녁·밤 시각(6시 이후)을 골랐으면: 그 시각부터 자정까지, ‘오늘’ 것.
 * - 자정~새벽(0~5시)을 골랐으면: 그 시각부터 낮 12시 전까지, 방금 끝난 ‘어제’ 것.
 * 같은 날 것을 두 번 보내지 않는 건 부르는 쪽이 day로 확인해요.
 */
export function closingTarget(now: Date, hour: number): { day: string; due: boolean } {
  const p: Record<string, string> = {};
  for (const part of KST_PARTS.formatToParts(now)) p[part.type] = part.value;
  const today = `${p.year}-${p.month}-${p.day}`;
  const h = Number(p.hour) % 24;
  if (hour >= NIGHT_UNTIL) return { day: today, due: h >= hour };
  return { day: shiftDay(today, -1), due: h >= hour && h < 12 };
}

export interface SoldItem {
  name: string;
  qty: number;
  amount: number;
}

/** 많이 팔린 순 (개수 → 금액). 취소·반품된 영수증은 빼요 */
export function topSellers(receipts: PosReceipt[], n = 3): SoldItem[] {
  const m = new Map<string, SoldItem>();
  for (const r of receipts) {
    if (!isSale(r)) continue;
    for (const g of r.goods) {
      const name = g.name.trim();
      if (!name) continue;
      const it = m.get(name) ?? { name, qty: 0, amount: 0 };
      it.qty += g.qty;
      it.amount += g.amount;
      m.set(name, it);
    }
  }
  return [...m.values()]
    .filter((x) => x.qty > 0)
    .sort((a, b) => b.qty - a.qty || b.amount - a.amount || a.name.localeCompare(b.name, "ko"))
    .slice(0, n);
}

export interface ClosingInput {
  /** 마감하는 날 (한국 날짜 YYYY-MM-DD) */
  day: string;
  /** 그날 영수증 */
  receipts: PosReceipt[];
  /** 지난주 같은 요일 결제 합계 (모르면 null — 비교 줄을 빼요) */
  lastWeekTotal?: number | null;
  /** 품절·임박 상품 이름 (재고 자동 차감이 켜져 있을 때만 — 아니면 null) */
  stock?: { out: string[]; low: string[] } | null;
  /** 아직 안 끝난 주문 */
  orders?: { method: string; due_date: string; ship_date?: string | null }[];
  /** 다음 날을 부르는 말 — 밤에 보내면 ‘내일’, 자정을 넘겨 보내면 ‘오늘’ */
  nextLabel?: string;
}

export interface ClosingMessage {
  /** 카카오톡에 보낼 글 (200자 안) */
  text: string;
  /** 폰 알림용 제목·내용 */
  title: string;
  body: string;
  count: number;
  total: number;
}

const WEEK = ["일", "월", "화", "수", "목", "금", "토"];
const weekdayOf = (day: string) => WEEK[new Date(`${day}T00:00:00Z`).getUTCDay()];
const cut = (s: string, max: number) => (s.length > max ? `${s.slice(0, max - 1)}…` : s);

/** 마감 요약 글. 200자를 넘으면 덜 중요한 것부터 줄여요 (상품 이름 → 재고 이름 → 많이 팔린 것 개수) */
export function buildClosing(input: ClosingInput): ClosingMessage {
  const { day, receipts } = input;
  const wd = weekdayOf(day);
  const md = `${Number(day.slice(5, 7))}/${Number(day.slice(8, 10))}(${wd})`;
  const count = receipts.filter(isSale).length;
  const total = salesTotal(receipts);

  let compare = "";
  const last = input.lastWeekTotal;
  if (count > 0 && typeof last === "number" && last > 0) {
    const pct = Math.round(((total - last) / last) * 100);
    // 지난주에 거의 안 팔린 날과 견주면 숫자가 터무니없어져서(+3000%) 그럴 땐 빼요
    if (pct <= 999) compare = ` (지난주 ${wd}요일 ${pct > 0 ? "+" : pct < 0 ? "−" : "±"}${Math.abs(pct)}%)`;
  }
  const sales = count > 0 ? `💰 결제 ${count}건 · ${won(total)}${compare}` : "💰 결제가 없었어요";

  const cancels = receipts.filter(isCancel);
  const cancelLine = cancels.length
    ? `↩️ 취소·반품 ${cancels.length}건 · ${won(cancels.reduce((n, r) => n + (r.paymentAmount || r.salesAmount), 0))}`
    : null;

  const tops = topSellers(receipts, 3);
  const topLine = (n: number, nameMax: number) =>
    tops.length ? `🏆 ${tops.slice(0, n).map((t) => `${cut(t.name, nameMax)} ${t.qty}개`).join(" · ")}` : null;

  const out = input.stock?.out ?? [];
  const low = input.stock?.low ?? [];
  const stockLine = (names: boolean) => {
    if (!out.length && !low.length) return null;
    const first = out[0] ?? low[0];
    const parts = [out.length ? `품절 ${out.length}개` : null, low.length ? `임박 ${low.length}개` : null].filter(Boolean).join(" · ");
    return `📦 ${parts}${names ? ` (${cut(first, 10)}${out.length + low.length > 1 ? " 등" : ""})` : ""}`;
  };

  const next = shiftDay(day, 1);
  const due = (input.orders ?? []).filter((o) => actDay(o) === next);
  const pick = due.filter((o) => o.method === "pickup").length;
  const ship = due.length - pick;
  const orderLine = due.length
    ? `🗓 ${input.nextLabel ?? "내일"} ${[pick ? `픽업 ${pick}건` : null, ship ? `택배 ${ship}건` : null].filter(Boolean).join(" · ")}`
    : null;

  const head = `🌙 포포하우스 마감 ${md}`;
  // 자세한 것부터 — 200자에 들어가는 첫 모양을 써요
  const shapes: [topN: number, nameMax: number, stockNames: boolean][] = [
    [3, 14, true],
    [3, 10, false],
    [2, 10, false],
    [1, 10, false],
    [1, 6, false],
  ];
  let lines: (string | null)[] = [];
  for (const [n, max, names] of shapes) {
    lines = [head, sales, cancelLine, topLine(n, max), stockLine(names), orderLine];
    if (lines.filter(Boolean).join("\n").length <= LIMIT) break;
  }
  const kept = lines.filter((l): l is string => Boolean(l));
  return {
    text: kept.join("\n").slice(0, LIMIT),
    title: count > 0 ? `🌙 ${md} 마감 · ${count}건 ${won(total)}` : `🌙 ${md} 마감 · 결제 없음`,
    body: [compare ? compare.trim().slice(1, -1) : null, ...kept.slice(2)].filter(Boolean).join(" · ") || "오늘도 수고했어요",
    count,
    total,
  };
}

/**
 * 품절·임박 상품 이름을 고르기 — 오늘 팔린 상품을 앞에 (오늘 생긴 일이 먼저 보이게).
 * rows = 판매 중인 상품의 재고.
 */
export function closingStock(
  rows: { name: string; stock_qty: number; safety_stock: number }[],
  receipts: PosReceipt[],
): { out: string[]; low: string[] } {
  const sold = new Set(topSellers(receipts, 1000).map((t) => t.name));
  const front = (a: string, b: string) => Number(sold.has(b)) - Number(sold.has(a)) || a.localeCompare(b, "ko");
  const out = rows.filter((r) => r.stock_qty <= 0).map((r) => r.name).sort(front);
  const low = rows.filter((r) => r.stock_qty > 0 && r.safety_stock > 0 && r.stock_qty <= r.safety_stock).map((r) => r.name).sort(front);
  return { out, low };
}
