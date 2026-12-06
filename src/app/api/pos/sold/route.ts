import { json, requireMember } from "@/lib/server/admin";
import { PosNotReady } from "@/lib/server/bixolon";
import { kstDay } from "@/lib/server/pos";
import { getSold } from "@/lib/server/sold";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

/**
 * 상품별 팔린 개수 (오늘·7일·30일) — 빅솔론 상품별 합계를 바로 받아요 (저장 없음).
 * 10분에 한 번만 새로 받고, `?fresh=1`(사람이 ‘새로고침’을 누름)이어도 1분에 한 번이에요 — `src/lib/server/sold.ts`.
 */
export async function GET(req: Request) {
  const caller = await requireMember(req);
  if (caller instanceof Response) return caller;

  try {
    return json(await getSold(kstDay(new Date()), new URL(req.url).searchParams.get("fresh") === "1"));
  } catch (e) {
    if (e instanceof PosNotReady) return json({ error: e.message }, 501);
    return json({ error: e instanceof Error ? e.message : "빅솔론에서 받아오지 못했어요." }, 502);
  }
}
