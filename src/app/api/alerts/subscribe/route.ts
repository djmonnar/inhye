import { json, requireMember } from "@/lib/server/admin";
import { AlertNotReady, ensureAlertState, removeSubscription, saveSubscription } from "@/lib/server/alerts";

export const dynamic = "force-dynamic";

/** 이 기기를 알림 받는 기기로 (웹 푸시 구독 저장) */
export async function POST(req: Request) {
  const caller = await requireMember(req);
  if (caller instanceof Response) return caller;
  const body = (await req.json().catch(() => ({}))) as { subscription?: { endpoint?: string; keys?: { p256dh?: string; auth?: string } }; device?: string };
  try {
    await ensureAlertState(new URL(req.url).origin);
    await saveSubscription(caller, body.subscription ?? {}, String(body.device ?? ""));
    return json({ ok: true });
  } catch (e) {
    if (e instanceof AlertNotReady) return json({ error: e.message }, 409);
    return json({ error: e instanceof Error ? e.message : "알림 기기를 저장하지 못했어요." }, 400);
  }
}

/** 이 기기 알림 끄기 */
export async function DELETE(req: Request) {
  const caller = await requireMember(req);
  if (caller instanceof Response) return caller;
  const body = (await req.json().catch(() => ({}))) as { endpoint?: string };
  if (body.endpoint) await removeSubscription(caller, body.endpoint).catch(() => {});
  return json({ ok: true });
}
