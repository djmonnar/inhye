/**
 * 빅솔론 관리자 사이트(ASP) 로그인으로 ‘상품정보 엑셀’ 받기 — 2026-12-05 사장님 결정.
 *
 * 빅솔론은 상품 목록 외부 API가 없다고 해서, 사장님이 관리자 사이트에서 상품 관리 → ‘엑셀 다운로드’를 누르는 것과
 * 같은 요청을 서버가 대신 해요. **누를 때만**(자동 반복 없음): 로그인 → 엑셀 1번 → 로그아웃.
 * 매출은 지금처럼 공식 외부 API(bixolon.ts)로만 받아요.
 *
 *   POST {BASE}/open/v2/auth/login   {username, password, isAutoLoginEnabled:false, device:"WEB"}
 *        → { accessToken, agencyId, hqId, brandId, shopId, ... }
 *   POST {BASE}/v2/master/goods/excel/download   {goodsIds:null}
 *        헤더 Authorization: Bearer {accessToken} + agency-id·hq-id·brand-id·shop-id (관리자 사이트와 같게)
 *        → 상품정보 엑셀(.xlsx) — 대량작업 양식과 같은 16칸, 상품 코드 포함
 *   POST {BASE}/open/v2/auth/logout
 *
 * 아이디·비밀번호는 Vercel 환경변수에만 (브라우저·로그로 절대 안 나가요):
 *   BIXOLON_LOGIN_ID        관리자 사이트 로그인 아이디
 *   BIXOLON_LOGIN_PASSWORD  비밀번호 (Sensitive로)
 */

import { PosNotReady } from "./bixolon";

const BASE = "https://api.bixolon-pos.com/api";
const TIMEOUT_MS = 25_000;

const env = (name: string) => (process.env[name] ?? "").trim();

export const goodsLoginReady = () => Boolean(env("BIXOLON_LOGIN_ID") && process.env.BIXOLON_LOGIN_PASSWORD);

interface LoginResult {
  accessToken?: string;
  agencyId?: number | string | null;
  hqId?: number | string | null;
  brandId?: number | string | null;
  shopId?: number | string | null;
  passwordChangeRequired?: boolean;
}

/** 빅솔론 오류 응답에서 사람이 읽을 말 한 줄 (없으면 빈 글자) */
async function bixolonMessage(res: Response): Promise<string> {
  const body = (await res.json().catch(() => null)) as { message?: unknown; code?: unknown } | null;
  const msg = typeof body?.message === "string" ? body.message : typeof body?.code === "string" ? body.code : "";
  return msg.replace(/\s+/g, " ").trim().slice(0, 120);
}

function blocked(status: number): Error {
  return new Error(`빅솔론이 잠시 요청을 막았어요 (HTTP ${status}). 몇 분 뒤에 다시 눌러 주세요.`);
}

/** Set-Cookie → 다음 요청의 Cookie (로그아웃에 써요) */
function cookieOf(res: Response): string {
  const list = typeof res.headers.getSetCookie === "function" ? res.headers.getSetCookie() : [];
  return list.map((c) => c.split(";")[0]).filter(Boolean).join("; ");
}

async function login(): Promise<{ token: string; scope: Record<string, string>; cookie: string; pwChange: boolean }> {
  const username = env("BIXOLON_LOGIN_ID");
  const password = process.env.BIXOLON_LOGIN_PASSWORD ?? "";
  if (!username || !password) {
    throw new PosNotReady(
      "Vercel 환경변수에 BIXOLON_LOGIN_ID(빅솔론 관리자 사이트 아이디)와 BIXOLON_LOGIN_PASSWORD(비밀번호)를 넣고 Redeploy 해 주세요.",
    );
  }
  const res = await fetch(`${BASE}/open/v2/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json" },
    body: JSON.stringify({ username, password, isAutoLoginEnabled: false, device: "WEB" }),
    cache: "no-store",
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (res.status === 403 || res.status === 429) throw blocked(res.status);
  if (!res.ok) {
    const why = await bixolonMessage(res);
    if (res.status >= 500) throw new Error(`빅솔론 로그인 서버 오류예요 (HTTP ${res.status}). 잠시 뒤 다시 해 주세요.`);
    throw new Error(
      `빅솔론 로그인이 안 됐어요 (HTTP ${res.status}${why ? ` · ${why}` : ""}). ` +
        "관리자 사이트에서 같은 아이디·비밀번호로 로그인되는지 확인하고, 바꿨다면 Vercel 값도 바꿔 주세요.",
    );
  }
  const raw = (await res.json().catch(() => null)) as (LoginResult & { data?: LoginResult }) | null;
  const r: LoginResult | null = raw?.accessToken ? raw : (raw?.data ?? null);
  if (!r?.accessToken) throw new Error("빅솔론 로그인 응답 모양이 예상과 달라요. 개발 쪽에서 확인이 필요해요.");
  const scope: Record<string, string> = {};
  const ids: [string, unknown][] = [
    ["agency-id", r.agencyId],
    ["hq-id", r.hqId],
    ["brand-id", r.brandId],
    ["shop-id", r.shopId],
  ];
  for (const [h, v] of ids) if (v != null && v !== "") scope[h] = String(v);
  return { token: r.accessToken, scope, cookie: cookieOf(res), pwChange: r.passwordChangeRequired === true };
}

async function logout(token: string, cookie: string) {
  await fetch(`${BASE}/open/v2/auth/logout`, {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, ...(cookie ? { cookie } : {}) },
    cache: "no-store",
    signal: AbortSignal.timeout(10_000),
  }).catch(() => undefined);
}

/** 빅솔론 상품정보 엑셀(.xlsx) 그대로 — 로그인부터 로그아웃까지 한 번에 */
export async function downloadGoodsExcel(): Promise<ArrayBuffer> {
  const { token, scope, cookie, pwChange } = await login();
  try {
    const res = await fetch(`${BASE}/v2/master/goods/excel/download`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${token}`,
        ...scope,
        ...(cookie ? { cookie } : {}),
      },
      body: JSON.stringify({ goodsIds: null }),
      cache: "no-store",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (res.status === 429) throw blocked(res.status);
    if (!res.ok) {
      const why = await bixolonMessage(res);
      const hint = pwChange ? " 빅솔론이 비밀번호를 바꾸라고 하고 있어요 — 관리자 사이트에서 먼저 바꿔 주세요." : "";
      throw new Error(`빅솔론에서 상품 엑셀을 받지 못했어요 (HTTP ${res.status}${why ? ` · ${why}` : ""}).${hint}`);
    }
    const buf = await res.arrayBuffer();
    const head = new Uint8Array(buf.slice(0, 2));
    if (head[0] !== 0x50 || head[1] !== 0x4b) {
      throw new Error("빅솔론이 엑셀 대신 다른 것을 보냈어요. 관리자 사이트 화면이 바뀌었을 수 있어요 — 개발 쪽에서 확인이 필요해요.");
    }
    return buf;
  } finally {
    await logout(token, cookie);
  }
}
