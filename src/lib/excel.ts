import type { Cell, Workbook } from "exceljs";
import { actDay } from "./day";
import { FLOWER_LABEL, groupLabel, type OrderSettle, type Settlement } from "./settle";
import { KIND_LABEL } from "./supplierKind";
import { isWebBarcode, needsKioskSync, normalizeBarcode, parseNum } from "./format";
import type { BulkProductRow, Order, Product, Supplier } from "./types";

/**
 * 빅솔론 상품 대량작업(엑셀 업로드) 양식 — 업로드해 주신 엑셀과 같은 열 순서/색/서식.
 * 노란색 = 필수, 주황색 = 선택.
 */
export const KIOSK_COLUMNS = [
  { header: "상품 코드\n(상품 수정시에만 입력)", required: false, width: 24.43 },
  { header: "상품명", required: true, width: 26 },
  { header: "상품 분류명", required: true, width: 14.57 },
  { header: "판매가", required: true, width: 15.29 },
  { header: "사용(Y/N)", required: true, width: 14.29 },
  { header: "재고 사용(Y/N)", required: false, width: 15 },
  { header: "재고 수량", required: false, width: 10.43 },
  { header: "바코드", required: false, width: 16.71 },
  { header: "상품단가", required: false, width: 12 },
  { header: "상품명(영어)", required: false, width: 16 },
  { header: "상품명(중국어)", required: false, width: 16 },
  { header: "상품명(일본어)", required: false, width: 16 },
  { header: "상품 설명", required: false, width: 22 },
  { header: "상품 설명(영어)", required: false, width: 22 },
  { header: "상품 설명(중국어)", required: false, width: 22 },
  { header: "상품 설명(일본어)", required: false, width: 22 },
] as const;

export type UnitPriceMode = "cost" | "price" | "blank";

async function loadExcel() {
  const mod = await import("exceljs");
  return (mod.default ?? mod) as typeof import("exceljs");
}

const yn = (b: boolean) => (b ? "Y" : "N");

/** 대량등록 양식 한 줄(16칸, KIOSK_COLUMNS 순서) — 빈 칸은 "" */
export function kioskRow(p: Product, unitPrice: UnitPriceMode): string[] {
  return [
    p.kiosk_code ?? "",
    p.name,
    p.category || "기타",
    String(p.sale_price),
    yn(p.is_active),
    yn(p.kiosk_track_stock),
    String(p.kiosk_track_stock ? Math.max(p.stock_qty, 0) : 0),
    // 웹 주소(태그 QR)는 바코드가 아니라 빈칸으로 (리더기에서 못 찍어요)
    isWebBarcode(p.barcode) ? "" : (p.barcode ?? ""),
    unitPrice === "cost" ? String(p.cost_price) : unitPrice === "price" ? String(p.sale_price) : "",
    p.name_en ?? "",
    p.name_zh ?? "",
    p.name_ja ?? "",
    p.description ?? "",
    p.description_en ?? "",
    p.description_zh ?? "",
    p.description_ja ?? "",
  ];
}

const thin = { style: "thin" as const, color: { argb: "FF000000" } };
const border = { top: thin, left: thin, bottom: thin, right: thin };
const font = { name: "맑은 고딕", size: 9 };

export async function buildKioskWorkbook(products: Product[], unitPrice: UnitPriceMode): Promise<Blob> {
  return buildKioskSheet(products.map((p) => kioskRow(p, unitPrice)));
}

/** 같은 양식을 이미 만든 줄(16칸)로 — 서버의 ‘빅솔론에 바로 올리기’도 써요 */
export async function buildKioskSheet(rows: string[][]): Promise<Blob> {
  const ExcelJS = await loadExcel();
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("Sheet1");
  ws.columns = KIOSK_COLUMNS.map((c) => ({ width: c.width }));

  const header = ws.addRow(KIOSK_COLUMNS.map((c) => c.header));
  header.height = 24;
  header.eachCell((cell, col) => {
    const def = KIOSK_COLUMNS[col - 1];
    cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: def.required ? "FFFFFF00" : "FFFFC000" } };
    cell.font = font;
    cell.border = border;
    cell.numFmt = "@";
    cell.alignment = { horizontal: "center", vertical: "middle", wrapText: col === 1 };
  });

  for (const cells of rows) {
    // 빈 칸은 진짜 빈 셀로 (양식 원본과 동일)
    const row = ws.addRow(cells.map((v) => (v === "" ? null : v)));
    row.height = 20.1;
    for (let col = 1; col <= KIOSK_COLUMNS.length; col++) {
      const cell = row.getCell(col);
      cell.font = font;
      cell.border = border;
      cell.numFmt = "@";
      cell.alignment = { horizontal: "center", vertical: "middle" };
    }
  }
  return toBlob(wb);
}

const BACKUP_COLUMNS: [string, (p: Product, s: Map<string, Supplier>) => string | number][] = [
  ["상품명", (p) => p.name],
  ["카테고리", (p) => p.category],
  ["바코드", (p) => p.barcode ?? ""],
  ["판매가", (p) => p.sale_price],
  ["원가", (p) => p.cost_price],
  ["재고", (p) => p.stock_qty],
  ["품절알림기준", (p) => p.safety_stock],
  ["구매처", (p, s) => (p.supplier_id ? s.get(p.supplier_id)?.name ?? "" : "")],
  ["구매링크", (p) => p.purchase_url ?? ""],
  ["구매처상품명", (p) => p.supplier_sku ?? ""],
  ["판매중(Y/N)", (p) => yn(p.is_active)],
  ["빅솔론재고사용(Y/N)", (p) => yn(p.kiosk_track_stock)],
  ["빅솔론상품코드", (p) => p.kiosk_code ?? ""],
  ["태그", (p) => p.tags.join(", ")],
  ["메모", (p) => p.memo ?? ""],
  ["상품명(영어)", (p) => p.name_en ?? ""],
  ["상품명(중국어)", (p) => p.name_zh ?? ""],
  ["상품명(일본어)", (p) => p.name_ja ?? ""],
  ["상품 설명", (p) => p.description ?? ""],
  ["상품 설명(영어)", (p) => p.description_en ?? ""],
  ["상품 설명(중국어)", (p) => p.description_zh ?? ""],
  ["상품 설명(일본어)", (p) => p.description_ja ?? ""],
  ["등록일", (p) => p.created_at.slice(0, 10)],
];

export async function buildBackupWorkbook(
  products: Product[],
  suppliers: Supplier[],
  imageUrl: (path: string | null) => string | null,
): Promise<Blob> {
  const ExcelJS = await loadExcel();
  const wb = new ExcelJS.Workbook();
  const supMap = new Map(suppliers.map((s) => [s.id, s]));

  const ws = wb.addWorksheet("상품");
  ws.columns = [...BACKUP_COLUMNS.map(([h]) => ({ header: h, width: Math.max(10, h.length * 2 + 2) })), { header: "사진링크", width: 30 }];
  for (const p of products) {
    const url = imageUrl(p.image_path);
    ws.addRow([...BACKUP_COLUMNS.map(([, get]) => get(p, supMap)), url && !url.startsWith("data:") ? url : ""]);
  }
  styleHeader(ws.getRow(1));
  ws.views = [{ state: "frozen", ySplit: 1 }];

  const ss = wb.addWorksheet("구매처");
  ss.columns = [
    { header: "이름", width: 20 },
    { header: "종류", width: 10 },
    { header: "사이트", width: 30 },
    { header: "담당자", width: 14 },
    { header: "전화", width: 16 },
    { header: "주문조건", width: 24 },
    { header: "메모", width: 30 },
  ];
  for (const s of suppliers) {
    ss.addRow([s.name, KIND_LABEL[s.kind] ?? "기타", s.website ?? "", s.contact ?? "", s.phone ?? "", s.order_note ?? "", s.memo ?? ""]);
  }
  styleHeader(ss.getRow(1));
  return toBlob(wb);
}

/** 정산 엑셀: 요약 + 묶음(A·B·기타)마다 시트 + 꽃다발 주문 시트 */
export async function buildSettleWorkbook(s: Settlement | null, f: OrderSettle | null, start: string, end: string): Promise<Blob> {
  const ExcelJS = await loadExcel();
  const wb = new ExcelJS.Workbook();
  const sum = wb.addWorksheet("요약");
  sum.columns = [
    { header: "묶음", width: 16 },
    { header: "분류", width: 24 },
    { header: "수량·건수", width: 12 },
    { header: "금액", width: 14 },
  ];
  for (const g of s?.groups ?? []) {
    for (const c of g.categories) sum.addRow([groupLabel(g.key), c.name, c.qty, c.amount]);
    const r = sum.addRow([groupLabel(g.key), `${groupLabel(g.key)} 합계`, g.qty, g.amount]);
    r.font = { bold: true };
  }
  if (f) {
    sum.addRow([FLOWER_LABEL, "픽업", f.pickup.count, f.pickup.amount]);
    sum.addRow([FLOWER_LABEL, "배달·택배", f.delivery.count, f.delivery.amount]);
    const r = sum.addRow([FLOWER_LABEL, `꽃다발 주문 합계`, f.count, f.amount]);
    r.font = { bold: true };
  }
  const total = sum.addRow(["", "총합계", "", (s?.amount ?? 0) + (f?.amount ?? 0)]);
  total.font = { bold: true };
  sum.addRow([]);
  sum.addRow(["기간", `${start} ~ ${end}`]);
  sum.addRow(["기준", "키오스크: 빅솔론 상품별 결제 금액(분류명의 A·B로 묶음) / 꽃다발 주문: 완료한 주문 가격(픽업일·출고일 기준)"]);
  if (f?.pending.count) sum.addRow(["참고", `완료 안 한 꽃다발 주문 ${f.pending.count}건 ${f.pending.amount}원은 빠져 있어요`]);
  sum.getColumn(4).numFmt = "#,##0";
  styleHeader(sum.getRow(1));

  for (const g of s?.groups ?? []) {
    const ws = wb.addWorksheet(groupLabel(g.key).replace(/[\\/?*[\]:]/g, " "));
    ws.columns = [
      { header: "분류", width: 22 },
      { header: "상품", width: 30 },
      { header: "상품 코드", width: 12 },
      { header: "수량", width: 10 },
      { header: "금액", width: 14 },
    ];
    for (const c of g.categories) for (const it of c.items) ws.addRow([c.name, it.name, it.code ?? "", it.qty, it.amount]);
    const r = ws.addRow(["합계", "", "", g.qty, g.amount]);
    r.font = { bold: true };
    ws.getColumn(5).numFmt = "#,##0";
    styleHeader(ws.getRow(1));
  }

  if (f) {
    const ws = wb.addWorksheet("꽃다발 주문");
    ws.columns = [
      { header: "날짜", width: 12 },
      { header: "방법", width: 8 },
      { header: "주문한 분", width: 14 },
      { header: "상품", width: 30 },
      { header: "금액", width: 12 },
      { header: "상태", width: 10 },
    ];
    const row = (o: Order, state: string) =>
      ws.addRow([actDay(o), o.method === "delivery" ? "배달·택배" : "픽업", o.customer, o.item, o.price, state]);
    for (const o of [...f.pickup.orders, ...f.delivery.orders]) row(o, "완료");
    const r = ws.addRow(["합계", "", "", "", f.amount, ""]);
    r.font = { bold: true };
    if (f.pending.count) {
      ws.addRow([]);
      ws.addRow(["완료 안 한 주문 (정산에서 빠짐)"]).font = { bold: true };
      for (const o of f.pending.orders) row(o, "진행 중");
    }
    ws.getColumn(5).numFmt = "#,##0";
    styleHeader(ws.getRow(1));
  }
  return toBlob(wb);
}

function styleHeader(row: import("exceljs").Row) {
  row.eachCell((c) => {
    c.font = { bold: true };
    c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFFFE3EB" } };
    c.alignment = { horizontal: "center", vertical: "middle" };
  });
  row.height = 22;
}

async function toBlob(wb: Workbook): Promise<Blob> {
  const buf = await wb.xlsx.writeBuffer();
  return new Blob([buf], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
}

/** 원가표 엑셀 — 1개당 원가·마진·마진율은 엑셀 수식이라 엑셀에서 고쳐도 다시 계산돼요 */
export async function exportCostSheet(
  rows: {
    name: string;
    category: string;
    supplier: string;
    /** 구매처 구분 (온라인·네이버밴드·남도마켓·오프라인·기타) */
    kind: string;
    packCost: number | null;
    packQty: number | null;
    unitCost: number;
    salePrice: number;
  }[],
): Promise<Blob> {
  const ExcelJS = await loadExcel();
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("원가표", { views: [{ state: "frozen", xSplit: 1, ySplit: 1 }] });
  ws.columns = [
    { header: "상품명", key: "name", width: 28 },
    { header: "분류", key: "category", width: 12 },
    { header: "구매처", key: "supplier", width: 14 },
    { header: "구분", key: "kind", width: 10 },
    { header: "세트 원가", key: "pack", width: 11 },
    { header: "개수", key: "qty", width: 7 },
    { header: "1개당 원가", key: "unit", width: 11 },
    { header: "1개당 판매가", key: "sale", width: 12 },
    { header: "마진(1개)", key: "margin", width: 11 },
    { header: "마진율", key: "rate", width: 9 },
  ];
  ws.getRow(1).font = { bold: true };
  ws.autoFilter = { from: "A1", to: "J1" };
  rows.forEach((r, i) => {
    const n = i + 2;
    ws.addRow({
      name: r.name,
      category: r.category,
      supplier: r.supplier,
      kind: r.kind,
      pack: r.packCost ?? null,
      qty: r.packQty ?? (r.packCost ? 1 : null),
      sale: r.salePrice || null,
    });
    // 세트 원가가 있으면 세트 ÷ 개수, 없으면 적힌 1개당 원가
    ws.getCell(`G${n}`).value = r.packCost ? { formula: `ROUND(E${n}/MAX(1,F${n}),0)`, result: r.unitCost } : r.unitCost || null;
    ws.getCell(`I${n}`).value = { formula: `IF(AND(G${n}>0,H${n}>0),H${n}-G${n},"")`, result: r.unitCost && r.salePrice ? r.salePrice - r.unitCost : "" };
    ws.getCell(`J${n}`).value = {
      formula: `IF(AND(G${n}>0,H${n}>0),(H${n}-G${n})/H${n},"")`,
      result: r.unitCost && r.salePrice ? (r.salePrice - r.unitCost) / r.salePrice : "",
    };
  });
  for (const col of ["E", "G", "H", "I"]) ws.getColumn(col).numFmt = "#,##0";
  ws.getColumn("J").numFmt = "0.0%";
  return toBlob(wb);
}

export function download(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

export function stamp(): string {
  const d = new Date();
  return `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, "0")}${String(d.getDate()).padStart(2, "0")}`;
}

/* ------------------------------------------------------------------ import */

type Field =
  | "kiosk_code" | "name" | "category" | "sale_price" | "is_active" | "kiosk_track_stock" | "stock_qty"
  | "barcode" | "cost_price" | "name_en" | "name_zh" | "name_ja" | "description" | "description_en"
  | "description_zh" | "description_ja" | "safety_stock" | "supplier" | "purchase_url" | "supplier_sku"
  | "tags" | "memo";

function fieldFor(header: string): Field | null {
  const h = header.replace(/\s+/g, "").toLowerCase();
  if (!h) return null;
  if (h.startsWith("상품코드") || h === "키오스크코드" || h === "빅솔론상품코드") return "kiosk_code";
  if (h.startsWith("상품명(영") ) return "name_en";
  if (h.startsWith("상품명(중")) return "name_zh";
  if (h.startsWith("상품명(일")) return "name_ja";
  if (h.startsWith("상품설명(영")) return "description_en";
  if (h.startsWith("상품설명(중")) return "description_zh";
  if (h.startsWith("상품설명(일")) return "description_ja";
  if (h === "상품설명" || h === "설명") return "description";
  if (h === "상품명" || h === "이름" || h === "품명") return "name";
  if (h.includes("분류") || h === "카테고리") return "category";
  if (h === "판매가" || h === "판매가격" || h === "가격") return "sale_price";
  if (h.startsWith("재고사용") || h.startsWith("키오스크재고사용") || h.startsWith("빅솔론재고사용")) return "kiosk_track_stock";
  if (h.startsWith("사용") || h.startsWith("판매중")) return "is_active";
  if (h === "재고수량" || h === "재고" || h === "수량") return "stock_qty";
  if (h === "바코드") return "barcode";
  if (h === "상품단가" || h === "원가" || h === "매입가" || h === "단가") return "cost_price";
  if (h.startsWith("품절알림") || h === "안전재고") return "safety_stock";
  if (h === "구매처" || h === "거래처") return "supplier";
  if (h.startsWith("구매링크") || h === "링크") return "purchase_url";
  if (h === "구매처상품명") return "supplier_sku";
  if (h === "태그") return "tags";
  if (h === "메모") return "memo";
  return null;
}

function cellText(cell: Cell): string {
  const v = cell.value as unknown;
  if (v == null) return "";
  if (typeof v === "string") return v.trim();
  if (typeof v === "number") return Number.isInteger(v) ? String(v) : String(v);
  if (typeof v === "boolean") return v ? "Y" : "N";
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  if (typeof v === "object") {
    const o = v as { richText?: { text: string }[]; result?: unknown; text?: unknown; hyperlink?: string };
    if (o.richText) return o.richText.map((r) => r.text).join("").trim();
    if (o.result != null) return String(o.result).trim();
    if (o.text != null) return String(o.text).trim();
    if (o.hyperlink) return o.hyperlink;
  }
  return String(v).trim();
}

export interface ParsedRow {
  line: number;
  values: Partial<Record<Field, string>>;
}

export interface ParsedSheet {
  fields: Field[];
  rows: ParsedRow[];
  isKioskTemplate: boolean;
}

export async function parseProductSheet(file: File): Promise<ParsedSheet> {
  return parseProductBuffer(await file.arrayBuffer());
}

/** 같은 읽기를 파일 내용(바이트)으로 — 서버의 빅솔론 자동 맞추기도 써요 */
export async function parseProductBuffer(buf: ArrayBuffer): Promise<ParsedSheet> {
  const ExcelJS = await loadExcel();
  const wb = new ExcelJS.Workbook();
  const head = new Uint8Array(buf.slice(0, 4));
  if (head[0] !== 0x50 || head[1] !== 0x4b) {
    throw new Error("예전 형식(.xls) 파일이에요. 엑셀에서 ‘다른 이름으로 저장 → Excel 통합 문서(.xlsx)’로 저장한 뒤 올려 주세요.");
  }
  await wb.xlsx.load(buf);
  const ws = wb.worksheets[0];
  if (!ws) throw new Error("시트를 찾을 수 없어요.");

  let headerRow = 0;
  const colField = new Map<number, Field>();
  for (let r = 1; r <= Math.min(6, ws.rowCount); r++) {
    const row = ws.getRow(r);
    const found = new Map<number, Field>();
    row.eachCell((cell, col) => {
      const f = fieldFor(cellText(cell));
      if (f && ![...found.values()].includes(f)) found.set(col, f);
    });
    if ([...found.values()].includes("name")) {
      headerRow = r;
      found.forEach((f, c) => colField.set(c, f));
      break;
    }
  }
  if (!headerRow) throw new Error("‘상품명’ 열을 찾지 못했어요. 첫 줄에 제목(상품명, 판매가 …)이 있는지 확인해 주세요.");

  const rows: ParsedRow[] = [];
  for (let r = headerRow + 1; r <= ws.rowCount; r++) {
    const row = ws.getRow(r);
    const values: Partial<Record<Field, string>> = {};
    let any = false;
    colField.forEach((f, col) => {
      const t = cellText(row.getCell(col));
      if (t) {
        values[f] = t;
        any = true;
      }
    });
    if (any) rows.push({ line: r, values });
  }
  const fields = [...colField.values()];
  const isKioskTemplate = fields.includes("kiosk_code") && fields.includes("is_active");
  return { fields, rows, isKioskTemplate };
}

export type RowStatus = "new" | "update" | "error";

export interface PlannedRow {
  line: number;
  status: RowStatus;
  message?: string;
  name: string;
  match?: Product;
  data: BulkProductRow;
  supplierName?: string;
}

export interface ImportOptions {
  updateExisting: boolean;
  importCost: boolean;
  importStock: boolean;
  /**
   * 빅솔론 파일일 때: 앱에서 고치고 아직 빅솔론에 안 올린 상품(‘반영 필요’)은 값이 다르면 건너뛰기.
   * 안 그러면 원가표에서 바꾼 판매가 같은 게 빅솔론의 예전 값으로 되돌아가요.
   */
  keepAppEdits?: boolean;
}

/** 빅솔론에서 온 값이 앱 값과 다른 칸이 있는지 (파일에 있는 칸만 비교) */
function differsFromApp(p: Product, d: BulkProductRow): boolean {
  const norm = (s: string | null | undefined) => (s ?? "").replace(/\s+/g, " ").trim();
  if (norm(d.name) !== norm(p.name)) return true;
  if (d.category !== undefined && norm(d.category) !== norm(p.category)) return true;
  if (d.sale_price !== undefined && d.sale_price !== p.sale_price) return true;
  if (d.is_active !== undefined && d.is_active !== p.is_active) return true;
  if (d.barcode !== undefined && d.barcode !== (p.barcode ?? undefined)) return true;
  if (d.cost_price !== undefined && d.cost_price !== p.cost_price) return true;
  return false;
}

const yes = (v: string) => /^(y|yes|o|true|1|사용|예|판매)$/i.test(v.trim());

export function planImport(sheet: ParsedSheet, products: Product[], opts: ImportOptions): PlannedRow[] {
  const byCode = new Map(products.filter((p) => p.kiosk_code).map((p) => [p.kiosk_code as string, p]));
  const byBarcode = new Map(products.filter((p) => p.barcode).map((p) => [p.barcode as string, p]));
  const byName = new Map(products.map((p) => [p.name.trim(), p]));
  const seenBarcodes = new Set<string>();

  return sheet.rows.map(({ line, values: v }) => {
    const name = (v.name ?? "").trim();
    const barcode = normalizeBarcode(v.barcode);
    const match =
      (v.kiosk_code && byCode.get(v.kiosk_code)) || (barcode && byBarcode.get(barcode)) || byName.get(name) || undefined;
    const base: PlannedRow = { line, status: "new", name, match, data: { name }, supplierName: v.supplier };

    if (!name) return { ...base, status: "error", message: "상품명이 비어 있어요" };
    if (barcode) {
      if (seenBarcodes.has(barcode)) return { ...base, status: "error", message: "파일 안에 같은 바코드가 또 있어요" };
      seenBarcodes.add(barcode);
      const owner = byBarcode.get(barcode);
      if (owner && owner !== match) return { ...base, status: "error", message: `바코드가 ‘${owner.name}’과 겹쳐요` };
    }
    if (match && !opts.updateExisting) return { ...base, status: "error", message: "이미 있는 상품 (건너뜀)" };

    const d: BulkProductRow = { name };
    if (v.category) d.category = v.category.trim();
    if (v.sale_price) d.sale_price = parseNum(v.sale_price);
    if (v.is_active) d.is_active = yes(v.is_active);
    if (v.kiosk_track_stock) d.kiosk_track_stock = yes(v.kiosk_track_stock);
    if (barcode) d.barcode = barcode;
    if (v.kiosk_code) d.kiosk_code = v.kiosk_code;
    if (opts.importCost && v.cost_price) d.cost_price = parseNum(v.cost_price);
    if (v.stock_qty && (opts.importStock || !match)) d.stock_qty = parseNum(v.stock_qty);
    if (v.safety_stock) d.safety_stock = parseNum(v.safety_stock);
    if (v.purchase_url) d.purchase_url = v.purchase_url;
    if (v.supplier_sku) d.supplier_sku = v.supplier_sku;
    if (v.tags) d.tags = v.tags.split(",").map((t) => t.trim()).filter(Boolean);
    if (v.memo) d.memo = v.memo;
    for (const k of ["name_en", "name_zh", "name_ja", "description", "description_en", "description_zh", "description_ja"] as const) {
      if (v[k]) d[k] = v[k];
    }
    if (match && opts.keepAppEdits && sheet.isKioskTemplate && needsKioskSync(match) && differsFromApp(match, d)) {
      return { ...base, status: "error", message: "앱에서 고친 값이 아직 빅솔론에 없어요 — 먼저 빅솔론에 올려 주세요" };
    }
    if (match) d.id = match.id;
    else d.category ??= "기타";

    return { ...base, status: match ? "update" : "new", data: d };
  });
}
