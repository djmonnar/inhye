import { json, requireAdmin } from "@/lib/server/admin";
import { AlertNotReady, sendClosingNow } from "@/lib/server/alerts";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** 하루 마감 요약 ‘지금 보내 보기’ — 오늘 지금까지로 만든 요약을 카톡 + 내 폰 알림으로 (카톡이 없으면 폰 알림만, 관리자) */
export async function POST(req: Request) {
  const caller = await requireAdmin(req);
  if (caller instanceof Response) return caller;
  try {
    return json(await sendClosingNow(new URL(req.url).origin, caller));
  } catch (e) {
    if (e instanceof AlertNotReady) return json({ error: e.message }, 409);
    return json({ error: e instanceof Error ? e.message : "마감 요약을 보내지 못했어요." }, 500);
  }
}
