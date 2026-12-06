import { SOLD_SPANS, soldRange, sumByCode } from "../sold";
import type { PosSold } from "../types";
import { fetchBixolonGoods } from "./bixolon";

/**
 * 상품별 팔린 개수 (오늘·7일·30일) — 빅솔론 ‘상품별 판매 합계’를 기간마다 한 번씩 받아요 (저장 없음).
 *
 * 빅솔론을 아껴 부르는 규칙 (너무 자주 부르면 방화벽에 막혀요):
 * - 평소엔 10분에 한 번만 새로 받아요 (합계 자체가 판매 후 최대 10분 뒤에 반영돼요). ‘새로고침’을 눌러도 1분에 한 번.
 * - 넓은 기간(30일)에 판매가 하나도 없으면 좁은 기간은 안 불러요.
 * - 실패하면 2분 동안은 다시 안 불러요 (막혔을 때 화면을 열 때마다 또 부르지 않게). 그동안은 지난 결과를 보여 줘요.
 * - 여러 사람이 같이 열어도 한 번만 불러요.
 */
const FRESH_MS = 10 * 60_000;
const FORCE_MS = 60_000;
const FAIL_MS = 2 * 60_000;

let cache: PosSold | null = null;
let failed: { at: number; error: unknown } | null = null;
let running: Promise<PosSold> | null = null;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** 빅솔론에서 기간마다 받아 묶어요 (넓은 기간부터) */
export async function loadSold(today: string, gapMs = 300): Promise<PosSold> {
  const spans: PosSold["spans"] = { "1": {}, "7": {}, "30": {} };
  let called = false;
  for (const span of [...SOLD_SPANS].sort((a, b) => b - a)) {
    if (called) await sleep(gapMs);
    called = true;
    const { start, end } = soldRange(today, span);
    const items = await fetchBixolonGoods(start, end);
    spans[String(span) as keyof PosSold["spans"]] = sumByCode(items);
    if (!items.length) break;
  }
  return { day: today, fetchedAt: new Date().toISOString(), spans };
}

/** 지난 결과가 쓸 만하면 그걸, 아니면 새로 받아요. force = 사람이 ‘새로고침’을 누름 */
export async function getSold(today: string, force = false, gapMs = 300): Promise<PosSold> {
  const now = Date.now();
  const mine = cache && cache.day === today ? cache : null;
  if (mine && now - Date.parse(mine.fetchedAt) < (force ? FORCE_MS : FRESH_MS)) return mine;
  if (failed && now - failed.at < FAIL_MS) {
    if (mine) return mine;
    throw failed.error;
  }
  running ??= loadSold(today, gapMs)
    .then(
      (out) => {
        cache = out;
        failed = null;
        return out;
      },
      (e: unknown) => {
        failed = { at: Date.now(), error: e };
        throw e;
      },
    )
    .finally(() => {
      running = null;
    });
  try {
    return await running;
  } catch (e) {
    if (mine) return mine;
    throw e;
  }
}

/** 시험용 — 기억해 둔 결과를 비워요 */
export function resetSoldCache() {
  cache = null;
  failed = null;
  running = null;
}
