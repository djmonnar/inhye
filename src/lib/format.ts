import type { Product } from "./types";

const wonFmt = new Intl.NumberFormat("ko-KR");

export function won(n: number | null | undefined): string {
  return `${wonFmt.format(Math.round(n ?? 0))}원`;
}

export function num(n: number | null | undefined): string {
  return wonFmt.format(Math.round(n ?? 0));
}

/** Parses "3,500원" / " 3500 " / 3500 into an integer, or 0. */
export function parseNum(v: unknown): number {
  if (typeof v === "number") return Number.isFinite(v) ? Math.round(v) : 0;
  if (typeof v !== "string") return 0;
  const cleaned = v.replace(/[^\d.-]/g, "");
  const n = Number(cleaned);
  return Number.isFinite(n) ? Math.round(n) : 0;
}

/**
 * 말로 쓴 금액 → 원: "3500원" "3,500" "3천5백원" "1만2천" "1.5만원으로" → 숫자, 금액이 없으면 null.
 * 첫 숫자부터 이어지는 만·천·백 묶음만 읽어요.
 */
export function parseKoreanWon(s: string): number | null {
  const t = s.replace(/[\s,]/g, "");
  const start = t.search(/\d/);
  if (start < 0) return null;
  const unit = { 만: 10000, 천: 1000, 백: 100 } as const;
  let i = start;
  let total = 0;
  let any = false;
  while (i < t.length) {
    const m = /^(\d+(?:\.\d+)?)(만|천|백)?/.exec(t.slice(i));
    if (!m) break;
    total += parseFloat(m[1]) * (m[2] ? unit[m[2] as keyof typeof unit] : 1);
    any = true;
    i += m[0].length;
    if (!m[2]) break;
  }
  return any ? Math.round(total) : null;
}

export interface Margin {
  amount: number;
  /** Margin as a share of the sale price (0–100). */
  rate: number;
  /** Sale price ÷ cost. */
  markup: number;
}

export function margin(cost: number, price: number): Margin {
  const amount = price - cost;
  return {
    amount,
    rate: price > 0 ? (amount / price) * 100 : 0,
    markup: cost > 0 ? price / cost : 0,
  };
}

/** Rounds a price up to the next `unit` (default 100원). */
export function roundPrice(n: number, unit = 100): number {
  if (n <= 0) return 0;
  return Math.ceil(n / unit) * unit;
}

export function suggestPrices(cost: number): { label: string; price: number }[] {
  if (cost <= 0) return [];
  const unit = cost * 2 >= 10000 ? 1000 : 500;
  return [2, 2.5, 3].map((x) => ({
    label: `×${x}`,
    price: roundPrice(cost * x, unit),
  }));
}

export function relTime(iso: string | null | undefined): string {
  if (!iso) return "-";
  const diff = Date.now() - new Date(iso).getTime();
  const min = Math.floor(diff / 60000);
  if (min < 1) return "방금";
  if (min < 60) return `${min}분 전`;
  const h = Math.floor(min / 60);
  if (h < 24) return `${h}시간 전`;
  const d = Math.floor(h / 24);
  if (d < 7) return `${d}일 전`;
  return shortDate(iso);
}

export function shortDate(iso: string): string {
  const d = new Date(iso);
  return `${d.getFullYear() % 100}.${String(d.getMonth() + 1).padStart(2, "0")}.${String(
    d.getDate(),
  ).padStart(2, "0")}`;
}

export function normalizeBarcode(v: string | null | undefined): string | null {
  const s = (v ?? "").replace(/\s+/g, "").trim();
  return s ? s : null;
}

/**
 * 웹 주소는 상품 바코드가 아니에요 — 상품 태그의 QR코드(예: 캐릭터 공식 사이트 주소)를 찍으면 이게 들어와요.
 * 모든 상품이 같은 주소라 상품을 가릴 수 없고, 키오스크·라벨 스캐너에서도 못 찍어요.
 */
export function isWebBarcode(code: string | null | undefined): boolean {
  const s = (code ?? "").trim();
  return /^(https?:\/\/|www\.)/i.test(s) || s.includes("://");
}

/** 전화 걸기 링크용 숫자만 ("010-1234-5678" → "01012345678"), 번호가 아니면 null */
export function telOf(v: string | null | undefined): string | null {
  const digits = (v ?? "").replace(/[^\d+]/g, "");
  return digits.replace(/\D/g, "").length >= 7 ? digits : null;
}

/** 빅솔론 판매에서 앱에 자동으로 만든 상품에 붙는 태그 (구매처·원가·바코드를 채울 상품) */
export const AUTO_TAG = "빅솔론 자동 등록";

export const WEB_BARCODE_MSG =
  "QR코드(웹 주소)를 읽었어요. 상품에 붙은 숫자 바코드(세로 막대)를 찍어 주세요. 없으면 ‘매장용 바코드 자동 만들기’를 눌러요.";

export function ean13CheckDigit(first12: string): number {
  let sum = 0;
  for (let i = 0; i < 12; i++) {
    const d = Number(first12[i]);
    sum += i % 2 === 0 ? d : d * 3;
  }
  return (10 - (sum % 10)) % 10;
}

export function isValidEan13(code: string): boolean {
  return /^\d{13}$/.test(code) && ean13CheckDigit(code.slice(0, 12)) === Number(code[12]);
}

/** 매장용 바코드로 고를 수 있는 자릿수 — 13: EAN-13(200…+검사), 8: EAN-8(2…+검사), 10·12: 2로 시작하는 일련번호(CODE128) */
export const STORE_CODE_LENGTHS = [8, 10, 12, 13] as const;
export type StoreCodeLength = (typeof STORE_CODE_LENGTHS)[number];

function ean8CheckDigit(first7: string): number {
  let sum = 0;
  for (let i = 0; i < 7; i++) sum += Number(first7[i]) * (i % 2 === 0 ? 3 : 1);
  return (10 - (sum % 10)) % 10;
}

/** 자릿수별 매장용 번호 모양 (2로 시작 = GS1 ‘매장 안에서만’ 쓰는 대역이라 제조사 바코드와 안 겹쳐요) */
function storeShape(len: number): { prefix: string; serial: number; check: "ean13" | "ean8" | null } {
  if (len === 13) return { prefix: "200", serial: 9, check: "ean13" };
  if (len === 8) return { prefix: "2", serial: 6, check: "ean8" };
  return { prefix: "2", serial: len - 1, check: null };
}

/** DB에서 이 자릿수 매장용 번호를 찾을 LIKE 모양 (예: 13 → 200__________) */
export function storeCodeLike(len: number): string {
  const sh = storeShape(len);
  return sh.prefix + "_".repeat(len - sh.prefix.length);
}

/**
 * 이 자릿수의 다음 매장용 번호 — `existing`(상품 바코드 + 상품 없이 만든 번호) 중 같은 모양의 가장 큰 번호 + 1.
 * 그 자릿수로 만들 수 있는 번호를 다 쓰면 알려줘요.
 */
export function nextStoreCode(existing: readonly (string | null | undefined)[], len: number = 13): string {
  const sh = storeShape(len);
  const re = new RegExp(`^${sh.prefix}(\\d{${sh.serial}})${sh.check ? "\\d" : ""}$`);
  let max = 0;
  for (const b of existing) {
    const m = b ? re.exec(b) : null;
    if (m) max = Math.max(max, Number(m[1]));
  }
  const next = String(max + 1);
  if (next.length > sh.serial) throw new Error(`${len}자리로 만들 수 있는 번호를 다 썼어요. 자릿수를 늘려 주세요.`);
  const body = sh.prefix + next.padStart(sh.serial, "0");
  return sh.check === "ean13" ? body + ean13CheckDigit(body) : sh.check === "ean8" ? body + ean8CheckDigit(body) : body;
}

/**
 * Next in-store EAN-13 (prefix 200 = 매장 내부용 번호 대역, never clashes with
 * manufacturer barcodes). `issued` = 상품 없이 만든 바코드 번호들(v10) — 그 번호도 피해요.
 */
export function nextStoreBarcode(products: Pick<Product, "barcode">[], issued: readonly string[] = []): string {
  return nextStoreCode([...products.map((p) => p.barcode), ...issued], 13);
}

/** 다음 매장용 번호부터 n개 (같은 자릿수 규칙으로 차례로) */
export function nextStoreBarcodes(products: Pick<Product, "barcode">[], issued: readonly string[], n: number, len: number = 13): string[] {
  const existing: string[] = [...products.map((p) => p.barcode ?? ""), ...issued];
  const out: string[] = [];
  for (let i = 0; i < n; i++) out.push(nextStoreCode([...existing, ...out], len));
  return out;
}

/** 직접 정한 바코드 번호 정리 — 숫자·영문·- 만, 3~30자 (아니면 null) */
export function cleanBarcodeInput(v: string | null | undefined): string | null {
  const s = (v ?? "").trim().replace(/\s+/g, "");
  return /^[0-9A-Za-z-]{3,30}$/.test(s) ? s : null;
}

export function hostOf(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    const u = new URL(/^https?:\/\//i.test(url) ? url : `https://${url}`);
    return u.hostname.replace(/^(www|m)\./, "").toLowerCase();
  } catch {
    return null;
  }
}

export function ensureUrl(url: string): string {
  return /^https?:\/\//i.test(url) ? url : `https://${url}`;
}

/** Well-known Korean sourcing sites, for naming a supplier from a pasted link. */
const KNOWN_SITES: [string, string][] = [
  ["domeggook.com", "도매꾹"],
  ["domeme.com", "도매매"],
  ["ownerclan.com", "오너클랜"],
  ["sinsangmarket.kr", "신상마켓"],
  ["onch3.co.kr", "온채널"],
  ["1688.com", "1688"],
  ["taobao.com", "타오바오"],
  ["aliexpress.com", "알리익스프레스"],
  ["temu.com", "테무"],
  ["coupang.com", "쿠팡"],
  ["smartstore.naver.com", "네이버 스마트스토어"],
  ["brand.naver.com", "네이버 브랜드스토어"],
  ["shopping.naver.com", "네이버쇼핑"],
  ["11st.co.kr", "11번가"],
  ["gmarket.co.kr", "G마켓"],
  ["auction.co.kr", "옥션"],
  ["daisomall.co.kr", "다이소몰"],
  ["10x10.co.kr", "텐바이텐"],
  ["29cm.co.kr", "29CM"],
  ["idus.com", "아이디어스"],
  ["kakao.com", "카카오"],
  ["instagram.com", "인스타그램"],
];

export function siteNameFromUrl(url: string | null | undefined): string | null {
  const host = hostOf(url);
  if (!host) return null;
  for (const [domain, name] of KNOWN_SITES) {
    if (host === domain || host.endsWith(`.${domain}`)) return name;
  }
  return host;
}

export function needsKioskSync(p: Pick<Product, "kiosk_changed_at" | "kiosk_synced_at">): boolean {
  return !p.kiosk_synced_at || new Date(p.kiosk_changed_at) > new Date(p.kiosk_synced_at);
}

export type StockLevel = "out" | "low" | "ok";

/** 새로 들어온 상품 = 등록한 지 7일 안 (빅솔론 자동 등록·매일 맞추기로 들어온 것도) */
export const NEW_DAYS = 7;
export function isNewProduct(p: Pick<Product, "created_at">, now: number): boolean {
  const t = Date.parse(p.created_at);
  return Number.isFinite(t) && t <= now + 60_000 && now - t < NEW_DAYS * 86_400_000;
}

export function stockLevel(p: Pick<Product, "stock_qty" | "safety_stock">): StockLevel {
  if (p.stock_qty <= 0) return "out";
  if (p.safety_stock > 0 && p.stock_qty <= p.safety_stock) return "low";
  return "ok";
}

export function searchText(...parts: (string | null | undefined)[]): string {
  return parts
    .filter(Boolean)
    .join(" ")
    .toLowerCase()
    .replace(/\s+/g, "");
}
