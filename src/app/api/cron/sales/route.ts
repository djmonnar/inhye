import { json } from "@/lib/server/admin";
import { cronAuthorized, pollSales } from "@/lib/server/alerts";

export const dynamic = "force-dynamic";

/**
 * 매출 알림 확인 — Supabase pg_cron이 10분마다 불러요 (schema.sql ‘popo-sales-alert’).
 * 열쇠(sales_alert_state.token 또는 CRON_SECRET)가 맞아야만 동작해요. 빅솔론은 8분 안엔 다시 안 불러요.
 */
export async function GET(req: Request) {
  if (!(await cronAuthorized(req))) return json({ error: "unauthorized" }, 401);
  try {
    return json(await pollSales());
  } catch (e) {
    return json({ error: e instanceof Error ? e.message : "확인하지 못했어요." }, 500);
  }
}
