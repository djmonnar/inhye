/**
 * 빅솔론에 바로 올리기 (2026-12-06 사장님 결정) — 계산만 (요청·DB 없음, 시험하기 쉬움).
 *
 * 앱에서 고친 상품(‘반영 필요’)을 대량등록 엑셀과 **똑같은 줄**로 만들어 관리자 사이트의
 * ‘상품 일괄 등록’과 같은 두 단계(엑셀 읽기 → 저장)로 올려요. 여기서는:
 *   planUpload    올릴 줄 만들기 + 빅솔론 지금 값과 비교(바뀌는 칸) + 못 올리는 까닭
 *   checkParsed   빅솔론이 엑셀을 우리가 보낸 대로 읽었는지 한 칸씩 확인 (다르면 그 줄은 안 올려요)
 *   toApplyRows   저장 요청 줄 — 관리자 사이트 화면 코드와 똑같은 모양
 *   verifyUpload  올린 뒤 다시 받은 엑셀로 확인 + 올리지 않은 상품이 바뀌지 않았는지
 *
 * 지키는 것:
 * - 앱에서 비어 있는 칸(바코드·외국어 이름·설명·상품단가)은 빅솔론 값을 그대로 둬요 (지우지 않아요).
 * - 재고 사용이 꺼진 상품은 재고 수량을 건드리지 않아요.
 * - 코드가 없는 상품은 바코드 → 이름으로 빅솔론 상품을 찾아 그 상품을 고쳐요 (같은 상품이 둘 생기지 않게).
 */

import { kioskRow, type ParsedSheet, type UnitPriceMode } from "./excel";
import { num, parseNum, won } from "./format";
import type { KioskUploadRow, Product } from "./types";

/** 한 번에 올릴 수 있는 상품 수 (빅솔론 저장이 오래 걸리지 않게) */
export const UPLOAD_MAX = 100;

/** 양식 칸 번호 (KIOSK_COLUMNS 순서) */
const COL = { code: 0, name: 1, category: 2, price: 3, used: 4, track: 5, qty: 6, barcode: 7, unit: 8 } as const;
const LABELS = [
  "상품 코드", "이름", "분류", "판매가", "판매", "재고 사용", "재고 수량", "바코드", "상품단가",
  "영어 이름", "중국어 이름", "일본어 이름", "설명", "영어 설명", "중국어 설명", "일본어 설명",
];
const FIELDS = [
  "kiosk_code", "name", "category", "sale_price", "is_active", "kiosk_track_stock", "stock_qty", "barcode", "cost_price",
  "name_en", "name_zh", "name_ja", "description", "description_en", "description_zh", "description_ja",
] as const;
/** 빅솔론이 엑셀을 읽어 돌려주는 줄의 칸 이름 (양식 칸 번호 순서) */
const PARSED_KEYS = [
  "code", "name", "categoryName", "sellingPrice", "isUsed", "isStockManaged", "stockQty", "barcode", "unitCost",
  "nameEn", "nameZh", "nameJa", "description", "descriptionEn", "descriptionZh", "descriptionJa",
] as const;
const NUM_COLS = new Set<number>([COL.price, COL.qty, COL.unit]);
const YN_COLS = new Set<number>([COL.used, COL.track]);
/** 앱에서 비어 있으면 빅솔론 값을 그대로 두는 칸 */
const KEEP_COLS = [COL.barcode, 9, 10, 11, 12, 13, 14, 15];

const tidy = (s: string) => s.normalize("NFC").replace(/\s+/g, " ").trim();
const yes = (v: string) => /^(y|yes|o|true|1|사용|예|판매)$/i.test(v.trim());
const numOf = (v: string) => (v.trim() ? parseNum(v) : 0);
const text = (v: unknown) => (typeof v === "string" ? v : typeof v === "number" ? String(v) : "");

function sameCell(col: number, a: string, b: string): boolean {
  if (NUM_COLS.has(col)) return numOf(a) === numOf(b);
  if (YN_COLS.has(col)) return yes(a) === yes(b);
  return tidy(a) === tidy(b);
}

function show(col: number, v: string): string {
  if (col === COL.price || col === COL.unit) return v.trim() ? won(numOf(v)) : "없음";
  if (col === COL.qty) return `${num(numOf(v))}개`;
  if (col === COL.used) return yes(v) ? "판매 중" : "판매 안 함";
  if (col === COL.track) return yes(v) ? "사용" : "안 씀";
  const t = tidy(v);
  return t ? (t.length > 40 ? `${t.slice(0, 40)}…` : t) : "없음";
}

/** 글자 → 짧은 표시 (보안용이 아니라 ‘미리 확인한 값 그대로인지’ 맞춰 보는 용) */
function hash(s: string): string {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < s.length; i++) {
    const ch = s.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}

/** 빅솔론 상품정보 엑셀(지금 값)을 찾기 쉽게 */
export interface KioskSnapshot {
  /** 한 줄 = 16칸 (KIOSK_COLUMNS 순서) */
  rows: string[][];
  byCode: Map<string, string[]>;
  byBarcode: Map<string, string[][]>;
  byName: Map<string, string[][]>;
}

export function snapshotOf(sheet: ParsedSheet): KioskSnapshot {
  const snap: KioskSnapshot = { rows: [], byCode: new Map(), byBarcode: new Map(), byName: new Map() };
  const push = (m: Map<string, string[][]>, k: string, r: string[]) => {
    if (k) m.set(k, [...(m.get(k) ?? []), r]);
  };
  for (const { values } of sheet.rows) {
    const cells = FIELDS.map((f) => values[f] ?? "");
    snap.rows.push(cells);
    const code = cells[COL.code].trim();
    if (code) snap.byCode.set(code, cells);
    push(snap.byBarcode, tidy(cells[COL.barcode]), cells);
    push(snap.byName, tidy(cells[COL.name]), cells);
  }
  return snap;
}

export interface UploadPlanRow extends KioskUploadRow {
  product: Product;
  /** 올릴 줄 (16칸) — 못 올리는 줄도 비교용으로 */
  cells: string[];
  /** 빅솔론 지금 값 (새 상품이면 null) */
  before: string[] | null;
}

/**
 * 올릴 줄 만들기. targets = 올리려는 상품, all = 앱 상품 전체(코드가 겹치는지 볼 때),
 * categories = 빅솔론 분류 이름(없으면 분류 확인은 건너뜀).
 */
export function planUpload(
  targets: Product[],
  all: Pick<Product, "id" | "name" | "kiosk_code">[],
  snap: KioskSnapshot,
  categories: string[] | null,
  unitPrice: UnitPriceMode,
): UploadPlanRow[] {
  const ownerOfCode = new Map<string, Pick<Product, "id" | "name">>();
  for (const p of all) if (p.kiosk_code?.trim()) ownerOfCode.set(p.kiosk_code.trim(), p);
  const usedCodes = new Set<string>();

  return targets.map((p) => {
    const cells = kioskRow(p, unitPrice);
    const row: UploadPlanRow = { id: p.id, name: p.name, status: "error", code: null, changes: [], sig: "", product: p, cells, before: null };
    const fail = (why: string): UploadPlanRow => ({ ...row, status: "error", why, sig: hash(JSON.stringify([cells, row.before, why])) });

    if (!tidy(cells[COL.name])) return fail("상품 이름이 비어 있어요");
    if (!Number.isInteger(p.sale_price) || p.sale_price < 0) return fail("판매가가 이상해요");

    // 1) 빅솔론의 어느 상품인지
    let before: string[] | null = null;
    let code = cells[COL.code].trim();
    if (code) {
      before = snap.byCode.get(code) ?? null;
      if (!before) return fail(`빅솔론에 상품 코드 ${code}가 없어요. 빅솔론에서 지워진 상품인지 확인해 주세요.`);
    } else {
      const bc = tidy(cells[COL.barcode]);
      const byBc = bc ? (snap.byBarcode.get(bc) ?? []) : [];
      const byNm = snap.byName.get(tidy(cells[COL.name])) ?? [];
      const found = byBc.length ? byBc : byNm;
      if (found.length > 1) {
        return fail(`빅솔론에 같은 ${byBc.length ? "바코드" : "이름"} 상품이 ${found.length}개 있어요. 앱 상품에 빅솔론 상품 코드를 적어 주세요.`);
      }
      if (found.length === 1) {
        before = found[0];
        code = before[COL.code].trim();
        if (!code) return fail("빅솔론 상품에 코드가 없어요. 빅솔론에서 확인해 주세요.");
        const owner = ownerOfCode.get(code);
        if (owner && owner.id !== p.id) return fail(`빅솔론의 같은 ${byBc.length ? "바코드" : "이름"} 상품(코드 ${code})은 앱의 ‘${owner.name}’이에요. 겹치는 상품을 정리해 주세요.`);
        cells[COL.code] = code;
        row.note = `빅솔론에 같은 ${byBc.length ? "바코드" : "이름"} 상품(코드 ${code})이 있어서 그 상품을 고쳐요`;
      }
    }
    row.before = before;
    row.code = code || null;
    if (code) {
      if (usedCodes.has(code)) return fail(`앱의 다른 상품과 같은 빅솔론 상품(코드 ${code})을 가리켜요`);
      usedCodes.add(code);
    }

    // 2) 앱에서 비어 있는 칸은 빅솔론 값 그대로
    if (before) {
      for (const c of KEEP_COLS) if (!cells[c].trim() && before[c].trim()) cells[c] = before[c];
      if (!cells[COL.unit].trim() || numOf(cells[COL.unit]) === 0) cells[COL.unit] = before[COL.unit];
    } else if (numOf(cells[COL.unit]) === 0) {
      cells[COL.unit] = "";
    }
    // 재고 사용이 꺼져 있으면 재고 수량은 건드리지 않아요
    if (!yes(cells[COL.track])) cells[COL.qty] = before ? before[COL.qty] || "0" : "0";

    // 3) 바코드가 빅솔론의 다른 상품과 겹치는지
    const bc = tidy(cells[COL.barcode]);
    if (bc) {
      const clash = (snap.byBarcode.get(bc) ?? []).find((r) => r !== before);
      if (clash) return fail(`바코드가 빅솔론의 ‘${tidy(clash[COL.name])}’ 상품과 겹쳐요`);
    }

    // 4) 분류 — 빅솔론에 있는 이름과 글자까지 같아야 해요
    if (categories) {
      const want = tidy(cells[COL.category]);
      const exact = categories.find((c) => c === cells[COL.category]) ?? categories.find((c) => tidy(c) === want);
      if (!exact) return fail(`빅솔론에 ‘${want}’ 분류가 없어요. 빅솔론에서 분류를 먼저 만들거나 앱에서 분류를 바꿔 주세요.`);
      cells[COL.category] = exact;
    }

    // 5) 바뀌는 칸
    if (before) {
      for (let c = 1; c < cells.length; c++) {
        if (sameCell(c, before[c], cells[c])) continue;
        row.changes.push({ label: LABELS[c], from: show(c, before[c]), to: show(c, cells[c]) });
      }
    } else {
      row.note = `${tidy(cells[COL.category])} · ${won(p.sale_price)}`;
    }
    row.status = before ? (row.changes.length ? "modify" : "same") : "create";
    row.sig = hash(JSON.stringify([cells, before]));
    return row;
  });
}

/** 빅솔론 답 모양이 예상과 다를 때 — 아무것도 올리지 않아요 */
export class KioskShapeError extends Error {}

/**
 * 빅솔론이 엑셀을 우리가 보낸 대로 읽었는지 확인해요 (줄 순서 = 보낸 순서).
 * 다르게 읽은 줄·빅솔론이 오류라고 한 줄은 status를 error로 바꿔요. 모양 자체가 다르면 던져요.
 */
export function checkParsed(rows: UploadPlanRow[], parsed: Record<string, unknown>[]): void {
  if (parsed.length !== rows.length) {
    throw new KioskShapeError(`빅솔론이 엑셀을 ${parsed.length}줄로 읽었어요 (보낸 건 ${rows.length}줄). 올리지 않았어요 — 개발 쪽에서 확인이 필요해요.`);
  }
  rows.forEach((row, i) => {
    const e = parsed[i];
    if (!e || typeof e !== "object" || typeof e.name !== "string" || !Array.isArray(e.errorReasons)) {
      const keys = e && typeof e === "object" ? Object.keys(e).slice(0, 20).join(",") : typeof e;
      throw new KioskShapeError(`빅솔론이 엑셀을 읽은 결과 모양이 예상과 달라요 (${keys}). 올리지 않았어요 — 개발 쪽에서 확인이 필요해요.`);
    }
    const reasons = (e.errorReasons as unknown[]).map((r) => text(r)).filter(Boolean);
    if (reasons.length) {
      row.status = "error";
      row.why = `빅솔론: ${reasons.join(", ").slice(0, 160)}`;
      return;
    }
    const odd: string[] = [];
    for (let c = 0; c < PARSED_KEYS.length; c++) {
      // 재고 사용이 꺼진 줄의 재고 수량은 빅솔론이 어떻게 읽든 상관없어요 (안 쓰는 값)
      if (c === COL.qty && !yes(row.cells[COL.track])) continue;
      const got = e[PARSED_KEYS[c]];
      const want = row.cells[c];
      let ok: boolean;
      if (YN_COLS.has(c)) {
        // 저장할 때 "Y"만 켬으로 보내요 — 켜야 하는 칸은 꼭 "Y"로 읽혔어야 해요
        ok = yes(want) ? got === "Y" : got === "N" || got == null || got === "";
      } else if (NUM_COLS.has(c)) {
        const n = got == null || got === "" ? 0 : Number(got);
        ok = Number.isFinite(n) && n === numOf(want);
      } else {
        ok = tidy(text(got)) === tidy(want);
      }
      if (!ok) odd.push(LABELS[c]);
    }
    if (odd.length) {
      row.status = "error";
      row.why = `빅솔론이 이 줄을 다르게 읽었어요 (${odd.join(", ")}). 올리지 않아요.`;
    }
  });
}

/**
 * 저장 요청 줄 — 관리자 사이트 ‘상품 일괄 등록’ 화면이 보내는 것과 같은 모양.
 * (읽은 값을 그대로 넘기고, 분류 번호·상태·켬/끔만 화면 코드와 똑같이 바꿔요.)
 */
export function toApplyRows(
  parsed: Record<string, unknown>[],
  categories: { categoryId: number; categoryName: string }[],
  now = Date.now(),
): Record<string, unknown>[] {
  return parsed.map((e, i) => {
    const cat = categories.find((c) => c.categoryName === e.categoryName);
    if (!cat) throw new KioskShapeError(`빅솔론 분류 ‘${text(e.categoryName)}’의 번호를 찾지 못했어요. 올리지 않았어요.`);
    const code = e.code == null || e.code === "" ? null : e.code;
    return {
      id: -(now + i),
      errorReasons: "",
      categoryId: cat.categoryId,
      status: code ? "MODIFY" : "CREATE",
      code,
      name: e.name,
      unitCost: e.unitCost,
      sellingPrice: e.sellingPrice,
      barcode: e.barcode,
      nameEn: e.nameEn,
      nameZh: e.nameZh,
      nameJa: e.nameJa,
      description: e.description,
      descriptionEn: e.descriptionEn,
      descriptionZh: e.descriptionZh,
      descriptionJa: e.descriptionJa,
      isUsed: e.isUsed === "Y",
      stockQty: e.stockQty ?? 0,
      isStockManaged: e.isStockManaged === "Y",
    };
  });
}

export interface UploadVerdict {
  /** 빅솔론에 올린 값 그대로 들어간 줄 (code = 빅솔론 상품 코드) */
  ok: { row: UploadPlanRow; code: string; created: boolean }[];
  bad: { row: UploadPlanRow; why: string }[];
  /** 올리지 않았는데 바뀐 것 (사람이 읽을 말) */
  collateral: string[];
}

/** 올린 뒤 다시 받은 엑셀(after)로 확인해요 */
export function verifyUpload(sent: UploadPlanRow[], before: KioskSnapshot, after: KioskSnapshot): UploadVerdict {
  const out: UploadVerdict = { ok: [], bad: [], collateral: [] };
  const fresh = after.rows.filter((r) => r[COL.code].trim() && !before.byCode.has(r[COL.code].trim()));
  const claimed = new Set<string[]>();
  const sentCodes = new Set<string>();

  for (const row of sent) {
    const code = row.cells[COL.code].trim();
    let got: string[] | null = null;
    if (code) {
      sentCodes.add(code);
      got = after.byCode.get(code) ?? null;
      if (!got) {
        out.bad.push({ row, why: "올린 뒤 빅솔론에서 이 상품을 찾지 못했어요" });
        continue;
      }
    } else {
      const bc = tidy(row.cells[COL.barcode]);
      const nm = tidy(row.cells[COL.name]);
      const cand = fresh.filter((r) => !claimed.has(r) && (bc ? tidy(r[COL.barcode]) === bc : tidy(r[COL.name]) === nm));
      if (cand.length !== 1) {
        out.bad.push({ row, why: cand.length ? "빅솔론에 같은 상품이 여러 개 생겼어요 — 빅솔론에서 확인해 주세요" : "빅솔론에 새 상품이 안 생겼어요" });
        continue;
      }
      got = cand[0];
      claimed.add(got);
    }
    const odd: string[] = [];
    for (let c = 1; c < row.cells.length; c++) {
      if (c === COL.qty && !yes(row.cells[COL.track])) continue;
      if (!sameCell(c, got[c], row.cells[c])) odd.push(LABELS[c]);
    }
    if (odd.length) out.bad.push({ row, why: `올렸는데 빅솔론 값이 달라요 (${odd.join(", ")})` });
    else out.ok.push({ row, code: got[COL.code].trim(), created: !code });
  }

  // 올리지 않은 상품이 그대로인지
  const changed: string[] = [];
  const gone: string[] = [];
  for (const [code, b] of before.byCode) {
    if (sentCodes.has(code)) continue;
    const a = after.byCode.get(code);
    if (!a) gone.push(tidy(b[COL.name]) || code);
    else if (b.some((v, c) => c > 0 && !sameCell(c, v, a[c]))) changed.push(tidy(b[COL.name]) || code);
  }
  const list = (names: string[]) => `${names.slice(0, 5).join(", ")}${names.length > 5 ? ` 외 ${names.length - 5}개` : ""}`;
  if (changed.length) out.collateral.push(`올리지 않은 상품 ${changed.length}개의 빅솔론 값이 바뀌었어요: ${list(changed)}`);
  if (gone.length) out.collateral.push(`빅솔론에서 상품 ${gone.length}개가 사라졌어요: ${list(gone)}`);
  const extra = fresh.filter((r) => !claimed.has(r));
  if (extra.length) out.collateral.push(`올린 것 말고 빅솔론에 새 상품 ${extra.length}개가 생겼어요: ${list(extra.map((r) => tidy(r[COL.name])))}`);
  return out;
}
