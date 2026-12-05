import { json, requireAdmin } from "@/lib/server/admin";
import { PosNotReady } from "@/lib/server/bixolon";
import { downloadGoodsExcel } from "@/lib/server/bixolon-admin";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * 빅솔론 관리자 사이트에서 상품정보 엑셀을 받아 그대로 돌려줘요 (관리자만, 누를 때만).
 * 앱 반영은 화면에서 미리 보고 사장님이 ‘가져오기’를 눌러야 해요 — 여기선 아무것도 저장하지 않아요.
 * 연달아 눌러도 빅솔론에 다시 로그인하지 않게 1분 동안은 받은 파일을 다시 써요.
 */
let last: { at: number; buf: ArrayBuffer } | null = null;
const REUSE_MS = 60_000;

function xlsx(buf: ArrayBuffer) {
  return new Response(buf, {
    headers: {
      "content-type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "cache-control": "no-store",
    },
  });
}

export async function POST(req: Request) {
  const caller = await requireAdmin(req);
  if (caller instanceof Response) return caller;

  if (last && Date.now() - last.at < REUSE_MS) return xlsx(last.buf);
  try {
    const buf = await downloadGoodsExcel();
    last = { at: Date.now(), buf };
    return xlsx(buf);
  } catch (e) {
    if (e instanceof PosNotReady) return json({ error: e.message }, 501);
    const msg = e instanceof Error && e.name !== "TimeoutError" ? e.message : "빅솔론이 너무 오래 답이 없어요. 잠시 뒤 다시 해 주세요.";
    return json({ error: msg }, 502);
  }
}
