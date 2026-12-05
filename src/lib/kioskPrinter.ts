/**
 * 빅솔론 프린터 상태 (2026-12-06 사장님 결정) — 계산만 (요청·DB 없음, 시험하기 쉬움).
 *
 * 매일 아침 상품 맞추기와 같은 로그인으로 한 번 읽어요(bixolon-admin.ts printerStatus).
 * 읽은 목록은 pos_sync_runs(source = 'bixolon-printer')의 error 칸에 JSON으로 적어 둬요 — 표를 새로 만들지 않으려고요.
 *   fetched = 프린터 수, unmatched = 가서 봐야 하는 프린터 수.
 */

export interface KioskPrinter {
  name: string;
  model: string;
  device: string;
  /** NORMAL · COVER_OPEN · PAPER_EMPTY · PAPER_NEAR_END · OFFLINE · ERROR (그 밖의 값은 그대로) */
  status: string;
  /** 이 상태가 된 시각 (빅솔론이 준 그대로) */
  since: string | null;
}

const LABEL: Record<string, string> = {
  NORMAL: "정상",
  COVER_OPEN: "덮개 열림",
  PAPER_EMPTY: "용지 없음",
  PAPER_NEAR_END: "용지 부족",
  OFFLINE: "꺼짐·연결 끊김",
  ERROR: "오류",
};

export const printerLabel = (status: string) => LABEL[status] ?? status;

/** 사람이 가서 봐야 하는 상태. 꺼짐(OFFLINE)은 밤·점검 때 흔해서 화면에만 보여 주고 알리진 않아요 */
export const needsCare = (status: string) => ["COVER_OPEN", "PAPER_EMPTY", "PAPER_NEAR_END", "ERROR"].includes(status);

const clip = (s: string, n: number) => (s.length > n ? s.slice(0, n) : s);

/** 기록(error 칸)에 적을 글 — 900자 안에 들어가게 */
export function encodePrinters(list: KioskPrinter[]): string {
  const rows = list.slice(0, 12).map((p) => ({
    n: clip(p.name, 30),
    m: clip(p.model, 20),
    d: clip(p.device, 20),
    s: clip(p.status, 20),
    t: p.since ? clip(p.since, 25) : null,
  }));
  let text = JSON.stringify({ v: 1, printers: rows });
  while (text.length > 900 && rows.length > 1) {
    rows.pop();
    text = JSON.stringify({ v: 1, printers: rows });
  }
  return text;
}

/** 기록에서 프린터 목록 읽기. 목록이 아니면(실패한 기록의 안내 글 등) null */
export function decodePrinters(text: string | null | undefined): KioskPrinter[] | null {
  if (!text || !text.startsWith("{")) return null;
  try {
    const o = JSON.parse(text) as { printers?: unknown };
    if (!Array.isArray(o.printers)) return null;
    return (o.printers as Record<string, unknown>[]).map((r) => ({
      name: typeof r.n === "string" ? r.n : "프린터",
      model: typeof r.m === "string" ? r.m : "",
      device: typeof r.d === "string" ? r.d : "",
      status: typeof r.s === "string" ? r.s : "UNKNOWN",
      since: typeof r.t === "string" ? r.t : null,
    }));
  } catch {
    return null;
  }
}

const keyOf = (p: KioskPrinter) => `${p.name}|${p.device}`;

/**
 * 알릴 프린터 고르기 — 가서 봐야 하는 상태로 **바뀐** 프린터만(어제도 같은 상태였으면 다시 안 알려요).
 * 용지 없음은 영수증이 안 나오니까 고칠 때까지 매일 알려요.
 */
export function pickPrinterAlerts(prev: KioskPrinter[] | null, now: KioskPrinter[]): KioskPrinter[] {
  const before = new Map((prev ?? []).map((p) => [keyOf(p), p.status]));
  return now.filter((p) => needsCare(p.status) && (p.status === "PAPER_EMPTY" || before.get(keyOf(p)) !== p.status));
}

/** “영수증 프린터 용지 부족 · 주방 프린터 덮개 열림” */
export function printerLine(list: KioskPrinter[]): string {
  return list.map((p) => `${p.name} ${printerLabel(p.status)}`).join(" · ");
}

/** 화면 한 줄 요약 — “정상 2대” / “용지 부족: 영수증 프린터 · 정상 1대” */
export function printerSummary(list: KioskPrinter[]): string {
  if (!list.length) return "빅솔론 원격 관리에 등록된 프린터가 없어요";
  const care = list.filter((p) => needsCare(p.status));
  const off = list.filter((p) => p.status === "OFFLINE");
  const fine = list.filter((p) => p.status === "NORMAL");
  const other = list.filter((p) => !needsCare(p.status) && p.status !== "OFFLINE" && p.status !== "NORMAL");
  return [
    care.length ? printerLine(care) : "",
    off.length ? `꺼짐 ${off.length}대` : "",
    other.length ? printerLine(other) : "",
    fine.length ? `정상 ${fine.length}대` : "",
  ]
    .filter(Boolean)
    .join(" · ");
}
