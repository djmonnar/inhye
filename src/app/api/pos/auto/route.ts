import { json, requireAdmin } from "@/lib/server/admin";
import { AlertNotReady, setAutoStock } from "@/lib/server/alerts";

export const dynamic = "force-dynamic";

/**
 * 재고 자동 차감 켜기·끄기 (관리자) — 켜면 10분마다 빅솔론 판매를 확인해 팔린 만큼 재고에서 빼요.
 * 재고를 뺄 첫 날은 매출 화면에서 재고를 센 날을 골라 ‘이 날부터 가져오기’로 먼저 정해요.
 */
export async function POST(req: Request) {
  const caller = await requireAdmin(req);
  if (caller instanceof Response) return caller;
  const body = (await req.json().catch(() => ({}))) as { on?: unknown };
  if (typeof body.on !== "boolean") return json({ error: "켤지 끌지 알려 주세요." }, 400);
  try {
    return json(await setAutoStock(new URL(req.url).origin, body.on));
  } catch (e) {
    if (e instanceof AlertNotReady) return json({ error: e.message }, 409);
    return json({ error: e instanceof Error ? e.message : "바꾸지 못했어요." }, 400);
  }
}
