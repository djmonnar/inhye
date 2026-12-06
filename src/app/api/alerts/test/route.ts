import { json, requireMember } from "@/lib/server/admin";
import { AlertNotReady, loadAlertState, sendPush } from "@/lib/server/alerts";
import { appUrl, sendMemo } from "@/lib/server/kakao";

export const dynamic = "force-dynamic";

/** 테스트 알림 — 내 기기들로 (카톡으로도 켜져 있으면 카톡도) */
export async function POST(req: Request) {
  const caller = await requireMember(req);
  if (caller instanceof Response) return caller;
  try {
    const push = await sendPush({ title: "💰 13,000원 결제됐어요 (테스트)", body: "소프비 피규어 외 1개 · 카드 · 오늘 152,000원", url: "/alerts" }, caller);
    const s = await loadAlertState();
    let kakao: boolean | undefined;
    let kakaoError: string | undefined;
    if (s?.kakao) {
      try {
        await sendMemo("💰 매출 알림 테스트예요\n결제가 생기면 이렇게 알려 드려요", `${s.app_url ?? appUrl(new URL(req.url).origin)}/alerts`, "매출 보기");
        kakao = true;
      } catch (e) {
        kakao = false;
        kakaoError = e instanceof Error ? e.message : "카카오톡으로 보내지 못했어요.";
        console.warn("[kakao] 테스트 알림을 카톡으로 못 보냈어요:", kakaoError);
      }
    }
    return json({ ...push, kakao, kakaoError });
  } catch (e) {
    if (e instanceof AlertNotReady) return json({ error: e.message }, 409);
    return json({ error: e instanceof Error ? e.message : "테스트 알림을 보내지 못했어요." }, 500);
  }
}
