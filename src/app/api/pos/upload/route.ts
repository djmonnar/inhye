import { json, requireAdmin } from "@/lib/server/admin";
import { PosNotReady } from "@/lib/server/bixolon";
import { goodsLoginReady } from "@/lib/server/bixolon-admin";
import { UploadRefused, applyUpload, checkUpload, uploadPhotos } from "@/lib/server/kiosk-upload";
import { KioskShapeError } from "@/lib/kioskUpload";
import type { UnitPriceMode } from "@/lib/excel";

export const dynamic = "force-dynamic";
/** 빅솔론 저장이 오래 걸릴 수 있어요 (받기 → 읽기 → 저장 → 다시 받기) */
export const maxDuration = 300;
/** 누르고 기다리는 화면이라 사진은 이만큼만 (남은 건 다시 누르면 이어서) */
const PHOTO_BUDGET_MS = 45_000;

/**
 * ‘빅솔론에 바로 올리기’ (관리자만, 누를 때만) — 2026-12-06 사장님 결정.
 * 엑셀 화면 카드 + 상품 탭 창(2026-12-08 — 창을 열면 check 한 번, 올리기는 누를 때만)이 같이 불러요.
 *   { mode: "check", unitPrice }          미리 확인 (빅솔론에 저장 안 함)
 *   { mode: "apply", unitPrice, picks }   고른 상품 올리기 — picks = [{ id, sig }] (미리 확인한 값 그대로일 때만)
 *   { mode: "photos" }                    앱 사진을 빅솔론에 올리기 (빅솔론에 사진이 없는 상품만)
 *   { mode: "one", id }                   상품 하나를 바로 올리기 — 상품을 저장하면서(같은 날 결정: “상품 등록에서 바로 되게”)
 */
let running = false;

export async function POST(req: Request) {
  const caller = await requireAdmin(req);
  if (caller instanceof Response) return caller;
  if (!goodsLoginReady()) return json({ error: "Vercel 환경변수에 BIXOLON_LOGIN_ID와 BIXOLON_LOGIN_PASSWORD를 넣고 Redeploy 해 주세요." }, 501);
  const body = (await req.json().catch(() => ({}))) as { mode?: unknown; unitPrice?: unknown; picks?: unknown; id?: unknown };
  const unitPrice: UnitPriceMode = body.unitPrice === "price" || body.unitPrice === "blank" ? body.unitPrice : "cost";
  if (running) return json({ error: "이미 빅솔론과 주고받는 중이에요. 잠시 뒤 다시 해 주세요." }, 409);
  running = true;
  try {
    if (body.mode === "check") return json(await checkUpload(unitPrice));
    if (body.mode === "photos") return json(await uploadPhotos(PHOTO_BUDGET_MS));
    if (body.mode === "one") {
      if (typeof body.id !== "string" || !body.id) return json({ error: "어떤 상품인지 몰라요." }, 400);
      return json(await applyUpload(unitPrice, [{ id: body.id }], { direct: true }));
    }
    if (body.mode === "apply") {
      const picks = (Array.isArray(body.picks) ? body.picks : [])
        .map((p) => p as { id?: unknown; sig?: unknown })
        .filter((p): p is { id: string; sig: string } => typeof p?.id === "string" && typeof p?.sig === "string")
        .slice(0, 500);
      return json(await applyUpload(unitPrice, picks));
    }
    return json({ error: "무엇을 할지 몰라요." }, 400);
  } catch (e) {
    if (e instanceof PosNotReady) return json({ error: e.message }, 501);
    if (e instanceof UploadRefused) return json({ error: e.message }, 409);
    if (e instanceof KioskShapeError) return json({ error: e.message }, 502);
    const msg = e instanceof Error && e.name !== "TimeoutError" ? e.message : "빅솔론이 너무 오래 답이 없어요. 잠시 뒤 다시 해 주세요.";
    return json({ error: msg }, 502);
  } finally {
    running = false;
  }
}
