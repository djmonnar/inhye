/**
 * 빅솔론에 바로 올리기 (2026-12-06 사장님 결정) — **관리자가 버튼을 눌렀을 때만**, 자동으로는 절대 안 불러요.
 *
 * 관리자 사이트 ‘상품 일괄 등록’에서 사장님이 손으로 하던 것(대량등록 엑셀 올리기 → 저장)을 서버가 대신 해요.
 *   checkUpload  미리 확인 — 빅솔론 지금 값(상품정보 엑셀)과 비교하고, 빅솔론이 우리 엑셀을 **읽기만** 하게 해서 오류를 미리 봐요. 저장 안 함.
 *   applyUpload  올리기 — 미리 확인한 값 그대로일 때만 저장 → 다시 받아서 확인 → 맞는 상품만 ‘반영 완료’.
 *   uploadPhotos 앱 사진 올리기 — 빅솔론에 사진이 없는 상품만, 한 번에 20장까지.
 * 처음 한 번은 1개만 올려서 확인해요(주소·모양을 화면 코드에서 읽은 것이라, 진짜로 써 보는 건 그때가 처음이에요).
 * 기록: pos_sync_runs — 'bixolon-upload'(fetched=보낸 상품, inserted=새로 생김, applied=확인됨, unmatched=실패),
 *        'bixolon-upload-check'(미리 확인 — 화면엔 안 보여요, 문제를 살필 때 써요), 'bixolon-photo-up'(inserted=올린 사진, unmatched=실패, applied=남음).
 * 계산은 src/lib/kioskUpload.ts (요청 없이 시험할 수 있어요).
 */

import { IMAGE_BUCKET } from "../config";
import { buildKioskSheet, parseProductBuffer, type UnitPriceMode } from "../excel";
import { needsKioskSync } from "../format";
import {
  UPLOAD_MAX,
  checkParsed,
  planUpload,
  snapshotOf,
  toApplyRows,
  verifyUpload,
  type KioskSnapshot,
  type UploadPlanRow,
  type UploadVerdict,
} from "../kioskUpload";
import type { KioskPhotoUploadResult, KioskUploadPreview, KioskUploadResult, KioskUploadRow, Product } from "../types";
import { adminClient } from "./admin";
import {
  goodsCategories,
  goodsExcel,
  goodsExcelApply,
  goodsExcelParse,
  goodsImageUpload,
  goodsList,
  withAdminSession,
  type AdminSession,
  type BixolonGoods,
} from "./bixolon-admin";
import { PHOTO_PREFIX, loadSharp } from "./goods-photos";

export const UPLOAD_SOURCE = "bixolon-upload";
export const UPLOAD_CHECK_SOURCE = "bixolon-upload-check";
export const PHOTO_UP_SOURCE = "bixolon-photo-up";
/** 한 번 누를 때 올리는 사진 수 */
export const PHOTO_UPLOADS_PER_PRESS = 20;
const PHOTO_GAP_MS = 600;
/** 키오스크 권장 크기(460 × 330)의 두 배 — 같은 비율, 흰 바탕 */
const KIOSK_W = 920;
const KIOSK_H = 660;
const FILE_NAME = "popohouse-goods.xlsx";

type Db = ReturnType<typeof adminClient>;

/** 사장님이 고쳐서 다시 하면 되는 거절 (빅솔론 오류가 아니에요) */
export class UploadRefused extends Error {}

const STALE = "미리 확인한 뒤에 값이 바뀌었어요. ‘미리 확인’을 다시 눌러 주세요.";

const sorted = (list: Product[]) => [...list].sort((a, b) => a.category.localeCompare(b.category, "ko") || a.name.localeCompare(b.name, "ko"));

async function loadProducts(db: Db): Promise<Product[]> {
  const { data, error } = await db.from("products").select("*").limit(20000);
  if (error) throw new Error(`상품을 읽지 못했어요: ${error.message}`);
  return (data ?? []) as Product[];
}

/** 올려서 빅솔론에서 확인까지 된 적이 있는지 (없으면 처음 → 1개만) */
async function everDone(db: Db, source: string, col: "applied" | "inserted"): Promise<boolean> {
  const { data } = await db.from("pos_sync_runs").select("id").eq("source", source).eq("ok", true).gt(col, 0).limit(1);
  return Boolean(data?.length);
}

async function snapshot(s: AdminSession): Promise<KioskSnapshot> {
  const sheet = await parseProductBuffer(await goodsExcel(s));
  if (!sheet.isKioskTemplate) throw new Error("빅솔론 상품정보 엑셀 모양이 아니에요 (상품 코드·사용 칸이 없어요). 관리자 사이트가 바뀌었을 수 있어요.");
  return snapshotOf(sheet);
}

const publicRow = (r: UploadPlanRow): KioskUploadRow => ({
  id: r.id,
  name: r.name,
  status: r.status,
  code: r.code,
  changes: r.changes,
  why: r.why,
  note: r.note,
  sig: r.sig,
});

const sendable = (r: UploadPlanRow) => r.status === "create" || r.status === "modify";

const why = (e: unknown, fallback: string) =>
  e instanceof Error && e.name === "TimeoutError" ? "빅솔론이 너무 오래 답이 없어요. 잠시 뒤 다시 해 주세요." : e instanceof Error ? e.message : fallback;

async function finish(db: Db, runId: string | undefined, patch: Record<string, unknown>) {
  if (!runId) return;
  await db.from("pos_sync_runs").update({ finished_at: new Date().toISOString(), ...patch }).eq("id", runId);
}

/** 미리 확인 — 빅솔론에 아무것도 저장하지 않아요 */
export async function checkUpload(unitPrice: UnitPriceMode): Promise<KioskUploadPreview> {
  const db = adminClient();
  const all = await loadProducts(db);
  const targets = sorted(all.filter(needsKioskSync));
  const firstTime = !(await everDone(db, UPLOAD_SOURCE, "applied"));
  if (!targets.length) return { rows: [], firstTime, max: UPLOAD_MAX };

  const { data: run } = await db.from("pos_sync_runs").insert({ source: UPLOAD_CHECK_SOURCE }).select("id").single();
  try {
    const plan = await withAdminSession(async (s) => {
      const snap = await snapshot(s);
      const cats = await goodsCategories(s);
      const rows = planUpload(targets, all, snap, cats.map((c) => c.categoryName), unitPrice);
      const send = rows.filter(sendable);
      if (send.length) {
        const parsed = await goodsExcelParse(s, await buildKioskSheet(send.map((r) => r.cells)), FILE_NAME);
        checkParsed(send, parsed);
      }
      return rows;
    });
    const bad = plan.filter((r) => r.status === "error");
    await finish(db, run?.id, {
      ok: true,
      fetched: plan.length,
      inserted: plan.filter((r) => r.status === "create").length,
      applied: plan.filter((r) => r.status === "modify").length,
      unmatched: bad.length,
      error: bad.length ? bad.slice(0, 6).map((r) => `${r.name}(${r.why})`).join(", ").slice(0, 900) : null,
    });
    return { rows: plan.map(publicRow), firstTime, max: UPLOAD_MAX };
  } catch (e) {
    await finish(db, run?.id, { ok: false, error: why(e, "미리 확인을 못 했어요.").slice(0, 900) });
    throw e;
  }
}

/** 확인된 상품을 ‘반영 완료’로 (그사이 앱에서 또 고쳤으면 그대로 ‘반영 필요’). 빅솔론 코드가 새로 생겼으면 같이 적어요 */
async function markSynced(db: Db, p: Product, code: string | null): Promise<string | null> {
  if (code && code !== (p.kiosk_code ?? "").trim()) {
    const { data, error } = await db
      .from("products")
      .update({ kiosk_code: code })
      .eq("id", p.id)
      .eq("kiosk_changed_at", p.kiosk_changed_at)
      .select("kiosk_changed_at")
      .maybeSingle();
    if (error) return `‘${p.name}’에 빅솔론 코드 ${code}를 적지 못했어요 (${error.code === "23505" ? "앱의 다른 상품과 겹쳐요" : error.message.slice(0, 60)})`;
    // 코드를 적으면 ‘바뀐 시각’이 지금으로 바뀌어요 → 반영 시각도 똑같이
    if (data) await db.from("products").update({ kiosk_synced_at: data.kiosk_changed_at }).eq("id", p.id);
    return null;
  }
  await db.from("products").update({ kiosk_synced_at: p.kiosk_changed_at }).eq("id", p.id).eq("kiosk_changed_at", p.kiosk_changed_at);
  return null;
}

/** 올리기 — picks = 미리 확인에서 고른 상품과 그때의 표시(sig). 값이 달라졌으면 올리지 않아요 */
/**
 * direct = 상품을 저장하면서 바로 올리기(2026-12-06 사장님 결정: “상품 등록에서 바로 되게”).
 * 미리 확인 화면이 없으니 표시(sig)는 안 보고, 대신 ‘반영 필요’인 상품 하나만 받아요. 나머지 확인(읽은 값·올린 뒤 다시 받기)은 똑같아요.
 */
export async function applyUpload(
  unitPrice: UnitPriceMode,
  picks: { id: string; sig?: string }[],
  opts: { direct?: boolean } = {},
): Promise<KioskUploadResult> {
  if (!picks.length) throw new UploadRefused("올릴 상품을 골라 주세요.");
  const direct = Boolean(opts.direct);
  if (direct && picks.length !== 1) throw new UploadRefused("상품을 하나만 올릴 수 있어요.");
  const db = adminClient();
  const all = await loadProducts(db);
  const byId = new Map(all.map((p) => [p.id, p]));
  const sigOf = new Map(picks.map((k) => [k.id, k.sig]));
  const targets = sorted([...sigOf.keys()].map((id) => byId.get(id)).filter((p): p is Product => Boolean(p)));
  if (targets.length !== sigOf.size) throw new UploadRefused(direct ? "상품을 찾지 못했어요. 새로고침한 뒤 다시 해 주세요." : STALE);
  // 앱에서 고친 게 없는 상품을 올리면 빅솔론에서 바꾼 값을 예전 값으로 덮을 수 있어요
  if (direct && !needsKioskSync(targets[0])) throw new UploadRefused("이 상품은 빅솔론에 올릴 변경이 없어요.");
  const firstTime = !(await everDone(db, UPLOAD_SOURCE, "applied"));

  const { data: run } = await db.from("pos_sync_runs").insert({ source: UPLOAD_SOURCE }).select("id").single();
  const result: KioskUploadResult = { sent: 0, verified: 0, created: 0, same: 0, failed: [], warnings: [] };
  try {
    const done = await withAdminSession(async (s) => {
      const before = await snapshot(s);
      const cats = await goodsCategories(s);
      const plan = planUpload(targets, all, before, cats.map((c) => c.categoryName), unitPrice);
      if (direct) {
        const bad = plan.find((r) => r.status === "error");
        if (bad) throw new UploadRefused(bad.why ?? "빅솔론에 올릴 수 없는 상품이에요.");
      } else if (plan.some((r) => r.status === "error" || r.sig !== sigOf.get(r.id))) throw new UploadRefused(STALE);
      const same = plan.filter((r) => r.status === "same");
      const send = plan.filter(sendable);
      if (firstTime && send.length > 1) throw new UploadRefused("처음엔 상품 1개만 올려서 확인해요. 한 개만 골라 주세요.");
      if (send.length > UPLOAD_MAX) throw new UploadRefused(`한 번에 ${UPLOAD_MAX}개까지 올릴 수 있어요. 나눠서 올려 주세요.`);

      let verdict: UploadVerdict | null = null;
      let rejected: Record<string, unknown>[] = [];
      let saveError: string | null = null;
      if (send.length) {
        const parsed = await goodsExcelParse(s, await buildKioskSheet(send.map((r) => r.cells)), FILE_NAME);
        checkParsed(send, parsed);
        const bad = send.find((r) => r.status === "error");
        if (bad) throw new UploadRefused(`‘${bad.name}’ — ${bad.why} 아무것도 올리지 않았어요.${direct ? "" : " ‘미리 확인’을 다시 눌러 주세요."}`);
        const body = toApplyRows(parsed, cats);
        // ↓ 여기서부터 빅솔론(키오스크) 상품이 바뀌어요
        try {
          rejected = await goodsExcelApply(s, body);
        } catch (e) {
          saveError = why(e, "빅솔론이 저장 중에 오류를 냈어요.");
        }
        try {
          verdict = verifyUpload(send, before, await snapshot(s));
        } catch (e) {
          saveError = `${saveError ? `${saveError} ` : ""}올린 뒤 확인을 못 했어요 (${why(e, "다시 받지 못했어요")}).`;
        }
      }
      // 상품 하나를 바로 올릴 땐 앱 사진도 같이 (빅솔론에 사진이 없을 때만)
      let photo: KioskUploadResult["photo"];
      const code = verdict?.ok[0]?.code ?? same[0]?.code ?? null;
      if (direct && code) photo = await pushOnePhoto(s, db, targets[0], code);
      return { same, send, verdict, rejected, saveError, photo };
    });
    if (done.photo) result.photo = done.photo;

    result.sent = done.send.length;
    for (const r of done.same) {
      await markSynced(db, r.product, r.code);
      result.same += 1;
    }
    if (done.verdict) {
      for (const v of done.verdict.ok) {
        const warn = await markSynced(db, v.row.product, v.code);
        if (warn) result.warnings.push(warn);
        result.verified += 1;
        if (v.created) result.created += 1;
      }
      // 빅솔론이 직접 알려 준 까닭이 있으면 그걸 보여 줘요
      const reasonOf = (row: UploadPlanRow): string | null => {
        const hit = done.rejected.find((x) => (row.code && String(x.code ?? "") === row.code) || String(x.name ?? "").trim() === row.cells[1].trim());
        const reasons = Array.isArray(hit?.errorReasons) ? (hit.errorReasons as unknown[]).filter((x) => typeof x === "string").join(", ") : "";
        return hit ? `빅솔론: ${reasons || "저장하지 못했어요"}`.slice(0, 160) : null;
      };
      for (const b of done.verdict.bad) result.failed.push({ name: b.row.name, why: reasonOf(b.row) ?? b.why });
      result.warnings.push(...done.verdict.collateral);
    } else if (done.send.length) {
      for (const r of done.send) result.failed.push({ name: r.name, why: "빅솔론에서 확인하지 못했어요" });
    }
    if (done.saveError) {
      result.warnings.unshift(`${done.saveError} 저장됐는지는 ‘지금 맞추기’를 눌러 확인해 주세요 — 값이 같으면 ‘반영 필요’가 사라져요.`);
    }

    const notes = [...result.warnings, result.failed.length ? `실패: ${result.failed.slice(0, 6).map((f) => `${f.name}(${f.why})`).join(", ")}` : ""].filter(Boolean);
    await finish(db, run?.id, {
      ok: !done.saveError && result.failed.length === 0,
      fetched: result.sent,
      inserted: result.created,
      applied: result.verified,
      unmatched: result.failed.length,
      error: notes.length ? notes.join(" · ").slice(0, 900) : null,
    });
    return result;
  } catch (e) {
    await finish(db, run?.id, { ok: false, error: why(e, "빅솔론에 올리지 못했어요.").slice(0, 900) });
    throw e;
  }
}

/* ------------------------------------------------------------------ 사진 */

type PhotoProduct = Pick<Product, "id" | "name" | "barcode" | "kiosk_code" | "image_path" | "created_at">;

export interface PhotoUpTodo {
  product: PhotoProduct;
  goodsId: number;
}

/** 올릴 사진 고르기 (요청 없이): 앱에서 넣은 사진이 있고, 빅솔론엔 사진이 없는 상품. 최근 등록 먼저 */
export function planPhotoUploads(goods: BixolonGoods[], products: PhotoProduct[]): PhotoUpTodo[] {
  const byCode = new Map<string, PhotoProduct>();
  const byBarcode = new Map<string, PhotoProduct | null>();
  for (const p of products) {
    if (p.kiosk_code?.trim()) byCode.set(p.kiosk_code.trim(), p);
    const b = p.barcode?.trim();
    if (b) byBarcode.set(b, byBarcode.has(b) ? null : p);
  }
  const seen = new Set<string>();
  const todo: PhotoUpTodo[] = [];
  for (const g of goods) {
    if (g.imageFileId) continue; // 빅솔론에 이미 사진이 있어요 — 덮지 않아요
    const p = (g.code && byCode.get(g.code)) || (g.barcode ? byBarcode.get(g.barcode) : null) || null;
    if (!p || seen.has(p.id)) continue;
    seen.add(p.id);
    const path = p.image_path ?? "";
    // 빅솔론에서 받아 온 사진(bixolon/…)·바깥 주소·체험 모드 사진은 안 올려요
    if (!path || path.startsWith(PHOTO_PREFIX) || path.startsWith("http") || path.startsWith("data:")) continue;
    todo.push({ product: p, goodsId: g.id });
  }
  return todo.sort((a, b) => b.product.created_at.localeCompare(a.product.created_at));
}

/** 앱 사진 → 키오스크 크기 JPEG (흰 바탕에 사진 전체가 들어가게) */
async function kioskJpeg(db: Db, path: string): Promise<{ bytes: Uint8Array } | { why: string }> {
  const { data, error } = await db.storage.from(IMAGE_BUCKET).download(path);
  if (error || !data) return { why: "앱 사진을 읽지 못했어요" };
  const bytes = new Uint8Array(await data.arrayBuffer());
  const sharp = await loadSharp();
  if (!sharp) {
    const jpeg = bytes[0] === 0xff && bytes[1] === 0xd8;
    return jpeg && bytes.length <= 1_500_000 ? { bytes } : { why: "사진을 줄이지 못했어요" };
  }
  try {
    const out = await sharp(bytes, { failOn: "none" })
      .rotate()
      .flatten({ background: "#ffffff" })
      .resize({ width: KIOSK_W, height: KIOSK_H, fit: "contain", background: "#ffffff" })
      .jpeg({ quality: 85, mozjpeg: true })
      .toBuffer();
    return { bytes: new Uint8Array(out) };
  } catch {
    return { why: "사진 파일을 읽지 못했어요" };
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const isAppPhoto = (path: string | null | undefined): path is string =>
  Boolean(path) && !path!.startsWith(PHOTO_PREFIX) && !path!.startsWith("http") && !path!.startsWith("data:");

/**
 * 상품 하나의 앱 사진을 빅솔론에 (상품을 저장하면서 바로 올릴 때, 같은 로그인으로).
 * 절대 던지지 않아요 — 사진을 못 올려도 상품 올린 건 그대로예요. 올릴 사진이 없거나 빅솔론에 이미 사진이 있으면 undefined.
 */
async function pushOnePhoto(s: AdminSession, db: Db, product: Product, code: string): Promise<KioskUploadResult["photo"]> {
  if (!isAppPhoto(product.image_path)) return undefined;
  let runId: string | undefined;
  const done = async (ok: boolean, text?: string): Promise<KioskUploadResult["photo"]> => {
    await finish(db, runId, { ok, fetched: 1, inserted: ok ? 1 : 0, unmatched: ok ? 0 : 1, applied: 0, error: text ? `${product.name}(${text})`.slice(0, 900) : null });
    return ok ? { ok } : { ok, why: text };
  };
  try {
    const g = (await goodsList(s)).find((x) => x.code === code);
    if (g?.imageFileId) return undefined; // 빅솔론에 이미 사진이 있어요 — 덮지 않아요
    runId = (await db.from("pos_sync_runs").insert({ source: PHOTO_UP_SOURCE }).select("id").single()).data?.id;
    if (!g) return await done(false, "빅솔론 상품 목록에서 이 상품을 찾지 못했어요");
    const img = await kioskJpeg(db, product.image_path);
    if ("why" in img) return await done(false, img.why);
    const up = await goodsImageUpload(s, g.id, img.bytes);
    if (!up.ok) return await done(false, up.why);
    const fileId = (await goodsList(s)).find((x) => x.id === g.id)?.imageFileId ?? null;
    if (!fileId) return await done(false, "올렸는데 빅솔론에 사진이 안 보여요");
    // 이 사진 번호는 ‘앱이 아는 사진’ — 사진 받기가 도로 받아 오지 않게 (스키마 v20 전이면 칸이 없어서 그냥 넘어가요)
    await db.from("products").update({ kiosk_image_id: fileId }).eq("id", product.id);
    return await done(true);
  } catch (e) {
    return await done(false, why(e, "빅솔론이 사진을 받아 주지 않았어요."));
  }
}

/** 앱 사진을 빅솔론에 올려요 — 빅솔론에 사진이 없는 상품만. budgetMs가 지나면 새 사진은 시작하지 않아요 */
export async function uploadPhotos(budgetMs: number): Promise<KioskPhotoUploadResult> {
  const started = Date.now();
  const db = adminClient();
  const res: KioskPhotoUploadResult = { sent: 0, failed: 0, left: 0 };
  const firstTime = !(await everDone(db, PHOTO_UP_SOURCE, "inserted"));
  const limit = firstTime ? 1 : PHOTO_UPLOADS_PER_PRESS;
  // 스키마 v20 전이면 사진 번호를 적을 칸이 없어요 (올리기는 그대로 해요)
  const hasIdCol = !(await db.from("products").select("kiosk_image_id").limit(1)).error;

  const { data: run } = await db.from("pos_sync_runs").insert({ source: PHOTO_UP_SOURCE }).select("id").single();
  const names: string[] = [];
  let total = 0;
  let stopped: string | null = null;
  try {
    await withAdminSession(async (s) => {
      const goods = await goodsList(s);
      const { data, error } = await db.from("products").select("id, name, barcode, kiosk_code, image_path, created_at").limit(20000);
      if (error) throw new Error(`상품을 읽지 못했어요: ${error.message}`);
      const todo = planPhotoUploads(goods, (data ?? []) as PhotoProduct[]);
      total = todo.length;

      const uploaded: PhotoUpTodo[] = [];
      let tried = 0;
      for (const t of todo.slice(0, limit)) {
        if (Date.now() - started > budgetMs) break;
        if (tried > 0) await sleep(PHOTO_GAP_MS);
        tried += 1;
        const img = await kioskJpeg(db, t.product.image_path as string);
        if ("why" in img) {
          res.failed += 1;
          names.push(`${t.product.name}(${img.why})`);
          continue;
        }
        let up: Awaited<ReturnType<typeof goodsImageUpload>>;
        try {
          up = await goodsImageUpload(s, t.goodsId, img.bytes);
        } catch (e) {
          stopped = why(e, "빅솔론이 사진을 받아 주지 않았어요.");
          break;
        }
        if (up.ok) uploaded.push(t);
        else {
          res.failed += 1;
          names.push(`${t.product.name}(${up.why})`);
        }
      }

      // 올린 사진이 빅솔론 상품 목록에 보이는지 확인
      if (uploaded.length) {
        const after = new Map((await goodsList(s)).map((g) => [g.id, g.imageFileId]));
        for (const t of uploaded) {
          const fileId = after.get(t.goodsId) ?? null;
          if (!fileId) {
            res.failed += 1;
            names.push(`${t.product.name}(올렸는데 빅솔론에 사진이 안 보여요)`);
            continue;
          }
          res.sent += 1;
          // 이 사진 번호는 ‘앱이 아는 사진’ — 사진 받기가 도로 받아 오지 않게
          if (hasIdCol) await db.from("products").update({ kiosk_image_id: fileId }).eq("id", t.product.id);
        }
      }
    });
  } catch (e) {
    stopped = why(e, "사진을 올리지 못했어요.");
  }
  res.left = Math.max(0, total - res.sent - res.failed);

  const notes = [
    stopped,
    firstTime && res.sent ? "처음이라 1장만 올렸어요 — 빅솔론·키오스크에서 사진을 확인한 뒤 다시 누르면 이어서 올려요." : "",
    !firstTime && res.left ? `남은 사진 ${res.left}장은 다시 누르면 이어서 올려요.` : "",
    names.length ? `못 올림: ${names.slice(0, 6).join(", ")}${names.length > 6 ? ` 외 ${names.length - 6}개` : ""}` : "",
  ].filter(Boolean);
  if (notes.length) res.note = notes.join(" ").slice(0, 900);
  await finish(db, run?.id, {
    ok: !stopped,
    fetched: total,
    inserted: res.sent,
    unmatched: res.failed,
    applied: res.left,
    error: res.note ?? null,
  });
  return res;
}
