import { hasServiceKey, json, requireMember } from "@/lib/server/admin";
import { autoStockStatus } from "@/lib/server/alerts";
import { bixolonStatus } from "@/lib/server/bixolon";
import { goodsLoginReady } from "@/lib/server/bixolon-admin";

export const dynamic = "force-dynamic";

/** 연동 준비 상태 (값은 절대 돌려주지 않고 있음/없음만). */
export async function GET(req: Request) {
  if (!hasServiceKey()) {
    return json({ serviceKey: false, apiKey: false, apiBase: false, adapterReady: false, goodsLogin: false });
  }
  const caller = await requireMember(req);
  if (caller instanceof Response) return caller;
  const auto = await autoStockStatus().catch(() => undefined);
  return json({ serviceKey: true, ...bixolonStatus(), goodsLogin: goodsLoginReady(), auto });
}
