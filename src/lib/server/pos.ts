import { adminClient } from "./admin";
import { AUTO_TAG, needsKioskSync } from "../format";
import { pickStockDrops, type StockDrop } from "../salesAlert";
import { fetchBixolonDay, PosNotReady, type PosSaleLine } from "./bixolon";

export interface PosSyncResult {
  fetched: number;
  inserted: number;
  matched: number;
  applied: number;
  unmatched: number;
  days: string[];
  linked?: number;
  created?: number;
  /** 빅솔론에서 바뀐 판매가·이름을 앱에도 맞춘 상품 수 */
  followed?: number;
}

/** DB 오류를 사장님이 할 일이 보이는 문장으로 바꿔요. */
function dbError(error: { message: string; code?: string }): Error {
  if (error.code === "PGRST205" || error.code === "PGRST202" || error.code === "42P01" || error.code === "42883") {
    return new Error("Supabase에 매출 표가 아직 없어요. 설정 화면(/setup)에서 ‘앱에서 바로 실행’을 눌러 DB를 업데이트해 주세요.");
  }
  return new Error(error.message);
}

function chunk<T>(arr: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
  return out;
}

/** 한국 날짜 YYYY-MM-DD */
export function kstDay(d: Date): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Seoul", year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
}

function daysBetween(from: string, to: string): string[] {
  const out: string[] = [];
  const d = new Date(`${from}T00:00:00Z`);
  const end = new Date(`${to}T00:00:00Z`);
  while (d <= end && out.length < 31) {
    out.push(d.toISOString().slice(0, 10));
    d.setUTCDate(d.getUTCDate() + 1);
  }
  return out;
}

export interface IngestOpts {
  /**
   * 조용히 — 재고가 실제로 바뀌었을 때만 실행 기록을 남겨요 (10분마다 자동 확인이 기록을 가득 채우지 않게).
   * 실패는 던지기만 해요 (부른 쪽이 따로 적어요).
   */
  quiet?: boolean;
  /**
   * 영수증으로 ‘그날 결제가 하나도 없다’는 걸 확인한 날 — 빅솔론 합계가 빈 목록으로 와도 믿고 그날 판매를 0으로 돌려요.
   * (확인 못 한 날의 빈 응답은 잠깐의 오류일 수 있어서 건드리지 않아요.)
   */
  noSaleDays?: Set<string>;
}

/**
 * 받아 온 날인데 이번 응답에서 사라진 상품 = 전부 취소·반품된 판매 → 수량 0으로 (apply_pos_sales가 재고를 되돌려요).
 * 빅솔론 합계는 팔린 상품만 줘서, 하나 팔고 취소하면 그 줄이 통째로 없어져요.
 */
async function zeroMissing(db: ReturnType<typeof adminClient>, source: string, lines: PosSaleLine[], days: string[], noSaleDays?: Set<string>) {
  const got = new Set(lines.map((l) => l.external_id));
  const daysWithLines = new Set(lines.map((l) => l.external_id.split(":")[1]));
  let zeroed = 0;
  for (const day of days) {
    if (!daysWithLines.has(day) && !noSaleDays?.has(day)) continue;
    const { data, error } = await db
      .from("pos_sales")
      .select("id, external_id")
      .eq("source", source)
      .like("external_id", `goods:${day}:%`)
      .neq("qty", 0);
    if (error) throw dbError(error);
    const gone = (data ?? []).filter((r) => !got.has(r.external_id as string)).map((r) => r.id as string);
    for (const part of chunk(gone, 200)) {
      const { error: e } = await db.from("pos_sales").update({ qty: 0, amount: 0 }).in("id", part);
      if (e) throw dbError(e);
      zeroed += part.length;
    }
  }
  return zeroed;
}

/**
 * 판매 행을 저장(같은 external_id면 수량·금액 갱신)하고 상품 연결 + 재고 차감까지 해요.
 * 실행 기록도 남겨요.
 */
export async function ingestPosSales(source: string, lines: PosSaleLine[], days: string[], opts: IngestOpts = {}): Promise<PosSyncResult> {
  const db = adminClient();
  const range = {
    source,
    range_from: `${days[0]}T00:00:00+09:00`,
    range_to: `${days[days.length - 1]}T00:00:00+09:00`,
  };
  const started = new Date().toISOString();
  const { data: run } = opts.quiet ? { data: null } : await db.from("pos_sync_runs").insert(range).select("id").single();
  try {
    let inserted = 0;
    for (const part of chunk(lines, 500)) {
      const { data, error } = await db
        .from("pos_sales")
        .upsert(
          part.map((l) => ({ ...l, source })),
          { onConflict: "source,external_id" },
        )
        .select("id");
      if (error) throw dbError(error);
      inserted += data?.length ?? 0;
    }
    await zeroMissing(db, source, lines, days, opts.noSaleDays);
    const { data: applied, error } = await db.rpc("apply_pos_sales");
    if (error) throw dbError(error);
    const a = (applied ?? {}) as { matched?: number; applied?: number; unmatched?: number };
    const result = {
      fetched: lines.length,
      inserted,
      matched: a.matched ?? 0,
      applied: a.applied ?? 0,
      unmatched: a.unmatched ?? 0,
    };
    const { matched: _matched, ...counts } = result;
    void _matched;
    if (run) {
      await db.from("pos_sync_runs").update({ ok: true, finished_at: new Date().toISOString(), ...counts }).eq("id", run.id);
    } else if (opts.quiet && result.applied > 0) {
      await db.from("pos_sync_runs").insert({ ...range, started_at: started, ok: true, finished_at: new Date().toISOString(), ...counts });
    }
    return { ...result, days };
  } catch (e) {
    if (run) {
      await db
        .from("pos_sync_runs")
        .update({ ok: false, finished_at: new Date().toISOString(), error: e instanceof Error ? e.message : String(e) })
        .eq("id", run.id);
    }
    throw e;
  }
}

/** 시작 날짜로 고를 수 있는 가장 이른 날 (오늘 포함 31일) */
export function earliestSyncDay(today = kstDay(new Date())): string {
  const d = new Date(`${today}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - 30);
  return d.toISOString().slice(0, 10);
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * 마지막으로 성공한 날의 전날부터 오늘까지 하루씩 받아와요 (늦게 들어온 판매·반품 반영).
 * 처음이면 오늘부터 — 연동을 켠 날 이전 판매로 재고가 빠지지 않게요.
 * `from`(YYYY-MM-DD)을 주면 그날부터 받아요 — 재고를 센 날부터 빠짐없이 빼고 싶을 때.
 * 이미 반영한 날을 다시 받아도 차이만 반영돼서 안전해요.
 */
export async function syncBixolon(from?: string): Promise<PosSyncResult> {
  const db = adminClient();
  const today = kstDay(new Date());
  if (from !== undefined) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || from > today || from < earliestSyncDay(today)) {
      throw new PosBadRequest("시작 날짜는 오늘부터 30일 전까지 고를 수 있어요.");
    }
    const days = daysBetween(from, today);
    return ingestWithLinks(await fetchDays(days), days);
  }
  const { data: last } = await db
    .from("pos_sync_runs")
    .select("range_to")
    .eq("source", "bixolon")
    .eq("ok", true)
    .order("started_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  let start = today;
  if (last?.range_to) {
    const prev = new Date(last.range_to);
    prev.setUTCDate(prev.getUTCDate() - 1);
    start = kstDay(prev) < today ? kstDay(prev) : today;
  }
  const days = daysBetween(start, today);
  return ingestWithLinks(await fetchDays(days), days);
}

/**
 * 재고를 빼기 시작한 날 = 첫 가져오기 때 고른 날 (없으면 null — 아직 한 번도 안 가져옴).
 * 자동 확인은 이날보다 앞선 날을 다시 받지 않아요 (재고를 세기 전 판매가 빠지면 안 되니까요).
 */
export async function stockStartDay(): Promise<string | null> {
  const { data, error } = await adminClient()
    .from("pos_sync_runs")
    .select("range_from")
    .eq("source", "bixolon")
    .eq("ok", true)
    .not("range_from", "is", null)
    .order("range_from", { ascending: true })
    .limit(1)
    .maybeSingle();
  if (error) throw dbError(error);
  return data?.range_from ? kstDay(new Date(data.range_from as string)) : null;
}

/** 마지막으로 성공한 가져오기가 닿은 날 (없으면 null) — 자동 차감을 켤 때 그날부터 어제까지 빠진 날을 메워요 */
export async function lastSyncedDay(): Promise<string | null> {
  const { data, error } = await adminClient()
    .from("pos_sync_runs")
    .select("range_to")
    .eq("source", "bixolon")
    .eq("ok", true)
    .not("range_to", "is", null)
    .order("range_to", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw dbError(error);
  return data?.range_to ? kstDay(new Date(data.range_to as string)) : null;
}

/** from부터 to 전날까지 (최대 31일) */
export function daysUntil(from: string, to: string): string[] {
  return daysBetween(from, to).filter((d) => d < to);
}

/** 자동 확인(10분마다)용 — 고른 날만 다시 받아 재고에 반영해요. 재고가 바뀌었을 때만 실행 기록을 남겨요 */
export async function syncBixolonDays(days: string[], noSaleDays?: Set<string>): Promise<PosSyncResult> {
  const list = [...new Set(days)].sort();
  return ingestWithLinks(await fetchDays(list), list, { quiet: true, noSaleDays });
}

/** 지금까지 가장 최근 빅솔론 판매 이동 기록 시각 (DB 시각 그대로 — 서버 시계와 달라도 괜찮게 이걸 기준으로 삼아요) */
export async function lastSaleMoveAt(): Promise<string | null> {
  const { data, error } = await adminClient()
    .from("stock_moves")
    .select("created_at")
    .eq("kind", "sale")
    .eq("created_by_name", "빅솔론")
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw dbError(error);
  return (data?.created_at as string | undefined) ?? null;
}

/** after(없으면 처음부터) 뒤에 빅솔론 판매로 재고가 빠져서 ‘임박’·‘품절’로 넘어간 상품 (재고 알림용) */
export async function stockDropsSince(after: string | null): Promise<StockDrop[]> {
  const db = adminClient();
  let q = db.from("stock_moves").select("product_id, qty").eq("kind", "sale").eq("created_by_name", "빅솔론");
  if (after) q = q.gt("created_at", after);
  const { data: moves, error } = await q.limit(5000);
  if (error) throw dbError(error);
  const change = new Map<string, number>();
  for (const m of moves ?? []) change.set(m.product_id as string, (change.get(m.product_id as string) ?? 0) + (m.qty as number));
  const ids = [...change.keys()];
  if (!ids.length) return [];
  const rows: { name: string; stock_qty: number; safety_stock: number; is_active: boolean; change: number }[] = [];
  for (const part of chunk(ids, 200)) {
    const { data, error: e } = await db.from("products").select("id, name, stock_qty, safety_stock, is_active").in("id", part);
    if (e) throw dbError(e);
    for (const p of data ?? []) {
      rows.push({
        name: p.name as string,
        stock_qty: p.stock_qty as number,
        safety_stock: (p.safety_stock as number) ?? 0,
        is_active: p.is_active as boolean,
        change: change.get(p.id as string) ?? 0,
      });
    }
  }
  return pickStockDrops(rows);
}

/**
 * 이름으로 코드를 먼저 이어 붙이고, 그래도 앱에 없는 빅솔론 상품은 자동 등록한 뒤 저장해요
 * (붙이기·등록이 실패해도 저장은 해요). 그래야 판매가 바로 그 상품 재고에 반영돼요.
 */
async function ingestWithLinks(lines: PosSaleLine[], days: string[], opts: IngestOpts = {}): Promise<PosSyncResult> {
  const linked = await linkCodesByName(lines.map((l) => ({ code: l.product_code, name: l.product_name }))).catch(() => 0);
  const created = await registerUnknownGoods(goodsInfoOf(lines)).catch(() => 0);
  const followed = await followBixolonChanges(lines).catch(() => 0);
  return { ...(await ingestPosSales("bixolon", lines, days, opts)), linked, created, followed };
}

const tidyName = (s: string) => s.normalize("NFC").replace(/\s+/g, " ").trim();

/**
 * 빅솔론에서 판매가·이름을 바꾼 상품이 팔리면 앱도 따라 바꿔요 (2026-12-05, 공식 매출 API만 써요).
 * - 빅솔론 상품 코드로 찾은 앱 상품만. 한 번도 안 팔린 상품은 안 보여요 → 전체는 매일 아침 상품 목록 자동 맞추기(goods-sync.ts).
 * - 앱에서 고치고 아직 빅솔론에 안 올린 상품(‘반영 필요’)은 건드리지 않아요 (앱 값이 더 새것).
 * - 분류는 안 바꿔요: 매출 응답의 분류 이름(`인형 B`)이 상품 목록 엑셀(`B 인형`)과 모양이 달라서 (bixolon.md).
 * - 판매가는 빅솔론의 `sellingPrice`만 믿어요 (금액÷수량은 할인이 섞여서 안 써요). 여러 날이면 가장 최근 날 값으로.
 * - 바꾼 값은 빅솔론에서 온 거라 ‘반영 필요’가 되지 않게 반영 시각도 같이 맞춰요.
 * 바꾼 상품 수를 돌려줘요.
 */
export async function followBixolonChanges(lines: PosSaleLine[]): Promise<number> {
  const latest = new Map<string, { at: string; name: string; price: number | null }>();
  for (const l of lines) {
    if (!l.product_code) continue;
    const raw = (l.raw ?? {}) as { sellingPrice?: unknown };
    const price = typeof raw.sellingPrice === "number" && Number.isFinite(raw.sellingPrice) ? Math.round(raw.sellingPrice) : null;
    const prev = latest.get(l.product_code);
    if (!prev || l.sold_at >= prev.at) latest.set(l.product_code, { at: l.sold_at, name: tidyName(l.product_name), price });
  }
  if (!latest.size) return 0;

  const db = adminClient();
  const { data, error } = await db
    .from("products")
    .select("id, kiosk_code, name, sale_price, kiosk_changed_at, kiosk_synced_at")
    .in("kiosk_code", [...latest.keys()]);
  if (error) throw dbError(error);

  let changed = 0;
  for (const p of data ?? []) {
    const bx = latest.get(p.kiosk_code as string);
    if (!bx || needsKioskSync(p)) continue;
    const patch: { name?: string; sale_price?: number } = {};
    if (bx.name && bx.name !== tidyName(p.name as string)) patch.name = bx.name.slice(0, 200);
    if (bx.price != null && bx.price > 0 && bx.price !== p.sale_price) patch.sale_price = bx.price;
    if (!Object.keys(patch).length) continue;
    // 읽은 뒤 누가 앱에서 고쳤으면(kiosk_changed_at이 달라짐) 덮지 않아요
    const { data: upd, error: e1 } = await db
      .from("products")
      .update(patch)
      .eq("id", p.id)
      .eq("kiosk_changed_at", p.kiosk_changed_at)
      .select("kiosk_changed_at")
      .maybeSingle();
    if (e1) throw dbError(e1);
    if (!upd) continue;
    // 트리거가 kiosk_changed_at을 지금으로 바꿨어요 → 반영 시각을 똑같이 맞춰 ‘반영 필요’가 안 되게
    const { error: e2 } = await db.from("products").update({ kiosk_synced_at: upd.kiosk_changed_at }).eq("id", p.id);
    if (e2) throw dbError(e2);
    changed++;
  }
  return changed;
}

/** 빅솔론 판매 한 줄에서 상품 정보(분류·판매가·단가)를 꺼내요 */
export interface GoodsInfo {
  code: string | null;
  name: string;
  category?: string | null;
  price?: number | null;
  cost?: number | null;
}

export function goodsInfoOf(lines: PosSaleLine[]): GoodsInfo[] {
  return lines.map((l) => {
    const raw = (l.raw ?? {}) as { categoryName?: unknown; sellingPrice?: unknown; unitCost?: unknown };
    const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);
    return {
      code: l.product_code,
      name: l.product_name,
      category: typeof raw.categoryName === "string" ? raw.categoryName : null,
      price: num(raw.sellingPrice) ?? (l.qty > 0 ? Math.round(l.amount / l.qty) : null),
      cost: num(raw.unitCost),
    };
  });
}

/**
 * 상품 등록은 빅솔론에서만 해요(키오스크·리더기는 빅솔론 상품만 알아요).
 * 빅솔론 판매에 나왔는데 앱에 없는 상품(코드로도, 이름으로도 못 찾음)은 앱에 자동으로 만들어요:
 * 이름·분류·판매가·상품 코드는 빅솔론 그대로, ‘빅솔론 반영 필요’ 표시 없이. 구매처·원가·사진은 앱에서 더해요.
 */
export async function registerUnknownGoods(items: GoodsInfo[]): Promise<number> {
  const byCode = new Map<string, GoodsInfo>();
  for (const it of items) if (it.code && it.name.trim() && !byCode.has(it.code)) byCode.set(it.code, it);
  if (!byCode.size) return 0;
  const db = adminClient();
  const { data: taken, error } = await db.from("products").select("kiosk_code").in("kiosk_code", [...byCode.keys()]);
  if (error) throw dbError(error);
  for (const t of taken ?? []) byCode.delete(t.kiosk_code as string);
  if (!byCode.size) return 0;
  // 빅솔론에서 온 그대로라 ‘반영 필요’가 아니에요 (바뀐 때 = 반영한 때)
  const now = new Date().toISOString();
  const rows = [...byCode.values()].map((g) => ({
    name: g.name.trim().slice(0, 200),
    category: (g.category ?? "").trim() || "기타",
    sale_price: Math.max(0, Math.round(g.price ?? 0)),
    cost_price: Math.max(0, Math.round(g.cost ?? 0)),
    kiosk_code: g.code,
    is_active: true,
    tags: [AUTO_TAG],
    memo: "빅솔론 판매에서 자동 등록 — 구매처·원가·바코드를 채워 주세요",
    kiosk_changed_at: now,
    kiosk_synced_at: now,
  }));
  const { data, error: e2 } = await db.from("products").insert(rows).select("id");
  if (e2) throw dbError(e2);
  return data?.length ?? 0;
}

/** 하루씩 차례로 받아요. 빅솔론 방화벽(WAF)에 걸리지 않게 사이에 조금 쉬어요. */
async function fetchDays(days: string[]): Promise<PosSaleLine[]> {
  const lines: PosSaleLine[] = [];
  for (const [i, day] of days.entries()) {
    if (i > 0) await sleep(300);
    lines.push(...(await fetchBixolonDay(day)));
  }
  return lines;
}

export class PosBadRequest extends Error {}

const normName = (s: string) => s.normalize("NFC").replace(/\s+/g, " ").trim().toLowerCase();

/**
 * 빅솔론 상품 코드가 앱에 없을 때, 이름이 똑같은 앱 상품(코드 없음)이 딱 하나면 그 상품에 코드를 붙여요.
 * - 같은 이름의 앱 상품이 여러 개거나, 빅솔론에 같은 이름이 여러 코드로 있으면 헷갈리니 건너뛰어요.
 * - 코드는 빅솔론에서 온 거라 ‘빅솔론 반영 필요’ 표시는 붙기 전 상태 그대로 둬요.
 * 붙인 개수를 돌려줘요.
 */
export async function linkCodesByName(items: { code: string | null; name: string }[]): Promise<number> {
  const byName = new Map<string, Set<string>>();
  for (const it of items) {
    if (!it.code || !it.name.trim()) continue;
    const key = normName(it.name);
    byName.set(key, (byName.get(key) ?? new Set()).add(it.code));
  }
  if (!byName.size) return 0;
  const db = adminClient();
  const codes = [...new Set([...byName.values()].flatMap((s) => [...s]))];
  const { data: taken, error: e1 } = await db.from("products").select("kiosk_code").in("kiosk_code", codes);
  if (e1) throw dbError(e1);
  const takenCodes = new Set((taken ?? []).map((t) => t.kiosk_code as string));
  const { data: free, error: e2 } = await db
    .from("products")
    .select("id, name, kiosk_changed_at, kiosk_synced_at")
    .is("kiosk_code", null);
  if (e2) throw dbError(e2);
  const candidates = new Map<string, { id: string; kiosk_changed_at: string; kiosk_synced_at: string | null }[]>();
  for (const p of free ?? []) {
    const key = normName(p.name as string);
    candidates.set(key, [...(candidates.get(key) ?? []), p as { id: string; kiosk_changed_at: string; kiosk_synced_at: string | null }]);
  }
  let linked = 0;
  for (const [key, codeSet] of byName) {
    if (codeSet.size !== 1) continue;
    const code = [...codeSet][0];
    const match = candidates.get(key);
    if (takenCodes.has(code) || !match || match.length !== 1) continue;
    const p = match[0];
    const wasClean = Boolean(p.kiosk_synced_at && p.kiosk_changed_at <= p.kiosk_synced_at);
    const { data: upd, error } = await db
      .from("products")
      .update({ kiosk_code: code })
      .eq("id", p.id)
      .is("kiosk_code", null)
      .select("kiosk_changed_at")
      .maybeSingle();
    if (error || !upd) continue;
    // 코드 변경으로 붙은 ‘반영 필요’ 표시를 원래대로 (원래 깨끗했던 상품만)
    if (wasClean) await db.from("products").update({ kiosk_synced_at: upd.kiosk_changed_at }).eq("id", p.id);
    linked++;
  }
  return linked;
}

export { PosNotReady };
