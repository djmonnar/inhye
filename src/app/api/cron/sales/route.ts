import { after } from "next/server";
import { json } from "@/lib/server/admin";
import { cronAuthorized, pollSales } from "@/lib/server/alerts";
import { dailyGoodsSync } from "@/lib/server/goods-sync";

export const dynamic = "force-dynamic";
/** 하루 한 번 뒤에서 빅솔론 상품 맞추기 + 사진(하루 100장)까지 할 수 있게 — 평소 매출 확인은 몇 초면 끝나요 */
export const maxDuration = 300;
const PHOTO_BUDGET_MS = 200_000;

/**
 * 매출 알림 확인 — Supabase pg_cron이 10분마다 불러요 (schema.sql ‘popo-sales-alert’).
 * 열쇠(sales_alert_state.token 또는 CRON_SECRET)가 맞아야만 동작해요. 빅솔론은 8분 안엔 다시 안 불러요.
 */
export async function GET(req: Request) {
  if (!(await cronAuthorized(req))) return json({ error: "unauthorized" }, 401);
  // 빅솔론 상품 목록 매일 자동 맞추기(+사진)도 여기서 챙겨요 (하루 한 번만 — 답은 기다리지 않고 뒤에서)
  after(() => dailyGoodsSync({ photoBudgetMs: PHOTO_BUDGET_MS }).catch(() => undefined));
  try {
    return json(await pollSales());
  } catch (e) {
    return json({ error: e instanceof Error ? e.message : "확인하지 못했어요." }, 500);
  }
}
