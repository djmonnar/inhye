import { json, requireAdmin, requireMember } from "@/lib/server/admin";
import { AlertNotReady, alertStatus, setSalesAlerts } from "@/lib/server/alerts";

export const dynamic = "force-dynamic";

const fail = (e: unknown) =>
  e instanceof AlertNotReady ? json({ error: e.message }, 409) : json({ error: e instanceof Error ? e.message : "매출 알림 상태를 읽지 못했어요." }, 500);

/** 매출 알림 상태 (직원도) */
export async function GET(req: Request) {
  const caller = await requireMember(req);
  if (caller instanceof Response) return caller;
  try {
    return json(await alertStatus(caller, new URL(req.url).origin));
  } catch (e) {
    return fail(e);
  }
}

/** 가게 매출 알림 켜기·끄기, 카톡으로도, 하루 마감 요약 켜기·시각 (관리자) */
export async function POST(req: Request) {
  const caller = await requireAdmin(req);
  if (caller instanceof Response) return caller;
  const body = (await req.json().catch(() => ({}))) as { enabled?: unknown; kakao?: unknown; closing?: unknown; closingHour?: unknown };
  const origin = new URL(req.url).origin;
  try {
    await setSalesAlerts(origin, {
      enabled: typeof body.enabled === "boolean" ? body.enabled : undefined,
      kakao: typeof body.kakao === "boolean" ? body.kakao : undefined,
      closing: typeof body.closing === "boolean" ? body.closing : undefined,
      closingHour: typeof body.closingHour === "number" ? body.closingHour : undefined,
    });
    return json(await alertStatus(caller, origin));
  } catch (e) {
    return fail(e);
  }
}
