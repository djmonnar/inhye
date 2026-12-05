/**
 * 빅솔론 상품 사진 받기 (2026-12-05 사장님 결정) — 매일 아침 상품 맞추기와 같은 로그인으로, 하루 100장까지.
 *
 * 상품정보 엑셀엔 사진이 없어서, 관리자 사이트 상품 목록(요청 1번)으로 ‘사진 번호(imageFileId)’를 보고
 * 받아야 할 상품만 한 장씩 받아요(bixolon-admin.ts goodsImage).
 * - 받는 것: 앱에 사진이 없는 상품, 또는 예전에 빅솔론에서 받은 사진(경로 `bixolon/…`)인데 빅솔론 사진이 바뀐 상품.
 * - 안 받는 것: 사장님이 앱에서 넣은 사진이 있는 상품(그게 우선), 이미 받은(또는 받아 보고 안 된) 사진 번호 —
 *   `products.kiosk_image_id`(스키마 v20)에 사진 번호를 적어 둬요. 그래서 앱에서 사진을 지우면 다시 안 넣어요.
 * - 새 상품(최근 등록)부터. 저장은 1200px JPEG(흰 바탕)로 줄여 Storage `product-images/bixolon/{상품}-{사진 번호}.jpg`.
 * 실행 기록은 pos_sync_runs(source = 'bixolon-images'): fetched=받을 사진(시작할 때), inserted=받은 사진,
 * unmatched=못 받은 사진, applied=남은 사진(다음에 이어서), error=안내·못 받은 상품.
 */

import { BIXOLON_PHOTOS_PER_DAY, IMAGE_BUCKET } from "../config";
import type { PhotoSyncResult, Product } from "../types";
import { adminClient } from "./admin";
import { goodsImage, goodsList, type AdminSession, type BixolonGoods } from "./bixolon-admin";
import { kstDay } from "./pos";

export const PHOTO_SOURCE = "bixolon-images";
/** 하루에 받는 사진 수 (못 받은 것도 요청이라 같이 세요) */
const PHOTOS_PER_DAY = BIXOLON_PHOTOS_PER_DAY;
/** 사진 사이에 쉬는 시간 — 빅솔론에 몰리지 않게 */
const GAP_MS = 600;
/** 앱이 넣은 사진 경로 앞부분 — 이걸로 시작하면 빅솔론에서 받은 사진이에요 */
export const PHOTO_PREFIX = "bixolon/";

type PhotoProduct = Pick<Product, "id" | "name" | "barcode" | "kiosk_code" | "image_path" | "created_at"> & {
  kiosk_image_id?: string | null;
};

export interface PhotoTodo {
  product: PhotoProduct;
  goodsId: number;
  fileId: string;
}

/** 받아야 할 사진 고르기 (요청 없이 — 시험할 수 있게 따로). 사진 없는 상품 먼저, 그 안에선 최근 등록 먼저 */
export function planPhotos(goods: BixolonGoods[], products: PhotoProduct[]): PhotoTodo[] {
  const byCode = new Map<string, PhotoProduct>();
  const byBarcode = new Map<string, PhotoProduct | null>();
  for (const p of products) {
    if (p.kiosk_code?.trim()) byCode.set(p.kiosk_code.trim(), p);
    const b = p.barcode?.trim();
    if (b) byBarcode.set(b, byBarcode.has(b) ? null : p); // 같은 바코드가 둘이면 못 정해요
  }
  const seen = new Set<string>();
  const todo: PhotoTodo[] = [];
  for (const g of goods) {
    if (!g.imageFileId) continue;
    const p = (g.code && byCode.get(g.code)) || (g.barcode ? byBarcode.get(g.barcode) : null) || null;
    if (!p || seen.has(p.id)) continue;
    seen.add(p.id);
    if ((p.kiosk_image_id ?? null) === g.imageFileId) continue; // 이미 받았거나, 받아 봤는데 안 된 사진
    if (p.image_path && !p.image_path.startsWith(PHOTO_PREFIX)) continue; // 사장님 사진이 우선
    todo.push({ product: p, goodsId: g.id, fileId: g.imageFileId });
  }
  const rank = (t: PhotoTodo) => (t.product.image_path ? 1 : 0);
  return todo.sort((a, b) => rank(a) - rank(b) || b.product.created_at.localeCompare(a.product.created_at));
}

type Sharp = (typeof import("sharp"))["default"];
let sharpLib: Sharp | null | undefined;
export async function loadSharp(): Promise<Sharp | null> {
  if (sharpLib === undefined) {
    try {
      sharpLib = (await import("sharp")).default;
    } catch {
      sharpLib = null;
    }
  }
  return sharpLib;
}

/** 1200px JPEG(흰 바탕 — 키오스크 PNG는 배경이 투명한 경우가 많아요)로 줄여요 */
async function shrink(bytes: Uint8Array, type: string): Promise<{ body: Uint8Array; type: string } | { why: string; permanent: boolean }> {
  const sharp = await loadSharp();
  if (!sharp) {
    // 줄이는 도구가 없으면 작은 사진만 그대로
    if (!/^image\/(jpeg|png|webp)$/.test(type)) return { why: "사진 모양을 몰라요", permanent: false };
    if (bytes.length > 1_500_000) return { why: "사진을 줄이지 못했어요", permanent: false };
    return { body: bytes, type };
  }
  try {
    const out = await sharp(bytes, { failOn: "none" })
      .rotate()
      .resize({ width: 1200, height: 1200, fit: "inside", withoutEnlargement: true })
      .flatten({ background: "#ffffff" })
      .jpeg({ quality: 82, mozjpeg: true })
      .toBuffer();
    return { body: new Uint8Array(out), type: "image/jpeg" };
  } catch {
    return { why: "사진 파일을 읽지 못했어요", permanent: true };
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

type Db = ReturnType<typeof adminClient>;

/** 오늘 이미 받은(요청한) 사진 수 */
async function usedToday(db: Db, now: Date): Promise<number> {
  const { data } = await db
    .from("pos_sync_runs")
    .select("inserted, unmatched")
    .eq("source", PHOTO_SOURCE)
    .gte("started_at", `${kstDay(now)}T00:00:00+09:00`);
  return (data ?? []).reduce((n, r) => n + (r.inserted ?? 0) + (r.unmatched ?? 0), 0);
}

/**
 * 사진 받기 — 상품 맞추기가 끝난 뒤 같은 로그인으로. 절대 던지지 않아요(상품 맞추기 결과는 그대로).
 * budgetMs: 이 시간이 지나면 새 사진은 시작하지 않아요(함수 시간 제한 안에서 끝나게).
 */
export async function syncPhotos(s: AdminSession, budgetMs: number, db: Db = adminClient()): Promise<PhotoSyncResult> {
  const started = Date.now();
  const res: PhotoSyncResult = { saved: 0, failed: 0, left: 0 };

  // 스키마 v20 전이면 사진 번호를 적을 곳이 없어요 → 건너뛰기 (상품 맞추기는 그대로)
  const probe = await db.from("products").select("id, kiosk_image_id").limit(1);
  if (probe.error) {
    res.note =
      probe.error.code === "42703"
        ? "사진을 받으려면 DB 업데이트(v20)가 필요해요 — 설정 화면에서 ‘앱에서 바로 실행’을 눌러 주세요."
        : `상품을 읽지 못했어요: ${probe.error.message.slice(0, 80)}`;
    return res;
  }
  const quota = PHOTOS_PER_DAY - (await usedToday(db, new Date()));
  if (quota <= 0) {
    res.note = `오늘 받을 사진(${PHOTOS_PER_DAY}장)은 다 받았어요 — 남은 건 내일 아침에 이어서 받아요.`;
    return res;
  }

  const { data: run } = await db.from("pos_sync_runs").insert({ source: PHOTO_SOURCE }).select("id").single();
  const failedNames: string[] = [];
  let todo: PhotoTodo[] = [];
  let stopped: string | null = null;
  try {
    const goods = await goodsList(s);
    const { data, error } = await db
      .from("products")
      .select("id, name, barcode, kiosk_code, image_path, created_at, kiosk_image_id")
      .limit(20000);
    if (error) throw new Error(`상품을 읽지 못했어요: ${error.message}`);
    todo = planPhotos(goods, (data ?? []) as PhotoProduct[]);

    let done = 0;
    for (const t of todo) {
      if (done >= quota) break;
      if (Date.now() - started > budgetMs) break;
      if (done > 0) await sleep(GAP_MS);
      done += 1;
      const ok = await savePhoto(db, s, t).catch((e: unknown) => {
        // 빅솔론이 막았거나(403·429) 답이 없어요 → 오늘은 여기까지
        stopped = stopWhy(e);
        return null;
      });
      if (ok === null) break;
      if (ok === true) res.saved += 1;
      else {
        res.failed += 1;
        failedNames.push(`${t.product.name}(${ok})`);
      }
    }
    res.left = Math.max(0, todo.length - res.saved - res.failed);
  } catch (e) {
    stopped = stopWhy(e);
    res.left = Math.max(0, todo.length - res.saved - res.failed);
  }

  const notes = [
    stopped,
    res.left ? `남은 사진 ${res.left}장은 내일 아침에 이어서 받아요.` : "",
    failedNames.length ? `못 받음: ${failedNames.slice(0, 6).join(", ")}${failedNames.length > 6 ? ` 외 ${failedNames.length - 6}개` : ""}` : "",
  ].filter(Boolean);
  if (notes.length) res.note = notes.join(" ").slice(0, 900);
  if (run) {
    await db
      .from("pos_sync_runs")
      .update({
        ok: !stopped,
        finished_at: new Date().toISOString(),
        fetched: todo.length,
        inserted: res.saved,
        unmatched: res.failed,
        applied: res.left,
        error: res.note ?? null,
      })
      .eq("id", run.id);
  }
  return res;
}

/** 사진 받기를 멈춘 까닭 (다시 누르라는 말 없이 — 남은 건 내일 아침에 이어서 받아요) */
function stopWhy(e: unknown): string {
  if (e instanceof Error && e.name === "TimeoutError") return "빅솔론 답이 너무 늦어서 사진 받기를 멈췄어요.";
  if (e instanceof Error && e.message.includes("막았어요")) return "빅솔론이 잠시 요청을 막아서 사진 받기를 멈췄어요.";
  return e instanceof Error ? e.message.slice(0, 200) : "사진을 받지 못했어요.";
}

/** 한 장 받아 저장. true = 저장, 글자 = 못 받은 이유. 빅솔론이 막으면 던져요 */
async function savePhoto(db: Db, s: AdminSession, t: PhotoTodo): Promise<true | string> {
  const p = t.product;
  const markTried = () =>
    guard(db.from("products").update({ kiosk_image_id: t.fileId }).eq("id", p.id), p.image_path).then(() => undefined);

  const img = await goodsImage(s, t.goodsId);
  if (!img.ok) {
    if (img.permanent) await markTried();
    return img.why;
  }
  const small = await shrink(img.bytes, img.type);
  if ("why" in small) {
    if (small.permanent) await markTried();
    return small.why;
  }
  const path = `${PHOTO_PREFIX}${p.id}-${t.fileId.replace(/[^\w-]/g, "")}.jpg`;
  const up = await db.storage
    .from(IMAGE_BUCKET)
    .upload(path, small.body, { contentType: small.type, cacheControl: "31536000", upsert: true });
  if (up.error) return `저장 실패: ${up.error.message.slice(0, 60)}`;

  // 그사이 사장님이 앱에서 사진을 넣었으면 덮지 않아요
  const { data: row, error } = await guard(
    db.from("products").update({ image_path: path, kiosk_image_id: t.fileId }).eq("id", p.id),
    p.image_path,
  )
    .select("id")
    .maybeSingle();
  if (error || !row) {
    await db.storage.from(IMAGE_BUCKET).remove([path]);
    return error ? `저장 실패: ${error.message.slice(0, 60)}` : "그사이 앱에서 사진을 넣었어요";
  }
  // 예전에 받은 빅솔론 사진은 지워요 (바뀐 사진)
  if (p.image_path && p.image_path.startsWith(PHOTO_PREFIX) && p.image_path !== path) {
    await db.storage.from(IMAGE_BUCKET).remove([p.image_path]);
  }
  return true;
}

/** 읽었을 때 사진 그대로일 때만 바꿔요 */
function guard<Q extends { is(col: string, v: null): Q; eq(col: string, v: string): Q }>(q: Q, imagePath: string | null): Q {
  return imagePath ? q.eq("image_path", imagePath) : q.is("image_path", null);
}
