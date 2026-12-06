import { randomBytes, timingSafeEqual } from "node:crypto";
import webpush from "web-push";
import { buildClosing, CLOSING_DEFAULT_HOUR, closingStock, closingTarget, validClosingHour, type ClosingMessage } from "../closing";
import { cancelAlertText, cancelDays, isSale, pickCancels, pickNewSales, salesAlertText, salesTotal, stockAlertText } from "../salesAlert";
import type { AlertStatus, AutoStockStatus, ClosingSent, PosReceipt } from "../types";
import { adminClient } from "./admin";
import { bixolonStatus, fetchBixolonReceipts } from "./bixolon";
import { appUrl, kakaoConfigured, loadTokens, sendMemo } from "./kakao";
import { shiftDay } from "../day";
import { daysUntil, earliestSyncDay, kstDay, lastSaleMoveAt, lastSyncedDay, stockDropsSince, stockStartDay, syncBixolonDays } from "./pos";

/**
 * 매출 알림 (스키마 v15, 2026-12-04)
 * - Supabase pg_cron이 10분마다 /api/cron/sales 를 불러요 (열쇠 = sales_alert_state.token).
 * - 빅솔론 오늘 영수증에서 처음 보는 결제를 골라 웹 푸시(아이폰은 홈 화면 앱) + (선택) 카톡 ‘나에게 보내기’.
 * - 푸시 열쇠(VAPID)·cron 열쇠는 처음 켤 때 서버가 만들어 이 표에만 둬요 (Vercel 환경변수 설정 없음, 표는 서버만 읽어요).
 *
 * 스키마 v21 (2026-12-05) — 같은 10분 확인에 두 가지를 얹어요:
 * - 취소·반품 알림: 영수증이 VOID·RETURNED로 바뀌면 한 번 알려요. 하루 한 번은 지난 7일도 살펴요(며칠 뒤에 한 반품).
 * - 재고 자동 차감(auto_stock): 새 결제·취소가 보이면 다음 확인 두 번(약 10분·20분 뒤)에 그날 판매 합계를 받아 재고에 반영해요.
 *   빅솔론 합계는 판매 후 최대 10분 늦게 잡혀서 바로 받지 않아요. 재고가 임박·품절로 넘어가면 알려요.
 *   매출 알림이 꺼져 있어도 자동 차감이 켜져 있으면 확인은 돌아요 (알림만 안 보내요).
 *
 * 스키마 v22 (2026-12-06) — 하루 마감 요약(closing_on): 고른 시각이 되면 같은 확인이 받은 그날 영수증으로
 *   매출·많이 팔린 것·재고·다음 날 주문을 카톡 한 통 + 폰 알림으로 보내요(카톡 ‘나에게 보내기’는 알림이 안 떠서 같이 — 카톡이 없으면 폰 알림만).
 *   하루에 한 번만 시도해요.
 *   빅솔론은 지난주 같은 요일 하루치를 한 번 더 받을 뿐이에요. 다른 알림이 다 꺼져 있으면 그 시각에만 확인이 돌아요.
 */

interface StateRow {
  id: number;
  enabled: boolean;
  kakao: boolean;
  token: string | null;
  app_url: string | null;
  vapid_public: string | null;
  vapid_private: string | null;
  day: string | null;
  seen: string[] | null;
  baseline_done: boolean;
  last_check_at: string | null;
  last_alert_at: string | null;
  last_error: string | null;
  // ---- 스키마 v21 (없으면 undefined — 그때는 예전처럼 새 결제만 알려요)
  auto_stock?: boolean;
  /** 남은 재고 반영 횟수 (새 결제·취소를 보면 2) */
  stock_pending?: number;
  /** 오늘 말고도 다시 받을 날 (취소·반품이 있던 날, 자정 넘긴 어제) */
  stock_days?: string[] | null;
  /** 이미 알린(본) 취소·반품 영수증 — null이면 아직 한 번도 안 훑음 */
  cancel_seen?: string[] | null;
  /** 지난 7일 취소를 마지막으로 살펴본 날 */
  sweep_day?: string | null;
  last_stock_at?: string | null;
  last_stock_error?: string | null;
  // ---- 스키마 v22: 하루 마감 요약 (없으면 undefined — 화면이 ‘DB 업데이트 필요’를 알려요)
  closing_on?: boolean;
  /** 보낼 한국 시각 (0~5시면 방금 끝난 어제 것) */
  closing_hour?: number;
  /** 마지막으로 보낸(시도한) 날 — 같은 날 것을 두 번 보내지 않아요 */
  closing_day?: string | null;
  closing_at?: string | null;
  closing_error?: string | null;
}

const hasV21 = (s: StateRow | null): s is StateRow => Boolean(s && "auto_stock" in s);
const hasV22 = (s: StateRow | null): s is StateRow => Boolean(s && "closing_on" in s);
/** 며칠 지나서 한 취소·반품을 찾으려고 하루 한 번 살펴보는 날 수 */
const SWEEP_DAYS = 7;
/** 새 결제·취소를 본 뒤 재고를 반영하는 횟수 — 다음 확인(약 10분 뒤)과 그다음(약 20분 뒤) */
const STOCK_PASSES = 2;

export class AlertNotReady extends Error {}

const NEEDS_V15 = "DB 업데이트가 필요해요. 설정 화면(/setup)에서 ‘앱에서 바로 실행’을 눌러 주세요.";
/** 빅솔론은 너무 자주 부르면 막아요 — pg_cron은 10분마다지만, 혹시 겹쳐도 8분 안엔 다시 안 불러요 */
const MIN_GAP_MS = 8 * 60_000;

const sb = () => adminClient();

export async function loadAlertState(): Promise<StateRow | null> {
  const { data, error } = await sb().from("sales_alert_state").select("*").eq("id", 1).maybeSingle();
  if (error) {
    if (["PGRST205", "42P01", "PGRST204", "42703"].includes(error.code)) throw new AlertNotReady(NEEDS_V15);
    throw new Error(error.message);
  }
  return (data as StateRow | null) ?? null;
}

async function patchState(patch: Partial<StateRow>) {
  const { error } = await sb()
    .from("sales_alert_state")
    .upsert({ id: 1, ...patch, updated_at: new Date().toISOString() });
  if (error) throw new Error(error.message);
}

/** 열쇠들이 없으면 만들고, 앱 주소를 맞춰요 */
export async function ensureAlertState(origin?: string): Promise<StateRow> {
  const s = await loadAlertState();
  const patch: Partial<StateRow> = {};
  if (!s?.token) patch.token = randomBytes(24).toString("hex");
  if (!s?.vapid_public || !s?.vapid_private) {
    const k = webpush.generateVAPIDKeys();
    patch.vapid_public = k.publicKey;
    patch.vapid_private = k.privateKey;
  }
  const url = appUrl(origin);
  if (s?.app_url !== url) patch.app_url = url;
  if (!s || Object.keys(patch).length) await patchState(patch);
  return (await loadAlertState()) as StateRow;
}

/** 켜기·끄기 — 다시 켤 땐 꺼져 있던 동안 결제를 한꺼번에 알리지 않게 처음부터 훑어요 */
export async function setSalesAlerts(origin: string, patch: { enabled?: boolean; kakao?: boolean; closing?: boolean; closingHour?: number }) {
  const s = await ensureAlertState(origin);
  const next: Partial<StateRow> = {};
  if (typeof patch.kakao === "boolean") next.kakao = patch.kakao;
  if (typeof patch.closing === "boolean" || patch.closingHour !== undefined) {
    if (!hasV22(s)) throw new AlertNotReady(NEEDS_V22);
    if (typeof patch.closing === "boolean") next.closing_on = patch.closing;
    if (patch.closingHour !== undefined) {
      if (!validClosingHour(patch.closingHour)) throw new Error("0시부터 23시 사이로 골라 주세요.");
      next.closing_hour = patch.closingHour;
    }
  }
  if (typeof patch.enabled === "boolean") {
    next.enabled = patch.enabled;
    if (patch.enabled && !s.enabled) {
      next.last_error = null;
      // 자동 재고 차감 때문에 확인이 계속 돌고 있었으면 ‘본 것’이 최신이라 그대로 이어요
      if (!(hasV21(s) && s.auto_stock)) {
        next.baseline_done = false;
        next.last_check_at = null;
        if (hasV21(s)) next.cancel_seen = null;
      }
    }
  }
  if (Object.keys(next).length) await patchState(next);
}

export async function alertStatus(userId: string, origin: string): Promise<AlertStatus> {
  const s = await ensureAlertState(origin);
  const mine = await sb().from("push_subscriptions").select("id", { count: "exact", head: true }).eq("user_id", userId);
  const all = await sb().from("push_subscriptions").select("id", { count: "exact", head: true });
  const kakaoConnected = Boolean(await loadTokens().catch(() => null));
  return {
    ready: true,
    enabled: s.enabled,
    kakao: s.kakao,
    kakaoConnected,
    vapidPublicKey: s.vapid_public,
    myDevices: mine.count ?? 0,
    allDevices: all.count ?? 0,
    bixolon: bixolonStatus().apiKey,
    lastCheckAt: s.last_check_at,
    lastAlertAt: s.last_alert_at,
    lastError: s.last_error,
    closing: hasV22(s)
      ? {
          on: s.closing_on === true,
          hour: validClosingHour(s.closing_hour) ? s.closing_hour : CLOSING_DEFAULT_HOUR,
          lastDay: s.closing_day ?? null,
          lastAt: s.closing_at ?? null,
          lastError: s.closing_error ?? null,
        }
      : null,
  };
}

export async function saveSubscription(userId: string, sub: { endpoint?: string; keys?: { p256dh?: string; auth?: string } }, device: string) {
  if (!sub.endpoint || !sub.keys?.p256dh || !sub.keys?.auth || !/^https:\/\//.test(sub.endpoint)) throw new Error("알림 구독 정보가 올바르지 않아요.");
  const { error } = await sb()
    .from("push_subscriptions")
    .upsert(
      { user_id: userId, endpoint: sub.endpoint, p256dh: sub.keys.p256dh, auth: sub.keys.auth, device: device.slice(0, 60), last_ok_at: new Date().toISOString() },
      { onConflict: "endpoint" },
    );
  if (error) throw new Error(error.message);
}

export async function removeSubscription(userId: string, endpoint: string) {
  await sb().from("push_subscriptions").delete().eq("user_id", userId).eq("endpoint", endpoint);
}

interface PushPayload {
  title: string;
  body: string;
  url: string;
  tag?: string;
}

/** 웹 푸시 보내기 — userId를 주면 그 사람 기기만. 없어진 구독(404·410)은 지워요 */
export async function sendPush(payload: PushPayload, userId?: string): Promise<{ sent: number; failed: number; removed: number }> {
  const s = await loadAlertState();
  const out = { sent: 0, failed: 0, removed: 0 };
  if (!s?.vapid_public || !s.vapid_private) return out;
  let q = sb().from("push_subscriptions").select("id, endpoint, p256dh, auth");
  if (userId) q = q.eq("user_id", userId);
  const { data: subs } = await q;
  const subject = s.app_url?.startsWith("https://") ? s.app_url : "https://inhye.vercel.app";
  for (const row of (subs ?? []) as { id: string; endpoint: string; p256dh: string; auth: string }[]) {
    try {
      await webpush.sendNotification({ endpoint: row.endpoint, keys: { p256dh: row.p256dh, auth: row.auth } }, JSON.stringify(payload), {
        TTL: 6 * 3600,
        urgency: "high",
        vapidDetails: { subject, publicKey: s.vapid_public, privateKey: s.vapid_private },
      });
      out.sent += 1;
      await sb().from("push_subscriptions").update({ last_ok_at: new Date().toISOString() }).eq("id", row.id);
    } catch (e) {
      const code = (e as { statusCode?: number }).statusCode;
      if (code === 404 || code === 410) {
        await sb().from("push_subscriptions").delete().eq("id", row.id);
        out.removed += 1;
      } else out.failed += 1;
    }
  }
  return out;
}

/** cron 열쇠 확인 — sales_alert_state.token 또는 Vercel CRON_SECRET */
export async function cronAuthorized(req: Request): Promise<boolean> {
  const got = req.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ?? "";
  if (!got) return false;
  const same = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));
  const secret = (process.env.CRON_SECRET ?? "").trim();
  if (secret && same(got, secret)) return true;
  const s = await loadAlertState().catch(() => null);
  return Boolean(s?.token && same(got, s.token));
}

export type PollResult =
  | { skipped: "off" | "too-soon" | "no-bixolon" }
  | {
      checked: number;
      fresh: number;
      cancels?: number;
      push?: { sent: number; failed: number; removed: number };
      kakao?: boolean;
      /** 재고 자동 차감 — 이번에 반영했으면 바뀐 줄 수, 실패했으면 이유 */
      stock?: { applied: number; days: number; drops: number } | { error: string };
      /** 하루 마감 요약 — 이번 확인에서 보냈으면 (via = 글 전체가 간 곳, pushed = 폰 알림을 받은 기기 수) */
      closing?: { sent: boolean; via?: "kakao" | "push"; pushed?: number; error?: string };
      error?: string;
    };

/** 푸시 + (켜져 있으면) 카톡 */
async function notify(s: StateRow, msg: { title: string; body: string }, path: string, button: string) {
  const push = await sendPush({ ...msg, url: path });
  let kakao: boolean | undefined;
  if (s.kakao) {
    kakao = await sendMemo(`${msg.title}\n${msg.body}`, `${s.app_url ?? appUrl()}${path}`, button)
      .then(() => true)
      .catch(() => false);
  }
  return { push, kakao };
}

/** 새 결제·취소·반품을 알리고, 켜져 있으면 재고도 맞춰요 (pg_cron이 10분마다) */
export async function pollSales(now = new Date()): Promise<PollResult> {
  const s = await loadAlertState();
  const v21 = hasV21(s);
  const autoStock = v21 && s.auto_stock === true;
  // 하루 마감 요약 — 고른 시각이 됐고 그날 것을 아직 안 보냈으면 이번 확인에 얹어요
  const closing = hasV22(s) && s.closing_on === true ? closingTarget(now, validClosingHour(s.closing_hour) ? s.closing_hour : CLOSING_DEFAULT_HOUR) : null;
  const closingDay = closing?.due && s?.closing_day !== closing.day ? closing.day : null;
  if (!s || (!s.enabled && !autoStock && !closingDay)) return { skipped: "off" };
  if (s.last_check_at && now.getTime() - new Date(s.last_check_at).getTime() < MIN_GAP_MS) return { skipped: "too-soon" };
  if (!bixolonStatus().apiKey) {
    await patchState({ last_check_at: now.toISOString(), last_error: "Vercel 환경변수에 BIXOLON_API_KEY가 없어요." });
    return { skipped: "no-bixolon" };
  }
  // 먼저 ‘확인함’을 적어 둬요 — 혹시 두 번 불려도 빅솔론을 연달아 부르지 않게
  await patchState({ last_check_at: now.toISOString() });

  // 마감 요약만 켜져 있을 땐 새 결제·취소를 살필 일이 없어요 → 요약에 쓸 것만 받아요 (‘본 결제’ 기록도 안 건드려요)
  if (!s.enabled && !autoStock) {
    return { checked: 0, fresh: 0, closing: closingDay ? await runClosing(s, closingDay, now, {}, false) : undefined };
  }

  const today = kstDay(now);
  try {
    const todays = (await fetchBixolonReceipts(today)).receipts;
    const rolled = Boolean(s.baseline_done && s.day && s.day !== today);
    const prev = rolled && s.day ? (await fetchBixolonReceipts(s.day)).receipts : undefined;
    const { fresh, next } = pickNewSales({ day: s.day, seen: s.seen ?? [], baselineDone: s.baseline_done }, today, todays, prev);
    const patch: Partial<StateRow> = { day: next.day, seen: next.seen, baseline_done: true, last_error: null };

    // 취소·반품 — 오늘(+자정 넘긴 어제) 영수증, 하루 한 번은 지난 7일도
    let cancels: PosReceipt[] = [];
    if (v21) {
      const seen = s.cancel_seen ?? null;
      const pool = [...todays, ...(prev ?? [])];
      let swept = true;
      if (seen === null || s.sweep_day !== today) {
        try {
          pool.push(...(await fetchBixolonReceipts(shiftDay(today, -SWEEP_DAYS), shiftDay(today, -1))).receipts);
          patch.sweep_day = today;
        } catch {
          swept = false; // 다음 확인 때 다시
        }
      }
      // 처음인데 지난 7일을 못 봤으면 미뤄요 (나중에 예전 취소가 한꺼번에 울리지 않게)
      if (seen !== null || swept) {
        const c = pickCancels(seen, pool);
        cancels = c.fresh;
        patch.cancel_seen = c.next;
      }
    }

    // 재고 자동 차감 예약 — 지금 본 결제·취소는 빅솔론 합계에 아직 없을 수 있어서 다음 확인 때 받아요
    const due = autoStock && (s.stock_pending ?? 0) > 0;
    const triggered = autoStock && (fresh.length > 0 || cancels.length > 0 || rolled);
    const queued = new Set<string>(autoStock ? (s.stock_days ?? []) : []);
    /** 이번 확인에서 새로 생긴 ‘다시 받을 날’ — 합계가 아직 안 따라왔을 수 있어 다음 확인까지 남겨 둬요 */
    const added: string[] = [];
    if (autoStock) {
      // 자정을 넘겼으면 마지막으로 본 날부터 어제까지 (확인이 며칠 끊겼어도 그 사이 판매를 빠뜨리지 않게)
      if (rolled && s.day) added.push(...daysUntil(s.day > earliestSyncDay(today) ? s.day : earliestSyncDay(today), today));
      added.push(...cancelDays(cancels));
      for (const d of added) queued.add(d);
      patch.stock_days = [...queued];
      if (triggered) patch.stock_pending = STOCK_PASSES;
    }
    await patchState(patch);

    const out: Extract<PollResult, { checked: number }> = { checked: todays.length, fresh: fresh.length };
    if (cancels.length) out.cancels = cancels.length;

    if (s.enabled && fresh.length) {
      const sent = await notify(s, salesAlertText(fresh, salesTotal(todays)), "/sales/receipts", "매출 보기");
      out.push = sent.push;
      out.kakao = sent.kakao;
      await patchState({ last_alert_at: now.toISOString() });
    }
    if (s.enabled && cancels.length) {
      const sent = await notify(s, cancelAlertText(cancels, autoStock), "/sales/receipts", "영수증 보기").catch(() => null);
      if (sent && !out.push) out.push = sent.push;
      await patchState({ last_alert_at: now.toISOString() });
    }

    if (due) {
      try {
        const start = await stockStartDay();
        if (!start) throw new Error("재고를 뺄 첫 날이 아직 없어요. 매출 화면에서 재고를 센 날을 골라 먼저 가져와 주세요.");
        const from = start > earliestSyncDay(today) ? start : earliestSyncDay(today);
        const days = [...new Set([today, ...queued])].filter((d) => d >= from && d <= today);
        // 영수증으로 ‘결제가 하나도 없는 날’을 확인한 날만, 빈 합계를 믿고 0으로 돌려요
        const noSale = new Set<string>();
        if (!todays.some(isSale)) noSale.add(today);
        if (prev && s.day && !prev.some(isSale)) noSale.add(s.day);
        const before = await lastSaleMoveAt();
        const r = await syncBixolonDays(days.length ? days : [today], noSale);
        const left = triggered ? STOCK_PASSES : Math.max(0, (s.stock_pending ?? 0) - 1);
        await patchState({
          stock_pending: left,
          // 전부터 기다리던 날은 방금 받았어요 → 새로 생긴 날만 남겨요 (바쁜 날 같은 날을 계속 다시 받지 않게)
          stock_days: triggered ? [...new Set(added)] : left > 0 ? [...queued] : [],
          last_stock_at: new Date().toISOString(),
          last_stock_error: null,
        });
        let drops = 0;
        if (r.applied > 0 && s.enabled) {
          const list = await stockDropsSince(before).catch(() => []);
          drops = list.length;
          if (drops) await notify(s, stockAlertText(list), "/reorder", "발주 목록 보기").catch(() => null);
        }
        out.stock = { applied: r.applied, days: days.length, drops };
      } catch (e) {
        const message = e instanceof Error ? e.message : "재고에 반영하지 못했어요.";
        await patchState({ last_stock_error: message.slice(0, 300) }).catch(() => {});
        out.stock = { error: message };
      }
    }

    if (closingDay) {
      const known: Record<string, PosReceipt[]> = { [today]: todays };
      if (prev && s.day) known[s.day] = prev;
      out.closing = await runClosing(s, closingDay, now, known, autoStock);
    }
    return out;
  } catch (e) {
    const message = e instanceof Error ? e.message : "빅솔론에서 받아오지 못했어요.";
    await patchState({ last_error: message.slice(0, 300) }).catch(() => {});
    return { checked: 0, fresh: 0, error: message };
  }
}

const NEEDS_V21 = "DB 업데이트(v21)가 필요해요. 설정 화면(/setup)에서 ‘앱에서 바로 실행’을 눌러 주세요.";
const NEEDS_V22 = "DB 업데이트(v22)가 필요해요. 설정 화면(/setup)에서 ‘앱에서 바로 실행’을 눌러 주세요.";

// ---------------------------------------------------------------------------
// 하루 마감 요약 (스키마 v22, 2026-12-06)
// ---------------------------------------------------------------------------

/**
 * 그날 마감 요약 글을 만들어요. known = 이번 확인에서 이미 받은 날의 영수증 (또 받지 않게).
 * 빅솔론은 지난주 같은 요일 하루치만 한 번 더 불러요 — 못 받아도 요약은 보내요(비교 줄만 빠져요).
 */
async function closingMessage(day: string, now: Date, known: Record<string, PosReceipt[] | undefined>, withStock: boolean): Promise<ClosingMessage> {
  const receipts = known[day] ?? (await fetchBixolonReceipts(day)).receipts;
  const lastWeekTotal = await fetchBixolonReceipts(shiftDay(day, -7))
    .then((r) => salesTotal(r.receipts))
    .catch(() => null);
  // 재고 줄은 자동 차감이 켜져 있을 때만 (안 켜면 재고가 판매를 안 따라가서 숫자가 뜻이 없어요)
  let stock: { out: string[]; low: string[] } | null = null;
  if (withStock) {
    const { data } = await sb().from("products").select("name, stock_qty, safety_stock").eq("is_active", true).or("stock_qty.lte.0,safety_stock.gt.0").limit(5000);
    if (data) stock = closingStock(data as { name: string; stock_qty: number; safety_stock: number }[], receipts);
  }
  const { data: orders } = await sb().from("orders").select("method, due_date, ship_date").eq("status", "open");
  return buildClosing({
    day,
    receipts,
    lastWeekTotal,
    stock,
    orders: (orders ?? []) as { method: string; due_date: string; ship_date: string | null }[],
    nextLabel: day === kstDay(now) ? "내일" : "오늘",
  });
}

/**
 * 카톡 ‘나에게 보내기’ + 폰 알림을 같이. userId를 주면 폰 알림은 그 사람 기기만 (보내 보기).
 * 카톡 ‘나에게 보내기’는 메모용이라 **알림이 안 떠요**(조용히 ‘나와의 채팅’에 쌓여요 — 2026-12-07 첫 자정 요약: 카톡은 갔는데
 * 사장님은 “안 왔어”) → 카톡으로 보냈어도 폰 알림을 같이 울려요. 카톡이 없거나 안 되면 폰 알림만. 둘 다 못 보냈을 때만 던져요.
 * via = 글 전체가 간 곳(카톡이 됐으면 kakao), pushed = 폰 알림을 받은 기기 수.
 * 누르면 그날 매출 화면이 열려요 (자정에 보내면 ‘오늘’은 이미 다음 날이라 날짜를 붙여요).
 */
async function deliverClosing(s: StateRow, msg: ClosingMessage, day: string, userId?: string): Promise<{ via: "kakao" | "push"; pushed: number; note?: string }> {
  const path = `/sales?day=${day}`;
  const alert = { title: msg.title, body: msg.body, url: path, tag: "closing" };
  /** 카톡으로 못 보낸 까닭 (연결돼 있는데 실패했을 때만) */
  let why: string | undefined;
  if (kakaoConfigured() && (await loadTokens().catch(() => null))) {
    try {
      await sendMemo(msg.text, `${s.app_url ?? appUrl()}${path}`, "매출 보기");
      // 카톡은 이미 갔으니 폰 알림이 안 돼도 보낸 거예요
      const push = await sendPush(alert, userId).catch((e) => {
        console.warn("[push] 마감 요약 폰 알림을 못 보냈어요:", e instanceof Error ? e.message : e);
        return null;
      });
      return { via: "kakao", pushed: push?.sent ?? 0 };
    } catch (e) {
      why = e instanceof Error ? e.message : "카카오톡 연결을 확인해 주세요.";
      console.warn("[kakao] 마감 요약을 카톡으로 못 보냈어요:", why);
    }
  }
  const push = await sendPush(alert, userId);
  if (!push.sent) {
    throw new Error(
      why ? `카톡으로 못 보냈고 알림 받는 폰도 없어요 — ${why}` : "카카오톡이 연결돼 있지 않고 알림 받는 폰도 없어요. 주문 화면에서 카카오톡을 연결해 주세요.",
    );
  }
  return { via: "push", pushed: push.sent, note: why ? `카톡으로 못 보내서 폰 알림으로 보냈어요 — ${why}` : undefined };
}

/**
 * 정한 시각의 마감 요약.
 * - 그날 영수증을 못 받았으면(빅솔론이 잠깐 안 될 때) 적어만 두고 다음 확인(10분 뒤) 때 다시 해요 — 확인 한 번에 한 번뿐이라 더 자주 부르진 않아요.
 * - 글은 만들었는데 보낼 곳이 없으면 그날은 그만해요 (10분마다 빅솔론을 또 부르지 않게). 까닭은 화면에 보여요.
 */
async function runClosing(s: StateRow, day: string, now: Date, known: Record<string, PosReceipt[]>, withStock: boolean) {
  let msg: ClosingMessage;
  try {
    msg = await closingMessage(day, now, known, withStock);
  } catch (e) {
    const message = e instanceof Error ? e.message : "빅솔론에서 받아오지 못했어요.";
    await patchState({ closing_error: message.slice(0, 300) }).catch(() => {});
    return { sent: false, error: message };
  }
  try {
    const r = await deliverClosing(s, msg, day);
    await patchState({ closing_day: day, closing_at: new Date().toISOString(), closing_error: r.note?.slice(0, 300) ?? null });
    return { sent: true, via: r.via, pushed: r.pushed };
  } catch (e) {
    const message = e instanceof Error ? e.message : "마감 요약을 보내지 못했어요.";
    await patchState({ closing_day: day, closing_error: message.slice(0, 300) }).catch(() => {});
    return { sent: false, error: message };
  }
}

const closingTestCache = new Map<string, { at: number; msg: ClosingMessage }>();

/** ‘지금 보내 보기’ (관리자) — 오늘 지금까지로 만든 요약을 바로 보내요. 정한 시각의 요약과는 따로예요 */
export async function sendClosingNow(origin: string, userId: string): Promise<ClosingSent> {
  const s = await ensureAlertState(origin);
  if (!hasV22(s)) throw new AlertNotReady(NEEDS_V22);
  if (!bixolonStatus().apiKey) throw new Error("Vercel 환경변수에 BIXOLON_API_KEY(빅솔론 매장키)를 먼저 넣어 주세요.");
  const now = new Date();
  const day = kstDay(now);
  // 연달아 눌러도 빅솔론은 1분에 한 번만 불러요
  const hit = closingTestCache.get(day);
  const fresh = hit && now.getTime() - hit.at < 60_000 ? hit : { at: now.getTime(), msg: await closingMessage(day, now, {}, hasV21(s) && s.auto_stock === true) };
  closingTestCache.clear();
  closingTestCache.set(day, fresh);
  const r = await deliverClosing(s, fresh.msg, day, userId);
  return { via: r.via, pushed: r.pushed, text: fresh.msg.text, note: r.note };
}

/** 재고 자동 차감 상태 (매출 화면) */
export async function autoStockStatus(): Promise<AutoStockStatus> {
  const s = await loadAlertState().catch((e) => {
    if (e instanceof AlertNotReady) return null;
    throw e;
  });
  if (!hasV21(s)) return { ready: false, on: false, checkedAt: null, lastAt: null, lastError: null };
  return {
    ready: true,
    on: s.auto_stock === true,
    checkedAt: s.last_check_at,
    lastAt: s.last_stock_at ?? null,
    lastError: s.last_stock_error ?? s.last_error ?? null,
  };
}

/**
 * 재고 자동 차감 켜기·끄기 (관리자). 켜려면 ‘이 날부터 가져오기’(첫 가져오기)로 재고를 뺄 첫 날이 정해져 있어야 해요.
 * 켜면 다음 확인(10분 안)에 오늘 판매부터 바로 맞춰요.
 */
export async function setAutoStock(origin: string, on: boolean): Promise<AutoStockStatus> {
  const s = await ensureAlertState(origin);
  if (!hasV21(s)) throw new AlertNotReady(NEEDS_V21);
  if (!on) {
    await patchState({ auto_stock: false, stock_pending: 0, stock_days: [] });
    return autoStockStatus();
  }
  if (!bixolonStatus().apiKey) throw new Error("Vercel 환경변수에 BIXOLON_API_KEY(빅솔론 매장키)를 먼저 넣어 주세요.");
  if (!(await stockStartDay())) throw new Error("먼저 재고를 센 날을 골라 ‘이 날부터 가져오기’를 한 번 해 주세요.");
  // 마지막으로 가져온 날부터 어제까지 빠진 날도 다음 확인 때 같이 받아요 (가져온 뒤 며칠 지나서 켜는 경우)
  const today = kstDay(new Date());
  const last = await lastSyncedDay();
  const gap = last && last < today ? daysUntil(last > earliestSyncDay(today) ? last : earliestSyncDay(today), today) : [];
  const next: Partial<StateRow> = { auto_stock: true, stock_pending: 1, stock_days: gap, last_stock_error: null };
  // 매출 알림이 꺼져 있었으면 확인이 안 돌고 있었어요 → ‘본 것’을 처음부터 다시
  if (!s.enabled) Object.assign(next, { baseline_done: false, cancel_seen: null, last_check_at: null, last_error: null });
  await patchState(next);
  return autoStockStatus();
}
