import { randomBytes, timingSafeEqual } from "node:crypto";
import webpush from "web-push";
import { pickNewSales, salesAlertText, salesTotal } from "../salesAlert";
import type { AlertStatus } from "../types";
import { adminClient } from "./admin";
import { bixolonStatus, fetchBixolonReceipts } from "./bixolon";
import { appUrl, loadTokens, sendMemo } from "./kakao";
import { kstDay } from "./pos";

/**
 * 매출 알림 (스키마 v15, 2026-12-04)
 * - Supabase pg_cron이 10분마다 /api/cron/sales 를 불러요 (열쇠 = sales_alert_state.token).
 * - 빅솔론 오늘 영수증에서 처음 보는 결제를 골라 웹 푸시(아이폰은 홈 화면 앱) + (선택) 카톡 ‘나에게 보내기’.
 * - 푸시 열쇠(VAPID)·cron 열쇠는 처음 켤 때 서버가 만들어 이 표에만 둬요 (Vercel 환경변수 설정 없음, 표는 서버만 읽어요).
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
}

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
export async function setSalesAlerts(origin: string, patch: { enabled?: boolean; kakao?: boolean }) {
  const s = await ensureAlertState(origin);
  const next: Partial<StateRow> = {};
  if (typeof patch.kakao === "boolean") next.kakao = patch.kakao;
  if (typeof patch.enabled === "boolean") {
    next.enabled = patch.enabled;
    if (patch.enabled && !s.enabled) {
      next.baseline_done = false;
      next.last_check_at = null;
      next.last_error = null;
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
  | { checked: number; fresh: number; push?: { sent: number; failed: number; removed: number }; kakao?: boolean; error?: string };

/** 새 결제가 있으면 알려요 (pg_cron이 10분마다) */
export async function pollSales(now = new Date()): Promise<PollResult> {
  const s = await loadAlertState();
  if (!s?.enabled) return { skipped: "off" };
  if (s.last_check_at && now.getTime() - new Date(s.last_check_at).getTime() < MIN_GAP_MS) return { skipped: "too-soon" };
  if (!bixolonStatus().apiKey) {
    await patchState({ last_check_at: now.toISOString(), last_error: "Vercel 환경변수에 BIXOLON_API_KEY가 없어요." });
    return { skipped: "no-bixolon" };
  }
  // 먼저 ‘확인함’을 적어 둬요 — 혹시 두 번 불려도 빅솔론을 연달아 부르지 않게
  await patchState({ last_check_at: now.toISOString() });

  const today = kstDay(now);
  try {
    const todays = (await fetchBixolonReceipts(today)).receipts;
    const prev = s.baseline_done && s.day && s.day !== today ? (await fetchBixolonReceipts(s.day)).receipts : undefined;
    const { fresh, next } = pickNewSales({ day: s.day, seen: s.seen ?? [], baselineDone: s.baseline_done }, today, todays, prev);
    await patchState({ day: next.day, seen: next.seen, baseline_done: true, last_error: null });
    if (!fresh.length) return { checked: todays.length, fresh: 0 };

    const msg = salesAlertText(fresh, salesTotal(todays));
    const link = `${s.app_url ?? appUrl()}/sales/receipts`;
    const push = await sendPush({ ...msg, url: "/sales/receipts" });
    let kakao: boolean | undefined;
    if (s.kakao) {
      kakao = await sendMemo(`${msg.title}\n${msg.body}`, link, "매출 보기")
        .then(() => true)
        .catch(() => false);
    }
    await patchState({ last_alert_at: now.toISOString() });
    return { checked: todays.length, fresh: fresh.length, push, kakao };
  } catch (e) {
    const message = e instanceof Error ? e.message : "빅솔론에서 받아오지 못했어요.";
    await patchState({ last_error: message.slice(0, 300) }).catch(() => {});
    return { checked: 0, fresh: 0, error: message };
  }
}
