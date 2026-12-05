/**
 * 빅솔론 프린터 상태 읽기 (2026-12-06 사장님 결정) — 상품 맞추기와 **같은 로그인**으로 요청 한 번.
 * 매일 아침 + ‘지금 맞추기’ 때만 읽어요(더 자주 읽으려면 로그인을 더 자주 해야 해서 따로 정해요).
 * 기록: pos_sync_runs(source = 'bixolon-printer') — fetched=프린터 수, unmatched=가서 봐야 하는 프린터, error=목록(JSON) 또는 못 읽은 까닭.
 */

import { decodePrinters, encodePrinters, needsCare, pickPrinterAlerts, type KioskPrinter } from "../kioskPrinter";
import type { PrinterCheck } from "../types";
import { adminClient } from "./admin";
import { printerStatus, type AdminSession } from "./bixolon-admin";

export const PRINTER_SOURCE = "bixolon-printer";

type Db = ReturnType<typeof adminClient>;

/** 절대 던지지 않아요 — 프린터를 못 읽어도 상품 맞추기·사진은 그대로 */
export async function checkPrinters(s: AdminSession, db: Db = adminClient()): Promise<PrinterCheck> {
  const { data: last } = await db
    .from("pos_sync_runs")
    .select("error")
    .eq("source", PRINTER_SOURCE)
    .eq("ok", true)
    .order("started_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  const prev = decodePrinters((last as { error: string | null } | null)?.error);
  const { data: run } = await db.from("pos_sync_runs").insert({ source: PRINTER_SOURCE }).select("id").single();
  const finish = (patch: Record<string, unknown>) =>
    run ? db.from("pos_sync_runs").update({ finished_at: new Date().toISOString(), ...patch }).eq("id", run.id) : Promise.resolve();

  let printers: KioskPrinter[];
  try {
    printers = await printerStatus(s);
  } catch (e) {
    const msg =
      e instanceof Error && e.name === "TimeoutError"
        ? "빅솔론 답이 너무 늦어서 프린터 상태를 못 읽었어요."
        : e instanceof Error
          ? e.message
          : "프린터 상태를 받지 못했어요.";
    await finish({ ok: false, error: msg.slice(0, 900) });
    return { printers: [], alerts: [], error: msg };
  }
  await finish({
    ok: true,
    fetched: printers.length,
    unmatched: printers.filter((p) => needsCare(p.status)).length,
    error: encodePrinters(printers),
  });
  return { printers, alerts: pickPrinterAlerts(prev, printers) };
}
