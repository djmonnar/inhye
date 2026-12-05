import { json, requireAdmin } from "@/lib/server/admin";
import { PosNotReady } from "@/lib/server/bixolon";
import { syncGoodsNow } from "@/lib/server/goods-sync";

export const dynamic = "force-dynamic";
export const maxDuration = 60;
/** 누르고 기다리는 화면이라 사진은 잠깐만 (남은 건 매일 아침에) */
const PHOTO_BUDGET_MS = 25_000;

/**
 * 엑셀 화면 ‘지금 맞추기’ (관리자만) — 매일 아침 자동으로 하는 빅솔론 상품 맞추기를 바로 한 번 (+ 사진 조금).
 * 빅솔론에서 상품을 새로 등록했을 때처럼, 다음 날 아침까지 기다리기 싫을 때 써요.
 */
let running = false;

export async function POST(req: Request) {
  const caller = await requireAdmin(req);
  if (caller instanceof Response) return caller;
  if (running) return json({ error: "이미 맞추는 중이에요. 잠시 뒤 결과를 확인해 주세요." }, 409);
  running = true;
  try {
    return json(await syncGoodsNow({ photoBudgetMs: PHOTO_BUDGET_MS }));
  } catch (e) {
    if (e instanceof PosNotReady) return json({ error: e.message }, 501);
    const msg = e instanceof Error && e.name !== "TimeoutError" ? e.message : "빅솔론이 너무 오래 답이 없어요. 잠시 뒤 다시 해 주세요.";
    return json({ error: msg }, 502);
  } finally {
    running = false;
  }
}
