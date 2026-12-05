/**
 * 빅솔론 상품 목록 자동 맞추기 (2026-12-05) — 매일 아침 한 번 + 엑셀 화면 ‘지금 맞추기’.
 *
 * 관리자 사이트 로그인으로 상품정보 엑셀을 받아(bixolon-admin.ts) 앱 상품을 빅솔론에 맞춰요.
 * - 빅솔론에 새로 생긴 상품 → 앱에 등록 (태그 ‘빅솔론 자동 등록’, 재고 0, 구매처·원가는 앱에서)
 * - 이름·분류·판매가·사용·바코드 등 빅솔론 칸이 다르면 → 앱도 바꿈. 값이 다른 칸만 보내요.
 * - 앱에서 고치고 아직 빅솔론에 안 올린 상품(‘반영 필요’)은 값이 다르면 건너뛰어요 (앱 값이 더 새것).
 * - 원가는 안 가져와요 — 원가는 앱(원가표)이 원본이고, 빅솔론 ‘상품단가’엔 판매가가 들어 있을 수도 있어요.
 * - 재고는 안 건드려요 (빅솔론은 이 매장 재고를 안 세요). 앱에만 있는 상품도 그대로 둬요(지우지 않아요).
 * 실행 기록은 pos_sync_runs(source = 'bixolon-goods')에 남겨요: fetched=파일 줄, inserted=새 상품, applied=수정, unmatched=건너뜀.
 * 맞춘 뒤 같은 로그인으로 프린터 상태를 한 번 읽고(kiosk-printer.ts — 기록은 source = 'bixolon-printer'),
 * 상품 사진도 받아요(goods-photos.ts, 하루 100장까지 — 기록은 source = 'bixolon-images').
 */

import { parseProductBuffer, planImport } from "../excel";
import { AUTO_TAG, needsKioskSync } from "../format";
import { printerLine } from "../kioskPrinter";
import type { BulkProductRow, GoodsSyncResult, Product } from "../types";
import { adminClient } from "./admin";
import { goodsExcel, goodsLoginReady, withAdminSession } from "./bixolon-admin";
import { syncPhotos } from "./goods-photos";
import { checkPrinters } from "./kiosk-printer";
import { kstDay } from "./pos";

export const GOODS_SOURCE = "bixolon-goods";
/** planImport가 ‘반영 필요’라 건너뛸 때 쓰는 말의 앞부분 */
const APP_EDIT_PREFIX = "앱에서 고친 값";

/** 빅솔론 엑셀에서 오는 칸 — 이 칸만 비교·수정해요 */
const KIOSK_FIELDS = [
  "name", "category", "sale_price", "is_active", "kiosk_track_stock", "barcode", "kiosk_code",
  "name_en", "name_zh", "name_ja", "description", "description_en", "description_zh", "description_ja",
] as const;

const tidy = (s: string) => s.normalize("NFC").replace(/\s+/g, " ").trim();

function patchOf(p: Product, d: BulkProductRow): Record<string, unknown> {
  const patch: Record<string, unknown> = {};
  for (const k of KIOSK_FIELDS) {
    const next = d[k];
    if (next === undefined) continue;
    const cur = p[k] ?? null;
    const same = typeof next === "string" && typeof cur === "string" ? tidy(next) === tidy(cur) : next === cur;
    if (!same) patch[k] = next;
  }
  return patch;
}

/** 한 번에 몇 개씩만 (Supabase 요청이 몰리지 않게) */
async function pool<T>(items: T[], size: number, fn: (t: T) => Promise<void>) {
  for (let i = 0; i < items.length; i += size) await Promise.all(items.slice(i, i + size).map(fn));
}

/** 받은 빅솔론 엑셀을 앱에 반영해요 (로그인·다운로드 없이 — 시험할 수 있게 따로) */
export async function applyGoodsFile(buf: ArrayBuffer): Promise<GoodsSyncResult> {
  const sheet = await parseProductBuffer(buf);
  if (!sheet.isKioskTemplate) throw new Error("빅솔론 상품정보 엑셀 모양이 아니에요 (상품 코드·사용 칸이 없어요). 관리자 사이트가 바뀌었을 수 있어요.");
  const db = adminClient();
  const { data, error } = await db.from("products").select("*").limit(20000);
  if (error) throw new Error(`상품을 읽지 못했어요: ${error.message}`);
  const products = (data ?? []) as Product[];
  const plan = planImport(sheet, products, { updateExisting: true, importCost: false, importStock: false, keepAppEdits: true });

  const out: GoodsSyncResult = { rows: plan.length, created: 0, updated: 0, synced: 0, skipped: [], failed: [] };

  // 1) 새 상품
  const now = new Date().toISOString();
  const fresh = plan
    .filter((r) => r.status === "new")
    .map((r) => {
      const { stock_qty: _stock, id: _id, ...d } = r.data;
      void _stock;
      void _id;
      return {
        ...d,
        tags: [AUTO_TAG],
        memo: "빅솔론 상품 목록에서 자동 등록 — 구매처·원가를 채워 주세요",
        kiosk_changed_at: now,
        kiosk_synced_at: now,
      };
    });
  for (let i = 0; i < fresh.length; i += 100) {
    const part = fresh.slice(i, i + 100);
    const { error: e1 } = await db.from("products").insert(part);
    if (!e1) {
      out.created += part.length;
      continue;
    }
    // 한 줄 때문에 다 실패하지 않게 하나씩 다시
    for (const row of part) {
      const { error: e2 } = await db.from("products").insert(row);
      if (e2) out.failed.push({ name: row.name, why: e2.code === "23505" ? "바코드나 코드가 겹쳐요" : e2.message.slice(0, 80) });
      else out.created += 1;
    }
  }

  // 2) 이미 있는 상품 — 다른 칸만
  const updates = plan.filter((r) => r.status === "update" && r.match) as (typeof plan[number] & { match: Product })[];
  await pool(updates, 6, async (r) => {
    const p = r.match;
    const patch = patchOf(p, r.data);
    if (!Object.keys(patch).length) {
      // 값이 같으면 빅솔론과 맞는 상태 → ‘반영 필요’였으면 반영 완료로
      if (needsKioskSync(p)) {
        const { error: e } = await db.from("products").update({ kiosk_synced_at: p.kiosk_changed_at }).eq("id", p.id).eq("kiosk_changed_at", p.kiosk_changed_at);
        if (!e) out.synced += 1;
      }
      return;
    }
    // 읽은 뒤 앱에서 고쳐졌으면(kiosk_changed_at이 달라짐) 덮지 않아요
    const { data: upd, error: e1 } = await db
      .from("products")
      .update(patch)
      .eq("id", p.id)
      .eq("kiosk_changed_at", p.kiosk_changed_at)
      .select("kiosk_changed_at")
      .maybeSingle();
    if (e1) {
      out.failed.push({ name: p.name, why: e1.code === "23505" ? "바코드나 코드가 다른 상품과 겹쳐요" : e1.message.slice(0, 80) });
      return;
    }
    if (!upd) return;
    // 트리거가 kiosk_changed_at을 지금으로 바꿨어요 → 빅솔론에서 온 값이라 반영 시각도 똑같이
    await db.from("products").update({ kiosk_synced_at: upd.kiosk_changed_at }).eq("id", p.id);
    out.updated += 1;
  });

  // 3) 건너뛴 것 (반영 필요 상품, 바코드 겹침, 이름 없음 …)
  for (const r of plan) if (r.status === "error") out.skipped.push({ name: r.name || `${r.line}행`, why: r.message ?? "" });
  return out;
}

function summary(r: GoodsSyncResult): string | null {
  const list = [...r.skipped, ...r.failed];
  if (!list.length) return null;
  return list
    .slice(0, 8)
    .map((x) => `${x.name}(${x.why})`)
    .join(", ")
    .concat(list.length > 8 ? ` 외 ${list.length - 8}개` : "")
    .slice(0, 900);
}

/**
 * 빅솔론에서 받아 맞추고 기록까지 — 매일 자동·‘지금 맞추기’ 공용. 로그인 한 번에 엑셀 → (사진).
 * photoBudgetMs: 사진 받기에 쓸 시간 (0이면 사진은 안 받아요). 함수 시간 제한 안에서 끝나게 불러 주는 쪽이 정해요.
 */
export async function syncGoodsNow(opts: { photoBudgetMs: number }): Promise<GoodsSyncResult> {
  const db = adminClient();
  const { data: run } = await db.from("pos_sync_runs").insert({ source: GOODS_SOURCE }).select("id").single();
  let recorded = false;
  try {
    return await withAdminSession(async (s) => {
      const result = await applyGoodsFile(await goodsExcel(s));
      await recordGoods(db, run?.id, result);
      recorded = true;
      // 프린터 상태 — 같은 로그인으로 한 번 (못 읽어도 나머지는 그대로)
      result.printers = await checkPrinters(s, db);
      if (opts.photoBudgetMs > 0) {
        result.photos = await syncPhotos(s, opts.photoBudgetMs).catch((e: unknown) => ({
          saved: 0,
          failed: 0,
          left: 0,
          note: e instanceof Error ? e.message : "사진을 받지 못했어요.",
        }));
      }
      return result;
    });
  } catch (e) {
    const msg = e instanceof Error ? e.message : "빅솔론 상품을 맞추지 못했어요.";
    if (run && !recorded) await db.from("pos_sync_runs").update({ ok: false, finished_at: new Date().toISOString(), error: msg.slice(0, 900) }).eq("id", run.id);
    throw e;
  }
}

async function recordGoods(db: ReturnType<typeof adminClient>, runId: string | undefined, result: GoodsSyncResult) {
  if (!runId) return;
  await db
    .from("pos_sync_runs")
    .update({
      ok: true,
      finished_at: new Date().toISOString(),
      fetched: result.rows,
      inserted: result.created,
      applied: result.updated,
      unmatched: result.skipped.length + result.failed.length,
      error: summary(result),
    })
    .eq("id", runId);
}

/** 매일 아침 이 시각(한국) 이후 첫 호출에 한 번 */
const DAILY_FROM_HOUR = 6;
/** 하루에 이만큼만 시도 (비밀번호가 틀렸을 때 계속 로그인하다 계정이 잠기지 않게) */
const MAX_TRIES_PER_DAY = 2;

export type DailyGoodsResult = { skipped: string } | { synced: GoodsSyncResult } | { error: string };

/**
 * 매일 한 번 자동 맞추기 — Vercel 예약(/api/cron/goods)과 매출 알림 10분 확인(/api/cron/sales)이 둘 다 불러도
 * 하루 한 번만 돌아요. 실패하면 1시간 뒤 한 번 더, 그래도 안 되면 다음 날.
 */
export async function dailyGoodsSync(opts: { photoBudgetMs: number }, now = new Date()): Promise<DailyGoodsResult> {
  if (!goodsLoginReady()) return { skipped: "no-login" };
  const kst = new Date(now.getTime() + 9 * 3600_000);
  if (kst.getUTCHours() < DAILY_FROM_HOUR) return { skipped: "too-early" };
  const today = kstDay(now);
  const db = adminClient();
  const { data: runs, error } = await db
    .from("pos_sync_runs")
    .select("started_at, ok")
    .eq("source", GOODS_SOURCE)
    .gte("started_at", `${today}T00:00:00+09:00`)
    .order("started_at", { ascending: false });
  if (error) return { error: error.message };
  const list = runs ?? [];
  if (list.some((r) => r.ok)) return { skipped: "done-today" };
  if (list.length >= MAX_TRIES_PER_DAY) return { skipped: "gave-up-today" };
  if (list[0] && now.getTime() - new Date(list[0].started_at).getTime() < 60 * 60_000) return { skipped: "retry-later" };

  try {
    const synced = await syncGoodsNow(opts);
    await notify(synced).catch(() => undefined);
    const alerts = synced.printers?.alerts ?? [];
    if (alerts.length) {
      await pushNote({ title: "키오스크 프린터를 확인해 주세요", body: printerLine(alerts).slice(0, 140), url: "/excel", tag: "kiosk-printer" }).catch(
        () => undefined,
      );
    }
    return { synced };
  } catch (e) {
    const msg = e instanceof Error ? e.message : "빅솔론 상품을 맞추지 못했어요.";
    if (list.length + 1 >= MAX_TRIES_PER_DAY) {
      await pushNote({ title: "빅솔론 상품 자동 맞추기 실패", body: msg.slice(0, 140), url: "/excel", tag: "goods-sync" }).catch(() => undefined);
    }
    return { error: msg };
  }
}

async function pushNote(p: { title: string; body: string; url: string; tag?: string }) {
  const { sendPush } = await import("./alerts");
  await sendPush(p);
}

/** 알릴 게 있을 때만: 새 상품, 못 넣은 상품 (‘반영 필요’라 건너뛴 건 앱 화면에 이미 보여서 매일 알리진 않아요) */
async function notify(r: GoodsSyncResult) {
  const odd = r.failed.length + r.skipped.filter((x) => !x.why.startsWith(APP_EDIT_PREFIX)).length;
  const bits = [
    r.created ? `새 상품 ${r.created}개 등록 — 구매처·원가를 채워 주세요` : "",
    odd ? `못 맞춘 상품 ${odd}개 — 엑셀 화면에서 확인해 주세요` : "",
  ].filter(Boolean);
  // 사진만으로는 알리지 않아요 (처음 며칠은 매일 받아서 시끄러워요)
  if (bits.length && r.photos?.saved) bits.push(`사진 ${r.photos.saved}장`);
  if (!bits.length) return;
  await pushNote({ title: "빅솔론 상품을 맞췄어요", body: bits.join(" · "), url: "/excel", tag: "goods-sync" });
}
