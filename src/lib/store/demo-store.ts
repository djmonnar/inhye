import { createStore, get, set } from "idb-keyval";
import { setRemember, getRemember } from "../supabase";
import type {
  AutoStockStatus,
  AlertStatus,
  ClosingSent,
  BarcodeIssue,
  GoodsSyncResult,
  LabelDesign,
  AppUser,
  Order,
  PriceInput,
  PriceLog,
  PrintJob,
  PosSold,
  PosSyncRun,
  PrintStation,
  Product,
  ProductInput,
  ProductSource,
  StockMove,
  Supplier,
  SupplierInput,
} from "../types";
import { kstToday, tidyOrder } from "../day";
import { cleanBarcodeInput, needsKioskSync, nextStoreBarcodes, STORE_CODE_LENGTHS, won } from "../format";
import { encodePrinters } from "../kioskPrinter";
import { buildShipNotice, isShipNoticeAsk, shipNoticeNote } from "../shipNotice";
import { StoreError, type DataStore } from "./types";

/**
 * Device-local store used when Supabase isn't configured yet, so the app can be
 * tried right after deploying. Everything lives in this browser's IndexedDB.
 */

const db = typeof indexedDB === "undefined" ? undefined : createStore("popo-demo", "kv");
const USER_KEY = "popo.demo.user";
const AI_IN_DEMO = "체험 모드에서는 AI 기능을 쓸 수 없어요. Supabase를 연결해 주세요.";

const KIOSK_FIELDS: (keyof Product)[] = [
  "name", "category", "sale_price", "is_active", "kiosk_track_stock", "barcode", "cost_price",
  "kiosk_code", "name_en", "name_zh", "name_ja",
  "description", "description_en", "description_zh", "description_ja",
];

async function load<T>(key: string, fallback: T): Promise<T> {
  if (!db) return fallback;
  return ((await get(key, db)) as T | undefined) ?? fallback;
}

async function save<T>(key: string, value: T) {
  if (db) await set(key, value, db);
}

const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

function emojiImage(emoji: string, bg: string): string {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><rect width="100" height="100" fill="${bg}"/><text x="50" y="56" font-size="56" text-anchor="middle" dominant-baseline="middle">${emoji}</text></svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

function blankProduct(): Omit<Product, "id" | "name"> {
  const now = new Date().toISOString();
  return {
    category: "기타", barcode: null, kiosk_code: null, supplier_id: null, purchase_url: null,
    supplier_sku: null, cost_price: 0, sale_price: 0, stock_qty: 0, safety_stock: 0,
    kiosk_track_stock: false, is_active: true, image_path: null, tags: [], memo: null,
    name_en: null, name_zh: null, name_ja: null, description: null, description_en: null,
    description_zh: null, description_ja: null, kiosk_synced_at: null,
    kiosk_changed_at: now, created_at: now, updated_at: now,
  };
}

function seed(): { suppliers: Supplier[]; products: Product[] } {
  const now = Date.now();
  const iso = (daysAgo: number) => new Date(now - daysAgo * 86400000).toISOString();
  const sup = (id: string, name: string, kind: Supplier["kind"], website: string | null, extra: Partial<Supplier> = {}): Supplier => ({
    id, name, kind, website, contact: null, phone: null, order_note: null, memo: null,
    favorite: false, created_at: iso(30), updated_at: iso(30), ...extra,
  });
  const suppliers = [
    sup("s-dome", "도매꾹", "online", "https://domeggook.com", { favorite: true, order_note: "3만원 이상 무료배송" }),
    sup("s-1688", "1688", "online", "https://www.1688.com", { memo: "배대지 이용, 2~3주 소요" }),
    sup("s-ndm", "남대문 꽃님상가 2층", "offline", null, { phone: "02-000-0000", contact: "김사장님", favorite: true }),
    sup("s-ali", "알리익스프레스", "online", "https://www.aliexpress.com"),
    sup("s-band", "소품 공구 밴드", "band", null),
    sup("s-namdo", "남도마켓", "namdo", null),
  ];
  const p = (id: string, name: string, category: string, emoji: string, bg: string, cost: number, price: number, stock: number, safety: number, supplier: string | null, daysAgo: number, extra: Partial<Product> = {}): Product => ({
    ...blankProduct(), id, name, category, cost_price: cost, sale_price: price, stock_qty: stock,
    safety_stock: safety, supplier_id: supplier, image_path: emojiImage(emoji, bg),
    created_at: iso(daysAgo), updated_at: iso(daysAgo), kiosk_changed_at: iso(daysAgo), ...extra,
  });
  const products = [
    p("p1", "곰돌이 털 키링", "키링", "🧸", "#FFE9D6", 1800, 4500, 12, 5, "s-dome", 1, { barcode: "8801234567893", purchase_url: "https://domeggook.com/12345", kiosk_synced_at: iso(5) }),
    p("p2", "토끼 머리끈 세트", "헤어", "🐰", "#FFE1EA", 900, 2500, 3, 6, "s-1688", 2, { barcode: "2000000000015" }),
    p("p3", "딸기 우유 볼펜", "문구", "🍓", "#FFE1EA", 600, 1500, 40, 10, "s-dome", 3, { barcode: "2000000000022", kiosk_synced_at: iso(1) }),
    p("p4", "구름 미니 거울", "생활", "☁️", "#E3F3FC", 2200, 5900, 0, 3, "s-ndm", 4, { kiosk_synced_at: iso(10) }),
    p("p5", "고양이 스티커 팩", "스티커", "🐱", "#FFF6D6", 500, 2000, 25, 10, "s-ali", 6, { barcode: "2000000000039", purchase_url: "https://www.aliexpress.com/item/1005.html", kiosk_synced_at: iso(10) }),
    p("p6", "네잎클로버 파우치", "파우치", "🍀", "#E2F7EC", 3500, 8900, 7, 3, "s-ndm", 8, { kiosk_synced_at: iso(10) }),
    p("p7", "별빛 무드등", "생활", "⭐", "#FFF6D6", 7800, 16900, 2, 2, "s-1688", 12, { barcode: "2000000000046", kiosk_synced_at: iso(15) }),
    p("p8", "체리 헤어핀", "헤어", "🍒", "#FFE1EA", 700, 2000, 18, 8, "s-dome", 15, { kiosk_synced_at: iso(16) }),
  ];
  return { suppliers, products };
}

async function getProducts(): Promise<Product[]> {
  const existing = await load<Product[] | null>("products", null);
  if (existing) return existing;
  const s = seed();
  await save("suppliers", s.suppliers);
  await save("products", s.products);
  return s.products;
}

/** 거래처별 가격: 처음엔 상품의 주 거래처로 만들고, 같은 상품을 다른 곳에서 더 싸게 파는 예시도 하나 넣어요. */
async function getSources(): Promise<ProductSource[]> {
  const existing = await load<ProductSource[] | null>("sources", null);
  if (existing) return existing;
  const products = await getProducts();
  const suppliers = await load<Supplier[]>("suppliers", []);
  const now = new Date().toISOString();
  const sources: ProductSource[] = products
    .filter((p) => p.supplier_id && suppliers.some((s) => s.id === p.supplier_id))
    .map((p) => ({
      id: crypto.randomUUID(), product_id: p.id, supplier_id: p.supplier_id as string,
      price: p.cost_price || null, price_at: p.cost_price ? p.updated_at : null,
      purchase_url: p.purchase_url, supplier_sku: p.supplier_sku, memo: null, created_at: now, updated_at: now,
    }));
  const bear = products.find((p) => p.id === "p1");
  if (bear && suppliers.some((s) => s.id === "s-1688")) {
    sources.push({
      id: crypto.randomUUID(), product_id: bear.id, supplier_id: "s-1688", price: 1200,
      price_at: new Date(Date.now() - 3 * 86400000).toISOString(), purchase_url: "https://www.1688.com",
      supplier_sku: null, memo: "50개 이상 주문, 배대지 2~3주", created_at: now, updated_at: now,
    });
  }
  await save("sources", sources);
  return sources;
}

/** 서버의 record_price()와 같은 일: 거래처별 최근 가격 바꾸기 + 기록 한 줄 */
async function demoRecordPrice(
  input: PriceInput & { source?: PriceLog["source"]; at?: string },
): Promise<void> {
  const sources = await getSources();
  const at = input.at ?? new Date().toISOString();
  const clean = (v: string | null | undefined) => (v && v.trim() ? v.trim() : null);
  const idx = sources.findIndex((s) => s.product_id === input.product_id && s.supplier_id === input.supplier_id);
  if (idx >= 0) {
    const prev = sources[idx];
    sources[idx] = {
      ...prev, price: input.price, price_at: at, updated_at: at,
      purchase_url: clean(input.purchase_url) ?? prev.purchase_url,
      supplier_sku: clean(input.supplier_sku) ?? prev.supplier_sku,
      memo: clean(input.memo) ?? prev.memo,
    };
  } else {
    sources.push({
      id: crypto.randomUUID(), product_id: input.product_id, supplier_id: input.supplier_id,
      price: input.price, price_at: at, purchase_url: clean(input.purchase_url),
      supplier_sku: clean(input.supplier_sku), memo: clean(input.memo), created_at: at, updated_at: at,
    });
  }
  await save("sources", sources);
  const logs = await load<PriceLog[]>("price_logs", []);
  logs.push({
    id: crypto.randomUUID(), product_id: input.product_id, supplier_id: input.supplier_id, price: input.price,
    source: input.source ?? "manual", memo: clean(input.memo), created_by_name: readUser()?.display_name ?? null,
    noted_at: at,
  });
  await save("price_logs", logs);
  if (input.set_cost) {
    const products = await getProducts();
    await save("products", products.map((p) => (p.id === input.product_id ? { ...p, cost_price: input.price } : p)));
  }
}

/** 서버의 source_from_product 트리거와 같은 일: 주 거래처는 거래처별 가격에도 한 줄 있게 */
async function ensureMainSource(p: Product) {
  if (!p.supplier_id) return;
  const sources = await getSources();
  const idx = sources.findIndex((s) => s.product_id === p.id && s.supplier_id === p.supplier_id);
  const now = new Date().toISOString();
  if (idx < 0) {
    sources.push({
      id: crypto.randomUUID(), product_id: p.id, supplier_id: p.supplier_id, price: p.cost_price || null,
      price_at: p.cost_price ? now : null, purchase_url: p.purchase_url, supplier_sku: p.supplier_sku,
      memo: null, created_at: now, updated_at: now,
    });
  } else {
    const s = sources[idx];
    sources[idx] = {
      ...s, purchase_url: p.purchase_url ?? s.purchase_url, supplier_sku: p.supplier_sku ?? s.supplier_sku,
      price: s.price ?? (p.cost_price || null), price_at: s.price_at ?? (p.cost_price ? now : null),
    };
  }
  await save("sources", sources);
}

function readUser(): AppUser | null {
  try {
    const raw = localStorage.getItem(USER_KEY) ?? sessionStorage.getItem(USER_KEY);
    return raw ? (JSON.parse(raw) as AppUser) : null;
  } catch {
    return null;
  }
}

let demoGoodsRun: PosSyncRun | null = null;
/** 체험 모드: 프린터 상태·바로 올리기 기록 모양만 */
let demoPrinterRun: PosSyncRun | null = null;
let demoUploadRun: PosSyncRun | null = null;
const demoRun = (source: string, patch: Partial<PosSyncRun> = {}): PosSyncRun => {
  const now = new Date().toISOString();
  return { id: `demo-${source}`, source, started_at: now, finished_at: now, ok: true, fetched: 0, inserted: 0, applied: 0, unmatched: 0, error: null, ...patch };
};
/** 체험 모드: 재고 자동 차감 스위치 모양만 (빅솔론에 접속하지 않아요) */
let demoAutoStock = false;
const demoAuto = (): AutoStockStatus => ({ ready: true, on: demoAutoStock, checkedAt: null, lastAt: null, lastError: null });
/** 체험 모드는 빅솔론 사진을 안 받아요 — 화면 모양만 보이게 ‘0장’ 기록 */
let demoPhotoRun: PosSyncRun | null = null;

/** 체험 모드 CCTV — 노트북 없이 가짜 매장 그림을 1초에 한 장 그려요 */
const demoCctv = { paired: false, used: 0, frameSec: 0, frameAt: null as string | null };

function demoCctvFrame(hd: boolean): string | null {
  if (typeof document === "undefined") return null;
  const w = hd ? 1280 : 640;
  const h = Math.round((w * 9) / 16);
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  const g = c.getContext("2d");
  if (!g) return null;
  const u = w / 640;
  const now = new Date();
  g.fillStyle = "#f3e6d8";
  g.fillRect(0, 0, w, h);
  g.fillStyle = "#cdb59a";
  g.fillRect(0, 250 * u, w, h - 250 * u);
  // 선반과 소품
  const colors = ["#f7a1b5", "#9fd3c7", "#ffd77a", "#b5a6f2", "#f4b183", "#8cc0f0"];
  for (let row = 0; row < 3; row++) {
    g.fillStyle = "#a8835f";
    g.fillRect(40 * u, (70 + row * 60) * u, 300 * u, 8 * u);
    for (let i = 0; i < 9; i++) {
      g.fillStyle = colors[(i + row * 2) % colors.length];
      g.fillRect((48 + i * 32) * u, (44 + row * 60) * u, 24 * u, 26 * u);
    }
  }
  // 키오스크
  g.fillStyle = "#444";
  g.fillRect(470 * u, 120 * u, 70 * u, 140 * u);
  g.fillStyle = "#7fd3ff";
  g.fillRect(478 * u, 130 * u, 54 * u, 60 * u);
  // 지나가는 손님 (초마다 조금씩)
  const t = (now.getSeconds() % 20) / 20;
  const x = (60 + t * 380) * u;
  g.fillStyle = "#6b5b95";
  g.beginPath();
  g.arc(x, 215 * u, 16 * u, 0, Math.PI * 2);
  g.fill();
  g.fillRect(x - 14 * u, 232 * u, 28 * u, 60 * u);
  // CCTV 글자
  g.fillStyle = "rgba(0,0,0,0.45)";
  g.fillRect(0, 0, w, 26 * u);
  g.fillStyle = "#fff";
  g.font = `${14 * u}px sans-serif`;
  const pad = (n: number) => String(n).padStart(2, "0");
  g.fillText(
    `체험 화면 · 매장  ${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}`,
    10 * u,
    18 * u,
  );
  return c.toDataURL("image/jpeg", 0.7).split(",")[1] ?? null;
}

export function createDemoStore(): DataStore {
  const store: DataStore = {
    mode: "demo",

    async getUser() {
      return readUser();
    },

    async signIn(id, _password, remember) {
      const username = id.trim() || "demo";
      const user: AppUser = { id: "demo", username, display_name: username, role: "admin" };
      setRemember(remember);
      const target = getRemember() ? localStorage : sessionStorage;
      target.setItem(USER_KEY, JSON.stringify(user));
      emit();
      return user;
    },

    async signOut() {
      localStorage.removeItem(USER_KEY);
      sessionStorage.removeItem(USER_KEY);
      emit();
    },

    onAuthChange(cb) {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },

    async listProducts() {
      const list = await getProducts();
      return [...list].sort((a, b) => b.created_at.localeCompare(a.created_at));
    },

    async saveProduct(input: ProductInput, id?: string) {
      const list = await getProducts();
      if (input.barcode && list.some((p) => p.barcode === input.barcode && p.id !== id))
        throw new StoreError("이미 등록된 바코드예요.");
      const now = new Date().toISOString();
      let result: Product;
      if (id) {
        const idx = list.findIndex((p) => p.id === id);
        if (idx < 0) throw new StoreError("상품을 찾을 수 없어요.");
        const prev = list[idx];
        const changedKiosk = KIOSK_FIELDS.some(
          (k) => k in input && JSON.stringify(prev[k]) !== JSON.stringify(input[k as keyof ProductInput]),
        );
        result = {
          ...prev, ...input, updated_at: now,
          kiosk_changed_at: changedKiosk ? now : prev.kiosk_changed_at,
        };
        list[idx] = result;
      } else {
        result = { ...blankProduct(), ...input, id: crypto.randomUUID(), created_at: now, updated_at: now, kiosk_changed_at: now };
        list.push(result);
      }
      await save("products", list);
      await ensureMainSource(result);
      return result;
    },

    async deleteProduct(id) {
      const list = await getProducts();
      await save("products", list.filter((p) => p.id !== id));
      const moves = await load<StockMove[]>("moves", []);
      await save("moves", moves.filter((m) => m.product_id !== id));
      await save("sources", (await getSources()).filter((s) => s.product_id !== id));
      await save("price_logs", (await load<PriceLog[]>("price_logs", [])).filter((l) => l.product_id !== id));
    },

    async bulkSaveProducts(rows) {
      let created = 0;
      let updated = 0;
      for (const r of rows) {
        const { id, ...rest } = r;
        if (id) {
          await store.saveProduct(rest as ProductInput, id);
          updated++;
        } else {
          await store.saveProduct({ ...blankProduct(), ...rest } as ProductInput);
          created++;
        }
      }
      return { created, updated };
    },

    async markKioskSynced(ids) {
      const set_ = new Set(ids);
      const now = new Date().toISOString();
      const list = await getProducts();
      await save("products", list.map((p) => (set_.has(p.id) ? { ...p, kiosk_synced_at: now } : p)));
    },

    async listSuppliers() {
      await getProducts();
      const list = await load<Supplier[]>("suppliers", []);
      return [...list].sort((a, b) => a.name.localeCompare(b.name, "ko"));
    },

    async saveSupplier(input: SupplierInput, id?: string) {
      const list = await load<Supplier[]>("suppliers", []);
      const now = new Date().toISOString();
      let result: Supplier;
      if (id) {
        const idx = list.findIndex((s) => s.id === id);
        if (idx < 0) throw new StoreError("구매처를 찾을 수 없어요.");
        result = { ...list[idx], ...input, updated_at: now };
        list[idx] = result;
      } else {
        result = { ...input, id: crypto.randomUUID(), created_at: now, updated_at: now };
        list.push(result);
      }
      await save("suppliers", list);
      return result;
    },

    async deleteSupplier(id) {
      const list = await load<Supplier[]>("suppliers", []);
      await save("suppliers", list.filter((s) => s.id !== id));
      const products = await getProducts();
      await save("products", products.map((p) => (p.supplier_id === id ? { ...p, supplier_id: null } : p)));
      await save("sources", (await getSources()).filter((s) => s.supplier_id !== id));
      await save("price_logs", (await load<PriceLog[]>("price_logs", [])).filter((l) => l.supplier_id !== id));
    },

    async listSources() {
      return getSources();
    },

    async listPriceLogs(filter, limit = 50) {
      const logs = await load<PriceLog[]>("price_logs", []);
      return logs
        .filter((l) => (!filter.productId || l.product_id === filter.productId) && (!filter.supplierId || l.supplier_id === filter.supplierId))
        .sort((a, b) => b.noted_at.localeCompare(a.noted_at))
        .slice(0, limit);
    },

    async recordPrice(input) {
      if (!(input.price >= 0)) throw new StoreError("가격을 확인해 주세요.");
      await demoRecordPrice({ ...input, price: Math.round(input.price) });
    },

    async updateSource(id, patch) {
      const sources = await getSources();
      const idx = sources.findIndex((s) => s.id === id);
      if (idx < 0) throw new StoreError("거래처 가격을 찾을 수 없어요.");
      sources[idx] = { ...sources[idx], ...patch, updated_at: new Date().toISOString() };
      await save("sources", sources);
    },

    async deleteSource(id) {
      await save("sources", (await getSources()).filter((s) => s.id !== id));
    },

    async setMainSource(src) {
      const products = await getProducts();
      const p = products.find((x) => x.id === src.product_id);
      if (!p) throw new StoreError("상품을 찾을 수 없어요.");
      await store.saveProduct({
        ...p,
        supplier_id: src.supplier_id,
        purchase_url: src.purchase_url ?? p.purchase_url,
        supplier_sku: src.supplier_sku ?? p.supplier_sku,
        cost_price: src.price ?? p.cost_price,
      }, p.id);
    },

    async listMoves(productId, limit = 100) {
      const moves = await load<StockMove[]>("moves", []);
      return moves
        .filter((m) => !productId || m.product_id === productId)
        .sort((a, b) => b.created_at.localeCompare(a.created_at))
        .slice(0, limit);
    },

    async addMove(m) {
      const list = await getProducts();
      const idx = list.findIndex((p) => p.id === m.product_id);
      if (idx < 0) throw new StoreError("상품을 찾을 수 없어요.");
      const p = list[idx];
      list[idx] = {
        ...p,
        stock_qty: p.stock_qty + m.qty,
        cost_price: m.update_cost && m.unit_cost != null ? m.unit_cost : p.cost_price,
      };
      await save("products", list);
      const moves = await load<StockMove[]>("moves", []);
      const at = new Date().toISOString();
      moves.push({
        id: crypto.randomUUID(), product_id: m.product_id, kind: m.kind, qty: m.qty,
        unit_cost: m.unit_cost ?? null, supplier_id: m.supplier_id ?? null, memo: m.memo ?? null,
        created_by_name: readUser()?.display_name ?? null, created_at: at,
      });
      await save("moves", moves);
      // 서버의 stock_moves_price 트리거와 같아요: 입고 + 거래처 + 개당 가격 → 가격 기록
      if (m.kind === "in" && m.supplier_id && (m.unit_cost ?? 0) > 0) {
        await demoRecordPrice({
          product_id: m.product_id, supplier_id: m.supplier_id, price: m.unit_cost as number, source: "stock_in", at,
        });
      }
      return list[idx].stock_qty;
    },

    async uploadImage(file) {
      return await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(new StoreError("사진을 읽지 못했어요."));
        reader.readAsDataURL(file);
      });
    },

    async removeImage() {},

    imageUrl(path) {
      return path ?? null;
    },

    async describeProduct() {
      throw new StoreError(AI_IN_DEMO);
    },

    async readProductLink() {
      throw new StoreError(AI_IN_DEMO);
    },

    async writePromo() {
      throw new StoreError(AI_IN_DEMO);
    },

    async writeReport() {
      throw new StoreError(AI_IN_DEMO);
    },

    async listMembers() {
      const u = readUser();
      return u ? [{ ...u, created_at: new Date().toISOString() }] : [];
    },

    async createMember() {
      throw new StoreError("체험 모드에서는 직원 계정을 만들 수 없어요. Supabase를 연결해 주세요.");
    },

    async updateMember() {
      throw new StoreError("체험 모드에서는 사용할 수 없어요.");
    },

    async deleteMember() {
      throw new StoreError("체험 모드에서는 사용할 수 없어요.");
    },

    async getLabelDesign() {
      return load<LabelDesign | null>("labelDesign", null);
    },

    async saveLabelDesign(design) {
      await save("labelDesign", design);
    },

    async hideBarcodeIssue(id) {
      const list = await load<BarcodeIssue[]>("barcodeIssues", []);
      await save("barcodeIssues", list.map((i) => (i.id === id ? { ...i, hidden_at: new Date().toISOString() } : i)));
    },

    async listBarcodeIssues() {
      return (await load<BarcodeIssue[]>("barcodeIssues", [])).sort((a, b) => b.created_at.localeCompare(a.created_at));
    },

    async issueBarcodes(input) {
      const issues = await load<BarcodeIssue[]>("barcodeIssues", []);
      const products = await load<Product[]>("products", []);
      const base = { name: input.name?.trim() || null, price: input.price ?? null, memo: input.memo?.trim() || null, product_id: null };
      let codes: string[];
      if (input.code != null && input.code.trim() !== "") {
        const code = cleanBarcodeInput(input.code);
        if (!code) throw new StoreError("번호는 숫자·영문으로 3~30자예요.");
        const p = products.find((x) => x.barcode === code);
        if (p) throw new StoreError(`이미 ‘${p.name}’ 상품 바코드예요. 다른 번호로 해 주세요.`);
        if (issues.some((i) => i.code === code)) throw new StoreError("이미 만든 번호예요. 아래 ‘최근 만든 바코드’에서 다시 뽑을 수 있어요.");
        codes = [code];
      } else {
        const n = Math.max(1, Math.min(50, Math.round(input.count ?? 1)));
        const len = (STORE_CODE_LENGTHS as readonly number[]).includes(input.length ?? 13) ? (input.length ?? 13) : 13;
        try {
          codes = nextStoreBarcodes(products, issues.map((i) => i.code), n, len);
        } catch (e) {
          throw new StoreError(e instanceof Error ? e.message : "번호를 만들지 못했어요.");
        }
      }
      const now = new Date().toISOString();
      const rows: BarcodeIssue[] = codes.map((code) => ({ ...base, id: crypto.randomUUID(), code, created_at: now }));
      await save("barcodeIssues", [...issues, ...rows]);
      return rows;
    },

    async listPrintJobs(which) {
      const jobs = await load<PrintJob[]>("printJobs", []);
      return which === "pending"
        ? jobs.filter((j) => j.status === "pending" || j.status === "printing").sort((a, b) => a.created_at.localeCompare(b.created_at))
        : jobs
            .filter((j) => j.status === "done" || j.status === "failed")
            .sort((a, b) => (b.printed_at ?? "").localeCompare(a.printed_at ?? ""))
            .slice(0, 30);
    },

    async addPrintJobs(items, requestedBy, stationId) {
      const jobs = await load<PrintJob[]>("printJobs", []);
      const now = new Date().toISOString();
      for (const i of items) {
        jobs.push({
          copies: i.copies, style: i.style, product_id: i.product_id ?? null, issue_id: i.issue_id ?? null,
          id: crypto.randomUUID(), status: "pending", requested_by_name: requestedBy, error: null,
          created_at: now, claimed_at: null, printed_at: null, station_id: stationId ?? null,
        });
      }
      await save("printJobs", jobs);
    },

    // 체험 모드는 이 기기 안이라 실시간 알림이 없어요 (화면이 가끔 확인해요)
    watchPrintJobs(_onChange, onStatus) {
      onStatus?.(false);
      return () => {};
    },

    async listPrintStations() {
      return load<PrintStation[]>("printStations", []);
    },

    async registerPrintStation(name) {
      const list = await load<PrintStation[]>("printStations", []);
      const now = new Date().toISOString();
      const row: PrintStation = { id: crypto.randomUUID(), name: name.trim().slice(0, 30) || "매장 노트북", last_seen_at: now, created_at: now };
      await save("printStations", [...list, row]);
      return row;
    },

    async updatePrintStation(id, patch) {
      const list = await load<PrintStation[]>("printStations", []);
      await save(
        "printStations",
        list.map((x) =>
          x.id === id
            ? { ...x, ...(patch.name !== undefined ? { name: patch.name.trim().slice(0, 30) || "매장 노트북" } : {}), ...(patch.seen ? { last_seen_at: new Date().toISOString() } : {}) }
            : x,
        ),
      );
    },

    async removePrintStation(id) {
      const list = await load<PrintStation[]>("printStations", []);
      await save("printStations", list.filter((x) => x.id !== id));
    },

    async claimPrintJobs(stationId) {
      const jobs = await load<PrintJob[]>("printJobs", []);
      const now = new Date();
      const stale = (j: PrintJob) => j.status === "printing" && j.claimed_at && now.getTime() - new Date(j.claimed_at).getTime() > 120000;
      const mine = (j: PrintJob) => !stationId || !j.station_id || j.station_id === stationId;
      const claimed: PrintJob[] = [];
      const next = jobs.map((j) => {
        if ((j.status !== "pending" && !stale(j)) || !mine(j)) return j;
        const c = { ...j, status: "printing" as const, claimed_at: now.toISOString(), error: null };
        claimed.push(c);
        return c;
      });
      await save("printJobs", next);
      return claimed.sort((a, b) => a.created_at.localeCompare(b.created_at));
    },

    async finishPrintJobs(ids, ok, errorText) {
      const set_ = new Set(ids);
      const jobs = await load<PrintJob[]>("printJobs", []);
      const now = new Date().toISOString();
      await save(
        "printJobs",
        jobs.map((j) => (set_.has(j.id) ? { ...j, status: ok ? "done" : "failed", printed_at: now, error: ok ? null : errorText ?? null } : j)),
      );
    },

    async deletePrintJob(id) {
      const jobs = await load<PrintJob[]>("printJobs", []);
      await save("printJobs", jobs.filter((j) => j.id !== id));
    },

    async listPosSales() {
      return [];
    },

    async listPosSyncRuns() {
      return [];
    },

    async posStatus() {
      return { demo: true, serviceKey: false, apiKey: false, apiBase: false, adapterReady: false, goodsLogin: true, auto: demoAuto() };
    },

    async syncBixolonGoods() {
      // 체험 모드: 빅솔론에 접속하지 않아요 — 화면을 볼 수 있게 예시 결과만 남겨요
      const n = (await store.listProducts()).length;
      const result: GoodsSyncResult = { demo: true, rows: n, created: 0, updated: 0, synced: 0, skipped: [], failed: [] };
      const now = new Date().toISOString();
      demoGoodsRun = { id: "demo-goods", source: "bixolon-goods", started_at: now, finished_at: now, ok: true, fetched: n, inserted: 0, applied: 0, unmatched: 0, error: null };
      demoPhotoRun = { id: "demo-photos", source: "bixolon-images", started_at: now, finished_at: now, ok: true, fetched: 0, inserted: 0, applied: 0, unmatched: 0, error: null };
      demoPrinterRun = demoRun("bixolon-printer", {
        fetched: 1,
        error: encodePrinters([{ name: "영수증 프린터 (예시)", model: "SRP-330", device: "키오스크", status: "NORMAL", since: null }]),
      });
      return result;
    },

    async lastGoodsSync(kind = "goods") {
      if (kind === "printer") return demoPrinterRun;
      if (kind === "upload") return demoUploadRun;
      if (kind === "photo-up") return null;
      return kind === "images" ? demoPhotoRun : demoGoodsRun;
    },

    async kioskUploadCheck() {
      // 체험 모드: 빅솔론에 접속하지 않아요 — 화면을 볼 수 있게 ‘반영 필요’ 상품으로 예시만 만들어요
      const dirty = (await store.listProducts()).filter(needsKioskSync);
      return {
        demo: true,
        firstTime: demoUploadRun === null,
        max: 100,
        rows: dirty.map((p) => ({
          id: p.id,
          name: p.name,
          status: p.kiosk_code ? ("modify" as const) : ("create" as const),
          code: p.kiosk_code,
          changes: p.kiosk_code ? [{ label: "판매가", from: "빅솔론 값 (예시)", to: won(p.sale_price) }] : [],
          note: p.kiosk_code ? undefined : `${p.category || "기타"} · ${won(p.sale_price)}`,
          sig: `demo-${p.kiosk_changed_at}`,
        })),
      };
    },

    async kioskUploadApply(_unitPrice, picks) {
      await store.markKioskSynced(picks.map((k) => k.id));
      demoUploadRun = demoRun("bixolon-upload", { fetched: picks.length, applied: picks.length });
      return { demo: true, sent: picks.length, verified: picks.length, created: 0, same: 0, failed: [], warnings: [] };
    },

    async kioskUploadOne(productId) {
      const p = (await store.listProducts()).find((x) => x.id === productId);
      if (!p) throw new StoreError("상품을 찾지 못했어요.");
      await new Promise((r) => setTimeout(r, 900)); // 체험 모드: 올리는 동안의 화면을 볼 수 있게
      await store.markKioskSynced([productId]);
      demoUploadRun = demoRun("bixolon-upload", { fetched: 1, applied: 1, inserted: p.kiosk_code ? 0 : 1 });
      return { demo: true, sent: 1, verified: 1, created: p.kiosk_code ? 0 : 1, same: 0, failed: [], warnings: [], photo: p.image_path ? { ok: true } : undefined };
    },

    async kioskPhotoUpload() {
      return { demo: true, sent: 0, failed: 0, left: 0, note: "체험 모드라 빅솔론에 접속하지 않았어요." };
    },

    async posSync() {
      throw new StoreError("체험 모드에서는 빅솔론 매출을 받을 수 없어요. Supabase를 먼저 연결해 주세요.");
    },

    async setAutoStock(on) {
      demoAutoStock = on;
      return demoAuto();
    },

    async posLive(day) {
      // 체험 모드: 화면을 미리 볼 수 있게 샘플을 보여줘요 (빅솔론에 접속하지 않아요)
      const products = (await store.listProducts()).filter((p) => p.is_active).slice(0, 4);
      const items = products.map((p, i) => ({
        code: p.kiosk_code,
        name: p.name,
        qty: 4 - i,
        amount: (4 - i) * p.sale_price,
      }));
      items.push({ code: "S009999", name: "앱에 없는 샘플 상품", qty: 1, amount: 3000 });
      return { day, fetchedAt: new Date().toISOString(), items, sample: true };
    },

    async posSettle(start, end) {
      // 체험 모드: 분류명 앞글자(A/B)로 나뉘는 샘플 (빅솔론에 접속하지 않아요)
      const products = (await store.listProducts()).filter((p) => p.is_active).slice(0, 8);
      const items = products.map((p, i) => ({
        code: p.kiosk_code,
        name: p.name,
        category: /^[A-Za-z](?![A-Za-z])/.test(p.category) ? p.category : `${i % 2 ? "B" : "A"} ${p.category}`,
        qty: 8 - i,
        amount: (8 - i) * p.sale_price,
      }));
      items.push({ code: "S009999", name: "분류 없는 샘플 상품", category: "EVENT", qty: 1, amount: 3000 });
      return { start, end, fetchedAt: new Date().toISOString(), items, sample: true };
    },

    async posSold() {
      // 체험 모드: 화면을 미리 볼 수 있게 샘플이에요 (빅솔론에 접속하지 않아요). 빅솔론 코드가 없는 상품은 id로 적어요
      const products = (await store.listProducts()).filter((p) => p.is_active);
      const spans: PosSold["spans"] = { "1": {}, "7": {}, "30": {} };
      const monthly = [24, 17, 9, 0, 6, 3, 12, 0, 2, 1];
      products.forEach((p, i) => {
        const key = p.kiosk_code ?? p.id;
        const month = monthly[i % monthly.length];
        const week = Math.round(month / 4);
        const today = i % 3 === 0 ? Math.min(week, 2) : 0;
        if (month) spans["30"][key] = [month, month * p.sale_price];
        if (week) spans["7"][key] = [week, week * p.sale_price];
        if (today) spans["1"][key] = [today, today * p.sale_price];
      });
      return { day: kstToday(), fetchedAt: new Date().toISOString(), spans, sample: true };
    },

    async posReceipts(day) {
      // 체험 모드: 화면을 미리 볼 수 있게 샘플 영수증을 만들어요 (빅솔론에 접속하지 않아요)
      const products = (await store.listProducts()).filter((p) => p.is_active).slice(0, 5);
      const methods = ["카드", "카드", "카카오페이", "현금"];
      const hours = [10, 11, 13, 13, 14, 15, 15, 16, 18, 19, 20];
      const receipts = hours.map((h, i) => {
        const p = products[i % Math.max(products.length, 1)];
        const qty = (i % 3) + 1;
        const amount = qty * (p?.sale_price || 3000);
        const status = i === 4 ? "VOID" : i === 8 ? "RETURNED" : "PAID";
        return {
          id: `demo-${i}`,
          billNo: String(1000 + i),
          device: i % 2 ? "키오스크 2" : "키오스크 1",
          status,
          salesAmount: amount,
          paymentAmount: amount,
          discountAmount: 0,
          at: new Date(`${day}T${String(h).padStart(2, "0")}:${String((i * 7) % 60).padStart(2, "0")}:00+09:00`).toISOString(),
          cancelledAt: null,
          returnedAt: null,
          goods: [{ code: p?.kiosk_code ?? null, name: p?.name ?? "샘플 상품", qty, amount }],
          payments: [{ method: methods[i % methods.length], amount }],
        };
      });
      return { day, fetchedAt: new Date().toISOString(), receipts, sample: true };
    },

    async listOrders() {
      const list = await load<Order[]>("orders", []);
      return [...list]
        .map((o) => tidyOrder({ ...o, due_time: o.due_time ?? null }))
        .sort((a, b) => `${a.due_date} ${a.due_time ?? "99"}`.localeCompare(`${b.due_date} ${b.due_time ?? "99"}`));
    },

    async settleOrders(start) {
      const list = await load<Order[]>("orders", []);
      return list
        .filter((o) => o.status !== "canceled" && o.due_date >= start)
        .map((o) => tidyOrder({ ...o, due_time: o.due_time ?? null }));
    },

    async saveOrder(input, id) {
      const list = await load<Order[]>("orders", []);
      const now = new Date().toISOString();
      const doneAt = input.status ? (input.status === "done" ? now : null) : undefined;
      const paidAt = input.paid !== undefined ? { paid_at: input.paid ? now : null } : {};
      let result: Order;
      if (id) {
        const cur = list.find((o) => o.id === id);
        if (!cur) throw new StoreError("주문을 찾지 못했어요.");
        result = { ...cur, ...input, ...(doneAt !== undefined ? { done_at: doneAt } : {}), ...paidAt, updated_at: now };
        await save("orders", list.map((o) => (o.id === id ? result : o)));
      } else {
        result = {
          id: crypto.randomUUID(),
          status: "open",
          ship_date: null,
          carrier: null,
          tracking_no: null,
          logen_take_no: null,
          logen_status: null,
          logen_at: null,
          logen_msg: null,
          paid: false,
          paid_at: null,
          source_text: null,
          done_at: null,
          created_at: now,
          updated_at: now,
          ...input,
          ...(doneAt !== undefined ? { done_at: doneAt } : {}),
          ...paidAt,
        };
        await save("orders", [...list, result]);
      }
      return result;
    },

    async deleteOrder(id) {
      const list = await load<Order[]>("orders", []);
      await save("orders", list.filter((o) => o.id !== id));
    },

    async orderChat(message) {
      // 송장 안내문은 AI 없이 만들어요 (서버 주문 비서와 같은 글)
      const lines = message.split(/\n+/).map((l) => l.trim()).filter(Boolean);
      if (lines.length && lines.length <= 2 && isShipNoticeAsk(message)) {
        const n = buildShipNotice(lines.join(" "), await load<Order[]>("orders", []), kstToday());
        const note = shipNoticeNote(n);
        return { reply: `${n.text}${note ? `\n\n— — —\n${note}` : ""}`, changes: [], skipped: [], copy: n.text };
      }
      throw new StoreError("체험 모드에서는 주문 비서(AI)를 쓸 수 없어요. ‘직접 추가’로 넣어 보세요.");
    },

    async logenStatus() {
      return { configured: false, missing: [], env: "test" as const, relay: false, dryRun: false };
    },

    async logenRegister() {
      throw new StoreError("체험 모드에서는 로젠 접수를 할 수 없어요. 송장번호는 주문 고치기에서 직접 넣을 수 있어요.");
    },

    async logenSlips() {
      throw new StoreError("체험 모드에서는 로젠 송장번호를 가져올 수 없어요.");
    },

    async logenCheck() {
      throw new StoreError("체험 모드에서는 로젠에 연결할 수 없어요.");
    },

    // 매출 알림은 서버(빅솔론 확인·푸시 보내기)가 있어야 해서 체험 모드에선 안내만 해요
    async alertStatus(): Promise<AlertStatus> {
      return {
        ready: false,
        demo: true,
        message: "체험 모드에서는 매출 알림을 쓸 수 없어요. 가게 계정으로 로그인하면 돼요.",
        enabled: false,
        kakao: false,
        kakaoConnected: false,
        vapidPublicKey: null,
        myDevices: 0,
        allDevices: 0,
        bixolon: false,
        lastCheckAt: null,
        lastAlertAt: null,
        lastError: null,
      };
    },

    async setSalesAlerts(): Promise<AlertStatus> {
      throw new StoreError("체험 모드에서는 매출 알림을 쓸 수 없어요.");
    },

    async sendClosingNow(): Promise<ClosingSent> {
      throw new StoreError("체험 모드에서는 마감 요약을 보낼 수 없어요.");
    },

    async savePushSubscription() {
      throw new StoreError("체험 모드에서는 매출 알림을 쓸 수 없어요.");
    },

    async removePushSubscription() {},

    async testPush(): Promise<{ sent: number; failed: number; removed: number }> {
      throw new StoreError("체험 모드에서는 매출 알림을 쓸 수 없어요.");
    },

    async kakaoStatus() {
      return { configured: false, connected: false, cronReady: false, lastBriefOn: null, briefHour: 9 };
    },

    async kakaoConnectUrl() {
      throw new StoreError("체험 모드에서는 카카오톡 알림을 연결할 수 없어요. Supabase를 먼저 연결해 주세요.");
    },

    async kakaoTest() {
      throw new StoreError("체험 모드에서는 카카오톡 알림을 보낼 수 없어요.");
    },

    async kakaoSetHour() {
      throw new StoreError("체험 모드에서는 카카오톡 알림을 설정할 수 없어요.");
    },

    async kakaoBotStatus() {
      return { demo: true, secretConfigured: false, skillUrl: "", links: [] };
    },

    async kakaoBotCode() {
      throw new StoreError("체험 모드에서는 카카오 챗봇을 연결할 수 없어요. Supabase를 먼저 연결해 주세요.");
    },

    async kakaoBotUnlink() {
      throw new StoreError("체험 모드에서는 카카오 챗봇을 쓸 수 없어요.");
    },

    async cctvStatus() {
      return {
        ready: true,
        paired: demoCctv.paired,
        online: demoCctv.paired,
        seenAt: demoCctv.paired ? new Date().toISOString() : null,
        agent: demoCctv.paired ? { v: "체험", host: "체험 노트북", cams: [{ no: 1, name: "매장" }, { no: 2, name: "계산대" }] } : null,
        error: null,
        usedBytes: demoCctv.used,
        capBytes: 1610612736,
      };
    },

    async cctvPair() {
      demoCctv.paired = true;
      return btoa(JSON.stringify({ a: typeof window === "undefined" ? "" : window.location.origin, u: "demo", k: "demo", t: "0".repeat(64) }));
    },

    async cctvWatch(_cam, hd, since) {
      const base = { paired: demoCctv.paired, online: demoCctv.paired, error: null, capped: false, capBytes: 1610612736 };
      if (!demoCctv.paired) return { ...base, frameAt: null, image: null, usedBytes: demoCctv.used };
      const sec = Math.floor(Date.now() / 1000);
      if (sec !== demoCctv.frameSec) {
        demoCctv.frameSec = sec;
        demoCctv.frameAt = new Date(sec * 1000).toISOString();
      }
      const image = since === demoCctv.frameAt ? null : demoCctvFrame(hd);
      demoCctv.used += image?.length ?? 0;
      return { ...base, frameAt: demoCctv.frameAt, image, usedBytes: demoCctv.used };
    },

    async cctvStop() {},

    async cctvForget() {
      demoCctv.paired = false;
    },
  };
  return store;
}

export async function resetDemoData(empty: boolean) {
  if (empty) {
    await save("products", []);
    await save("suppliers", []);
  } else {
    const s = seed();
    await save("products", s.products);
    await save("suppliers", s.suppliers);
  }
  await save("moves", []);
  await save("sources", null);
  await save("price_logs", []);
}
