/**
 * 빅솔론 관리자 사이트(ASP) 로그인으로 ‘상품정보 엑셀’ + 상품 사진 받기 — 2026-12-05 사장님 결정.
 *
 * 빅솔론은 상품 목록 외부 API가 없다고 해서, 사장님이 관리자 사이트에서 상품 관리 화면을 여는 것과
 * 같은 요청을 서버가 대신 해요. **하루 한 번(매일 아침) + ‘지금 맞추기’ 누를 때만** — 로그인 한 번에:
 *
 *   POST {BASE}/open/v2/auth/login   {username, password, isAutoLoginEnabled:false, device:"WEB"}
 *        → { accessToken, agencyId, hqId, brandId, shopId, ... }
 *   POST {BASE}/v2/master/goods/excel/download   {goodsIds:null}
 *        헤더 Authorization: Bearer {accessToken} + agency-id·hq-id·brand-id·shop-id (관리자 사이트와 같게)
 *        → 상품정보 엑셀(.xlsx) — 대량작업 양식과 같은 16칸, 상품 코드 포함 (사진은 없어요)
 *   GET  {BASE}/v2/master/goods                  → 상품 목록 [{ id, code, barcode, imageFileId, ... }] (상품 관리 화면 첫 목록과 같아요)
 *   GET  {BASE}/v2/master/goods/{id}/image       → 그 상품 사진 한 장 (상품 화면에서 상품을 누를 때와 같아요)
 *   POST {BASE}/open/v2/auth/logout
 *
 * 사진은 한꺼번에 받는 기능이 없어서 한 장씩 — 사장님 결정(2026-12-05)으로 **하루 100장까지**, 사이에 잠깐씩 쉬며.
 * 빅솔론이 막으면(403·429) 그날은 바로 멈춰요. 매출은 지금처럼 공식 외부 API(bixolon.ts)로만 받아요.
 *
 * 아이디·비밀번호는 Vercel 환경변수에만 (브라우저·로그로 절대 안 나가요):
 *   BIXOLON_LOGIN_ID        관리자 사이트 로그인 아이디
 *   BIXOLON_LOGIN_PASSWORD  비밀번호 (Sensitive로)
 */

import type { KioskPrinter } from "../kioskPrinter";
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

/** 로그인 한 번 동안 쓰는 열쇠 (밖으로 내보내지 않아요) */
export interface AdminSession {
  readonly headers: Record<string, string>;
  readonly pwChange: boolean;
}

/** 로그인 → fn → 로그아웃 (실패해도 로그아웃은 꼭) */
export async function withAdminSession<T>(fn: (s: AdminSession) => Promise<T>): Promise<T> {
  const { token, scope, cookie, pwChange } = await login();
  const headers = { authorization: `Bearer ${token}`, ...scope, ...(cookie ? { cookie } : {}) };
  try {
    return await fn({ headers, pwChange });
  } finally {
    await logout(token, cookie);
  }
}

/** 빅솔론 상품정보 엑셀(.xlsx) 그대로 */
export async function goodsExcel(s: AdminSession): Promise<ArrayBuffer> {
  const res = await fetch(`${BASE}/v2/master/goods/excel/download`, {
    method: "POST",
    headers: { "content-type": "application/json", ...s.headers },
    body: JSON.stringify({ goodsIds: null }),
    cache: "no-store",
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (res.status === 429) throw blocked(res.status);
  if (!res.ok) {
    const why = await bixolonMessage(res);
    const hint = s.pwChange ? " 빅솔론이 비밀번호를 바꾸라고 하고 있어요 — 관리자 사이트에서 먼저 바꿔 주세요." : "";
    throw new Error(`빅솔론에서 상품 엑셀을 받지 못했어요 (HTTP ${res.status}${why ? ` · ${why}` : ""}).${hint}`);
  }
  const buf = await res.arrayBuffer();
  const head = new Uint8Array(buf.slice(0, 2));
  if (head[0] !== 0x50 || head[1] !== 0x4b) {
    throw new Error("빅솔론이 엑셀 대신 다른 것을 보냈어요. 관리자 사이트 화면이 바뀌었을 수 있어요 — 개발 쪽에서 확인이 필요해요.");
  }
  return buf;
}

/** 빅솔론 상품 목록의 한 줄 — 사진 받기에 쓰는 칸만 */
export interface BixolonGoods {
  id: number;
  code: string;
  barcode: string | null;
  name: string;
  /** 사진 파일 번호 — 없으면 사진 없음, 바뀌면 사진이 바뀐 거예요 */
  imageFileId: string | null;
}

const str = (v: unknown) => (typeof v === "string" ? v.trim() : typeof v === "number" ? String(v) : "");

/** 상품 목록 (요청 한 번) */
export async function goodsList(s: AdminSession): Promise<BixolonGoods[]> {
  const res = await fetch(`${BASE}/v2/master/goods`, {
    headers: { accept: "application/json", ...s.headers },
    cache: "no-store",
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (res.status === 403 || res.status === 429) throw blocked(res.status);
  if (!res.ok) {
    const why = await bixolonMessage(res);
    throw new Error(`빅솔론 상품 목록을 받지 못했어요 (HTTP ${res.status}${why ? ` · ${why}` : ""}).`);
  }
  const body = (await res.json().catch(() => null)) as unknown;
  const rows = Array.isArray(body)
    ? body
    : Array.isArray((body as { data?: unknown })?.data)
      ? (body as { data: unknown[] }).data
      : Array.isArray((body as { content?: unknown })?.content)
        ? (body as { content: unknown[] }).content
        : null;
  if (!rows) throw new Error("빅솔론 상품 목록 모양이 예상과 달라요. 관리자 사이트가 바뀌었을 수 있어요 — 개발 쪽에서 확인이 필요해요.");
  const out: BixolonGoods[] = [];
  for (const r of rows as Record<string, unknown>[]) {
    const id = Number(r?.id);
    if (!Number.isFinite(id) || id <= 0) continue;
    const file = str(r.imageFileId);
    out.push({ id, code: str(r.code), barcode: str(r.barcode) || null, name: str(r.name), imageFileId: file || null });
  }
  return out;
}

export type GoodsImage =
  | { ok: true; bytes: Uint8Array; type: string }
  /** permanent = 다시 받아도 같아요(사진 없음·모양 이상) → 같은 사진 번호는 다시 안 받아요 */
  | { ok: false; permanent: boolean; why: string };

/** 사진 한 장 너무 크면 안 받아요 */
const MAX_IMAGE_BYTES = 10 * 1024 * 1024;

/** 상품 사진 한 장 (요청 한 번). 빅솔론이 막으면(403·429) 던져요 — 그날 사진 받기는 거기서 멈춰요 */
export async function goodsImage(s: AdminSession, goodsId: number): Promise<GoodsImage> {
  const res = await fetch(`${BASE}/v2/master/goods/${goodsId}/image`, {
    headers: { accept: "image/*", ...s.headers },
    cache: "no-store",
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (res.status === 403 || res.status === 429) throw blocked(res.status);
  if (res.status === 404 || res.status === 204) return { ok: false, permanent: true, why: "빅솔론에 사진이 없어요" };
  if (!res.ok) return { ok: false, permanent: res.status < 500, why: `HTTP ${res.status}` };
  const type = (res.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
  if (type.includes("json") || type.startsWith("text/")) return { ok: false, permanent: true, why: "사진 대신 다른 것이 왔어요" };
  const bytes = new Uint8Array(await res.arrayBuffer());
  if (!bytes.length) return { ok: false, permanent: true, why: "빅솔론에 사진이 없어요" };
  if (bytes.length > MAX_IMAGE_BYTES) return { ok: false, permanent: true, why: "사진이 너무 커요 (10MB 넘음)" };
  return { ok: true, bytes, type };
}

// ---------------------------------------------------------------------------
// 2026-12-06 사장님 결정으로 넓힌 것 — ① 프린터 상태 읽기 ② 앱에서 고친 상품을 빅솔론에 올리기(엑셀 2단계) ③ 사진 올리기
// 주소·모양은 관리자 사이트 화면 코드에서 읽은 것 (실제 응답은 처음 써 볼 때 확인 — bixolon.md)
//   GET  {BASE}/v2/extra/mdm/printer/status              → [{ printerName, printerModelName, deviceName, status, statusStartedAt, ... }]
//   GET  {BASE}/v2/user/codes/goods-category?categoryDepthType=MINOR → { codes: [{ categoryId, categoryName }] }
//   POST {BASE}/v2/master/goods/excel        (multipart file)   → 읽기만: [{ code, name, categoryName, sellingPrice, ..., errorReasons[] }]
//   POST {BASE}/v2/master/goods/excel/data   (JSON 줄 배열)     → 적용: 저장하지 못한 줄만 돌려줘요
//   POST {BASE}/v2/master/goods/{id}/image   (multipart imageFile)
// 올리기·사진은 **관리자가 버튼을 눌렀을 때만** — 자동으로는 절대 부르지 않아요.
// ---------------------------------------------------------------------------

/** 읽기 요청이 거절됐을 때 — 권한이 없는 것일 수도, 잠깐 막힌 것일 수도 있어요 */
async function refused(res: Response, what: string): Promise<Error> {
  const why = await bixolonMessage(res);
  const hint = res.status === 403 ? " 이 계정에 권한이 없거나 빅솔론이 잠시 막은 것일 수 있어요." : "";
  return new Error(`빅솔론에서 ${what} (HTTP ${res.status}${why ? ` · ${why}` : ""}).${hint}`);
}

/** 배열이 바로 오거나 { data | codes | content: [...] } 안에 와요 */
function listOf(body: unknown): Record<string, unknown>[] | null {
  if (Array.isArray(body)) return body as Record<string, unknown>[];
  const o = body as { data?: unknown; codes?: unknown; content?: unknown } | null;
  for (const v of [o?.data, o?.codes, o?.content]) if (Array.isArray(v)) return v as Record<string, unknown>[];
  return null;
}

/** 빅솔론 원격 관리에 등록된 프린터 상태 (요청 한 번). 등록된 프린터가 없으면 빈 목록 */
export async function printerStatus(s: AdminSession): Promise<KioskPrinter[]> {
  const res = await fetch(`${BASE}/v2/extra/mdm/printer/status`, {
    headers: { accept: "application/json", ...s.headers },
    cache: "no-store",
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (res.status === 429) throw blocked(res.status);
  if (!res.ok) throw await refused(res, "프린터 상태를 받지 못했어요");
  const rows = listOf(await res.json().catch(() => null));
  if (!rows) throw new Error("빅솔론 프린터 상태 모양이 예상과 달라요. 관리자 사이트가 바뀌었을 수 있어요 — 개발 쪽에서 확인이 필요해요.");
  return rows.map((r) => ({
    name: str(r.printerName) || str(r.name) || "프린터",
    model: str(r.printerModelName) || str(r.modelName),
    device: str(r.deviceName),
    status: (str(r.status) || "UNKNOWN").toUpperCase(),
    since: str(r.statusStartedAt) || null,
  }));
}

export interface GoodsCategoryCode {
  categoryId: number;
  categoryName: string;
}

/** 상품 분류(가장 아래 단계) — 엑셀의 분류 이름을 빅솔론 분류 번호로 바꿀 때 써요 */
export async function goodsCategories(s: AdminSession): Promise<GoodsCategoryCode[]> {
  const res = await fetch(`${BASE}/v2/user/codes/goods-category?categoryDepthType=MINOR`, {
    headers: { accept: "application/json", ...s.headers },
    cache: "no-store",
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (res.status === 429) throw blocked(res.status);
  if (!res.ok) throw await refused(res, "상품 분류를 받지 못했어요");
  const rows = listOf(await res.json().catch(() => null));
  if (!rows) throw new Error("빅솔론 상품 분류 모양이 예상과 달라요. 관리자 사이트가 바뀌었을 수 있어요 — 개발 쪽에서 확인이 필요해요.");
  const out: GoodsCategoryCode[] = [];
  for (const r of rows) {
    const id = Number(r.categoryId);
    const name = str(r.categoryName);
    if (Number.isFinite(id) && name) out.push({ categoryId: id, categoryName: name });
  }
  return out;
}

/**
 * 대량등록 엑셀을 빅솔론이 **읽기만** 해요 (관리자 사이트 ‘상품 일괄 등록’에서 파일을 고른 직후와 같아요 — 아직 저장 안 됨).
 * 빅솔론이 읽은 줄을 그대로 돌려줘요.
 */
export async function goodsExcelParse(s: AdminSession, file: Blob, filename: string): Promise<Record<string, unknown>[]> {
  const form = new FormData();
  form.append("file", file, filename);
  const res = await fetch(`${BASE}/v2/master/goods/excel`, {
    method: "POST",
    headers: { accept: "application/json", ...s.headers },
    body: form,
    cache: "no-store",
    signal: AbortSignal.timeout(60_000),
  });
  if (res.status === 429) throw blocked(res.status);
  if (!res.ok) throw await refused(res, "엑셀을 읽어 주지 않았어요");
  const rows = listOf(await res.json().catch(() => null));
  if (!rows) throw new Error("빅솔론이 엑셀을 읽은 결과 모양이 예상과 달라요. 관리자 사이트가 바뀌었을 수 있어요 — 개발 쪽에서 확인이 필요해요.");
  return rows;
}

/**
 * 읽은 줄을 **빅솔론에 저장**해요 (‘상품 일괄 등록’의 저장 버튼) — 키오스크 상품이 바뀌어요.
 * 저장하지 못한 줄만 돌려줘요 (다 됐으면 빈 목록).
 */
export async function goodsExcelApply(s: AdminSession, rows: unknown[]): Promise<Record<string, unknown>[]> {
  const res = await fetch(`${BASE}/v2/master/goods/excel/data`, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json", ...s.headers },
    body: JSON.stringify(rows),
    cache: "no-store",
    signal: AbortSignal.timeout(120_000),
  });
  if (res.status === 429) throw blocked(res.status);
  if (!res.ok) throw await refused(res, "상품을 저장해 주지 않았어요");
  const failed = listOf(await res.json().catch(() => null));
  // 모양을 모르면 ‘다 됐다’고 믿지 않아요 — 부른 쪽이 다시 받아서 확인해요
  return failed ?? [];
}

/** 상품 사진 한 장 올리기 (JPEG) — 키오스크의 그 상품 사진이 바뀌어요 */
export async function goodsImageUpload(s: AdminSession, goodsId: number, jpeg: Uint8Array): Promise<{ ok: true } | { ok: false; why: string }> {
  const form = new FormData();
  form.append("imageFile", new Blob([jpeg as BlobPart], { type: "image/jpeg" }), "photo.jpg");
  const res = await fetch(`${BASE}/v2/master/goods/${goodsId}/image`, {
    method: "POST",
    headers: { accept: "application/json", ...s.headers },
    body: form,
    cache: "no-store",
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (res.status === 403 || res.status === 429) throw blocked(res.status);
  if (!res.ok) return { ok: false, why: `HTTP ${res.status}${await bixolonMessage(res).then((m) => (m ? ` · ${m}` : ""))}` };
  return { ok: true };
}

/** 빅솔론 상품정보 엑셀(.xlsx) 그대로 — 로그인부터 로그아웃까지 한 번에 */
export async function downloadGoodsExcel(): Promise<ArrayBuffer> {
  return withAdminSession(goodsExcel);
}
