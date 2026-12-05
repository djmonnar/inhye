import { json } from "@/lib/server/admin";
import { cronAuthorized } from "@/lib/server/alerts";
import { dailyGoodsSync } from "@/lib/server/goods-sync";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * 빅솔론 상품 목록 매일 자동 맞추기 — Vercel 예약(vercel.json, 한국 아침 6시대)이 불러요.
 * 매출 알림 10분 확인(/api/cron/sales)도 같은 걸 불러서, 둘 중 먼저 온 쪽이 하루 한 번만 해요.
 * 열쇠(CRON_SECRET 또는 매출 알림 열쇠)가 맞아야만 동작해요.
 */
export async function GET(req: Request) {
  if (!(await cronAuthorized(req))) return json({ error: "unauthorized" }, 401);
  const r = await dailyGoodsSync();
  return json(r, "error" in r ? 502 : 200);
}
