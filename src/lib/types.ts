export type Role = "admin" | "staff" | "pending";

export interface AppUser {
  id: string;
  username: string;
  display_name: string;
  role: Role;
}

/** 구매처 구분 — 온라인·네이버밴드·남도마켓·오프라인·기타 (v17). wholesale(도매)는 예전 값 */
export type SupplierKind = "online" | "band" | "namdo" | "offline" | "etc" | "wholesale";

export interface Supplier {
  id: string;
  name: string;
  kind: SupplierKind;
  website: string | null;
  contact: string | null;
  phone: string | null;
  order_note: string | null;
  memo: string | null;
  favorite: boolean;
  created_at: string;
  updated_at: string;
}

export type SupplierInput = Omit<Supplier, "id" | "created_at" | "updated_at">;

export interface Product {
  id: string;
  name: string;
  category: string;
  barcode: string | null;
  kiosk_code: string | null;
  supplier_id: string | null;
  purchase_url: string | null;
  supplier_sku: string | null;
  /** 1개당 원가 */
  cost_price: number;
  /** 1개당 판매가 */
  sale_price: number;
  /** 묶음(세트)으로 산 값 (v16) — 있으면 1개당 원가 = 세트 원가 ÷ 개수 */
  pack_cost?: number | null;
  /** 한 묶음에 몇 개 (v16) */
  pack_qty?: number | null;
  stock_qty: number;
  safety_stock: number;
  kiosk_track_stock: boolean;
  is_active: boolean;
  image_path: string | null;
  tags: string[];
  memo: string | null;
  name_en: string | null;
  name_zh: string | null;
  name_ja: string | null;
  description: string | null;
  description_en: string | null;
  description_zh: string | null;
  description_ja: string | null;
  kiosk_synced_at: string | null;
  /** 빅솔론에서 받은(또는 받아 본) 사진 번호 — 스키마 v20, 서버 사진 받기만 써요 */
  kiosk_image_id?: string | null;
  /** Last change to a field that goes into the kiosk Excel. */
  kiosk_changed_at: string;
  created_at: string;
  updated_at: string;
}

/** 상품 없이 만든 매장용 바코드 (스키마 v10) — 번호가 겹치지 않게 기록해 둬요 */
export interface BarcodeIssue {
  id: string;
  code: string;
  /** 라벨에 찍을 이름 (선택) */
  name: string | null;
  /** 라벨에 찍을 가격 (선택) */
  price: number | null;
  memo: string | null;
  /** 나중에 상품에 붙이면 */
  product_id: string | null;
  created_at: string;
  /** 목록에서 지운 때 (v13) — 번호는 계속 ‘쓴 번호’로 남아요 */
  hidden_at?: string | null;
}

/** 바코드 만들기 — code를 주면 그 번호 하나, 없으면 다음 매장용 번호(200…)로 count개 */
/** 라벨 글자 한 덩이(이름·가격)의 글꼴과 크기 — size는 pt, null이면 라벨 크기에 맞춰 자동 */
export interface LabelTextDesign {
  font: string;
  size: number | null;
}

/** 라벨 모양 하나(바코드 라벨 / 이름+가격만)의 디자인 */
export interface LabelStyleDesign {
  name: LabelTextDesign;
  price: LabelTextDesign;
  /** 바코드 밑 번호 (바코드 라벨만) — 글꼴은 가격과 같아요 */
  code: { size: number | null };
  /** 라벨에 넣는 그림 (이름+가격만 라벨, 2026-12-02) — 없으면 null */
  image?: LabelImageDesign | null;
}

/** 라벨 그림 — 라벨 프린터는 검은 점·흰 점만 찍어서, 인쇄할 때 ‘선만’ 또는 ‘점 무늬’로 바꿔요 */
export interface LabelImageDesign {
  /** 그림 (PNG/JPEG data URL, 가로·세로 400px 이하로 줄여 저장) */
  src: string;
  /** 왼쪽 · 오른쪽 · 그림만(라벨 가득) */
  position: "left" | "right" | "full";
  /** 선만(또렷, 로고·캐릭터) · 점 무늬(명암, 사진) */
  mode: "line" | "dots";
  /** 진하기 0~100 (높을수록 더 까맣게), 기본 50 */
  darkness: number;
  /** 그림 칸 너비 — 라벨 가로의 % (25~60), 그림만이면 안 써요 */
  width: number;
}

/** 가게 공통 라벨 디자인 (v14, app_settings.label_design) — 폰에서 정하면 노트북도 똑같이 뽑아요 */
export interface LabelDesign {
  label: LabelStyleDesign;
  price: LabelStyleDesign;
}

export interface BarcodeIssueInput {
  name: string | null;
  price: number | null;
  memo?: string | null;
  /** 직접 정한 번호 (숫자·영문·-, 3~30자) */
  code?: string | null;
  /** 자동 번호로 몇 개 (1~50) */
  count?: number;
  /** 자동 번호 자릿수 (8 · 10 · 12 · 13, 기본 13) */
  length?: number;
}

export type ProductInput = Omit<
  Product,
  "id" | "created_at" | "updated_at" | "kiosk_synced_at" | "kiosk_changed_at" | "kiosk_image_id"
>;

/** What the AI read from a product photo. Prices and barcodes are never guessed. */
export interface AiProductDraft {
  name: string;
  category: string;
  tags: string[];
  description: string;
  name_en: string;
  name_zh: string;
  name_ja: string;
  description_en: string;
  description_zh: string;
  description_ja: string;
  /** Something the owner should double-check (empty when there's nothing to flag). */
  note: string;
  /** Only from a supplier link: price shown on the page, in won (0 when not in KRW). */
  cost_price?: number;
  /** Only from a supplier link: the seller's product name / option / number. */
  supplier_sku?: string;
}

export interface PromoRequest {
  name: string;
  category: string;
  sale_price: number;
  tags: string[];
  description: string | null;
  /** What the owner wants to stress, e.g. "오늘 입고", "1+1". */
  focus: string;
}

export interface PromoDraft {
  instagram: { text: string; hashtags: string[] };
  daangn: { title: string; text: string };
  kakao: { text: string };
}

/** Numbers computed in the app from products and stock moves; the AI only writes about them. */
export interface ReportFacts {
  period_days: number;
  from: string;
  to: string;
  /** False when no 출고/판매 was recorded at all, so sales-based advice is meaningless. */
  has_outflow: boolean;
  totals: {
    active_products: number;
    out_of_stock: number;
    low_stock: number;
    stock_cost: number;
    avg_margin_rate: number;
    out_qty: number;
    est_revenue: number;
    est_profit: number;
    in_qty: number;
    in_amount: number;
    new_products: number;
  };
  top_movers: { name: string; category: string; out_qty: number; est_revenue: number; margin_rate: number; stock: number }[];
  reorder: { name: string; stock: number; safety_stock: number; out_qty: number; suggest_qty: number; supplier: string }[];
  slow_movers: { name: string; stock: number; stock_cost: number; days_since_created: number }[];
  low_margin: { name: string; cost_price: number; sale_price: number; margin_rate: number }[];
  new_products: { name: string; category: string; sale_price: number; tags: string[] }[];
}

export interface AiReport {
  headline: string;
  summary: string;
  good: string[];
  watch: string[];
  reorder: { name: string; qty: number; reason: string }[];
  todo: string[];
  /** Instagram post introducing this period's new products ("" when there were none). */
  new_arrivals_post: string;
}

export type MoveKind = "in" | "out" | "adjust" | "sale";

export interface StockMove {
  id: string;
  product_id: string;
  kind: MoveKind;
  qty: number;
  unit_cost: number | null;
  supplier_id: string | null;
  memo: string | null;
  created_by_name: string | null;
  created_at: string;
}

export interface MoveInput {
  product_id: string;
  kind: MoveKind;
  /** Signed change in stock (e.g. +10 for 입고, -1 for 출고). */
  qty: number;
  unit_cost?: number | null;
  supplier_id?: string | null;
  memo?: string | null;
  /** Also overwrite the product's cost_price with unit_cost. */
  update_cost?: boolean;
}

/** 상품 × 거래처 한 줄: 그 거래처에서 사는 최근 개당 가격 (같은 상품도 거래처마다 달라요) */
export interface ProductSource {
  id: string;
  product_id: string;
  supplier_id: string;
  /** 최근 개당 매입가 (모르면 null) */
  price: number | null;
  /** 그 가격을 확인한 때 */
  price_at: string | null;
  purchase_url: string | null;
  supplier_sku: string | null;
  /** 최소 주문 수량, 묶음 단위 같은 메모 */
  memo: string | null;
  created_at: string;
  updated_at: string;
}

export type PriceSource = "manual" | "stock_in" | "chatbot" | "import";

export interface PriceLog {
  id: string;
  product_id: string;
  supplier_id: string;
  price: number;
  source: PriceSource;
  memo: string | null;
  created_by_name: string | null;
  noted_at: string;
}

export interface PriceInput {
  product_id: string;
  supplier_id: string;
  price: number;
  purchase_url?: string | null;
  supplier_sku?: string | null;
  memo?: string | null;
  /** 상품의 ‘지금 원가’도 이 가격으로 바꿔요 */
  set_cost?: boolean;
}

export type SourcePatch = Partial<Pick<ProductSource, "purchase_url" | "supplier_sku" | "memo">>;

/** 카카오 챗봇 연결 상태 (더보기 → 카카오 챗봇) */
export interface KakaoBotStatus {
  demo?: boolean;
  /** Vercel에 KAKAO_SKILL_SECRET 이 있는지 (없으면 챗봇이 답하지 않아요) */
  secretConfigured: boolean;
  /** 챗봇 스킬 주소 (오픈빌더에 넣을 값) */
  skillUrl: string;
  /** 연결된 카카오 사용자. 관리자는 전체, 직원은 자기 것만 */
  links: { key: string; name: string; role: Role; linked_at: string; last_seen_at: string | null; mine: boolean }[];
}

export interface Member extends AppUser {
  created_at: string;
}

export interface MemberInput {
  username: string;
  password: string;
  display_name: string;
  role: Role;
}

export type BulkProductRow = Partial<ProductInput> & { id?: string; name: string };

export type PrintStyle = "label" | "price";
export type PrintStatus = "pending" | "printing" | "done" | "failed";

export interface PrintJob {
  id: string;
  /** 상품 라벨이면 상품 id, 상품 없이 만든 바코드면 null (v12) */
  product_id: string | null;
  /** 상품 없이 만든 바코드 (v12, barcode_issues.id) */
  issue_id?: string | null;
  copies: number;
  style: PrintStyle;
  status: PrintStatus;
  requested_by_name: string | null;
  error: string | null;
  created_at: string;
  claimed_at: string | null;
  printed_at: string | null;
  /** 보낸 노트북 (v11, 비어 있으면 아무 노트북이나) */
  station_id?: string | null;
}

/** 라벨을 뽑는 노트북 (v11) — last_seen_at이 최근이면 ‘자동 인쇄 켜짐’ */
export interface PrintStation {
  id: string;
  name: string;
  last_seen_at: string | null;
  created_at: string;
}

/** 인쇄 대기열에 넣을 것 — 상품(product_id) 또는 상품 없이 만든 바코드(issue_id, v12) 하나 */
export interface PrintRequest {
  product_id?: string;
  issue_id?: string;
  copies: number;
  style: PrintStyle;
}

export interface PosSale {
  id: string;
  source: string;
  external_id: string;
  sold_at: string;
  product_code: string | null;
  barcode: string | null;
  product_name: string;
  qty: number;
  amount: number;
  payment: string | null;
  product_id: string | null;
  stock_applied_at: string | null;
  created_at: string;
}

export interface PosSyncRun {
  id: string;
  source: string;
  started_at: string;
  finished_at: string | null;
  ok: boolean | null;
  fetched: number;
  inserted: number;
  applied: number;
  unmatched: number;
  error: string | null;
}

/** 빅솔론 상품 목록 자동 맞추기 결과 (2026-12-05) */
export interface GoodsSyncResult {
  /** 빅솔론 엑셀 상품 줄 수 */
  rows: number;
  created: number;
  updated: number;
  /** 값은 같았고 ‘반영 필요’만 풀어 준 상품 */
  synced: number;
  /** 건너뜀 (반영 필요인데 값이 다름, 바코드 겹침 …) */
  skipped: { name: string; why: string }[];
  /** 넣다가 실패 */
  failed: { name: string; why: string }[];
  /** 빅솔론 상품 사진 받기 (같은 로그인으로, 하루 100장까지) */
  photos?: PhotoSyncResult;
  /** 프린터 상태 (같은 로그인으로 한 번) */
  printers?: PrinterCheck;
  demo?: boolean;
}
/** 빅솔론 관리자 사이트 작업 기록 종류 (pos_sync_runs.source) */
export type KioskRunKind = "goods" | "images" | "printer" | "upload" | "photo-up";
/** 빅솔론 프린터 상태 한 번 읽은 결과 */
export interface PrinterCheck {
  printers: import("./kioskPrinter").KioskPrinter[];
  /** 알릴 프린터 (용지 부족·없음·덮개·오류로 바뀐 것) */
  alerts: import("./kioskPrinter").KioskPrinter[];
  /** 못 읽은 까닭 */
  error?: string;
}

/** 빅솔론에 바로 올리기 — 미리 확인 한 줄 */
export interface KioskUploadRow {
  /** 상품 id */
  id: string;
  name: string;
  /** create = 빅솔론에 새로 · modify = 고치기 · same = 값이 이미 같아요 · error = 못 올려요 */
  status: "create" | "modify" | "same" | "error";
  /** 고칠 빅솔론 상품 코드 (새로 만들 땐 null) */
  code: string | null;
  /** 바뀌는 칸: 빅솔론 지금 값 → 올릴 값 */
  changes: { label: string; from: string; to: string }[];
  /** 못 올리는 까닭 */
  why?: string;
  /** 참고 (코드가 없어서 이름·바코드로 찾은 상품 등) */
  note?: string;
  /** 미리 확인한 값 그대로인지 올릴 때 다시 맞춰 보는 표시 */
  sig: string;
}
export interface KioskUploadPreview {
  rows: KioskUploadRow[];
  /** 아직 한 번도 올려 본 적이 없어요 → 처음엔 1개만 */
  firstTime: boolean;
  /** 한 번에 올릴 수 있는 수 */
  max: number;
  demo?: boolean;
}
export interface KioskUploadResult {
  /** 빅솔론에 보낸 상품 */
  sent: number;
  /** 다시 받아서 값이 맞는 걸 확인한 상품 (반영 완료로 바뀜) */
  verified: number;
  /** 그중 빅솔론에 새로 생긴 상품 */
  created: number;
  /** 값이 이미 같아서 반영 완료로만 바꾼 상품 */
  same: number;
  failed: { name: string; why: string }[];
  /** 꼭 읽어야 하는 안내 (올리지 않은 상품이 바뀜 등) */
  warnings: string[];
  /** 상품 하나를 바로 올릴 때만: 앱 사진도 같이 올렸는지 (올릴 사진이 없거나 빅솔론에 이미 사진이 있으면 없음) */
  photo?: { ok: boolean; why?: string };
  demo?: boolean;
}
export interface KioskPhotoUploadResult {
  /** 올리고 빅솔론에서 확인한 사진 */
  sent: number;
  failed: number;
  /** 아직 안 올린 사진 */
  left: number;
  note?: string;
  demo?: boolean;
}

/** 빅솔론 상품 사진 받기 결과 (2026-12-05) */
export interface PhotoSyncResult {
  saved: number;
  failed: number;
  /** 아직 못 받은 사진 (다음 아침에 이어서) */
  left: number;
  /** 안내 (DB 업데이트 필요, 오늘 몫 끝, 빅솔론이 막음, 못 받은 상품 …) */
  note?: string;
}

export interface PosStatus {
  demo?: boolean;
  serviceKey: boolean;
  apiKey: boolean;
  apiBase: boolean;
  adapterReady: boolean;
  /** 빅솔론 관리자 사이트 아이디·비밀번호가 있어 상품 엑셀을 바로 받을 수 있는지 (2026-12-05) */
  goodsLogin?: boolean;
  /** 재고 자동 차감 (스키마 v21) */
  auto?: AutoStockStatus;
}

/** 재고 자동 차감 — 10분마다 빅솔론 판매를 확인해 재고에 반영 (스키마 v21, 2026-12-05) */
export interface AutoStockStatus {
  /** v21 칸이 있는지 */
  ready: boolean;
  on: boolean;
  /** 마지막으로 빅솔론을 확인한 시각 (10분마다) */
  checkedAt: string | null;
  /** 마지막으로 재고에 반영한 시각 */
  lastAt: string | null;
  lastError: string | null;
}

/** 빅솔론에서 바로 받아 본 하루치 상품별 판매 (저장 안 함) */
export interface PosLiveItem {
  code: string | null;
  name: string;
  qty: number;
  amount: number;
}

export interface PosLive {
  day: string;
  fetchedAt: string;
  items: PosLiveItem[];
  sample?: boolean;
  /** 이번에 이름이 같아서 빅솔론 코드를 붙인 앱 상품 수 */
  linked?: number;
  /** 앱에 없어서 자동 등록한 빅솔론 상품 수 */
  created?: number;
  /** 빅솔론에서 바뀐 판매가·이름을 앱에도 맞춘 상품 수 */
  followed?: number;
}

/** 정산용 기간 판매 (빅솔론 상품별 합계 + 상품 분류명) */
export interface PosSettleItem {
  code: string | null;
  name: string;
  /** 빅솔론 상품 분류명 (예: "A 실크플라워", "B 인형") */
  category: string;
  qty: number;
  amount: number;
}

export interface PosSettle {
  start: string;
  end: string;
  fetchedAt: string;
  items: PosSettleItem[];
  sample?: boolean;
}

/**
 * 상품별 팔린 개수 — 빅솔론 상품별 합계를 오늘·7일·30일로 받은 것 (저장 안 함).
 * 계산·찾기는 `src/lib/sold.ts`.
 */
export interface PosSold {
  /** 한국 날짜 오늘 (YYYY-MM-DD) = 기간의 끝 */
  day: string;
  fetchedAt: string;
  /** 기간(오늘 포함 며칠) → 빅솔론 상품 코드 → [개수, 금액] */
  spans: Record<"1" | "7" | "30", Record<string, [number, number]>>;
  sample?: boolean;
}

/** 빅솔론 영수증(건별 매출) — 보기 전용으로 정리한 모양 */
export interface PosReceiptGoods {
  code: string | null;
  name: string;
  qty: number;
  amount: number;
}

export interface PosReceiptPayment {
  /** 카드, 현금, 간편결제 등 (빅솔론 값을 한국어로) */
  method: string;
  amount: number;
}

export interface PosReceipt {
  id: string;
  billNo: string | null;
  device: string | null;
  /** PAID 결제 · VOID 취소 · RETURNED 반품 (그 밖의 값은 그대로) */
  status: string;
  salesAmount: number;
  paymentAmount: number;
  discountAmount: number;
  /** 결제(없으면 주문) 시각 ISO */
  at: string | null;
  cancelledAt: string | null;
  returnedAt: string | null;
  goods: PosReceiptGoods[];
  payments: PosReceiptPayment[];
}

export interface PosReceiptsDay {
  day: string;
  fetchedAt: string;
  receipts: PosReceipt[];
  /** 빅솔론 응답의 칸 이름들(값 없이) — 칸 이름이 문서와 다를 때 맞추는 용도 */
  fieldKeys?: { receipt: string[]; goods: string[]; payments: string[] };
  sample?: boolean;
  linked?: number;
}

/** 매출 알림 상태 (스키마 v15) */
export interface AlertStatus {
  /** v15 표가 있는지 */
  ready: boolean;
  /** 가게 매출 알림이 켜져 있는지 (관리자가 켜요) */
  enabled: boolean;
  /** 카톡 ‘나에게 보내기’로도 */
  kakao: boolean;
  kakaoConnected: boolean;
  /** 웹 푸시 공개 열쇠 (VAPID) */
  vapidPublicKey: string | null;
  /** 내가 알림 받는 기기 수 / 가게 전체 */
  myDevices: number;
  allDevices: number;
  /** 빅솔론 매장키가 있는지 */
  bixolon: boolean;
  lastCheckAt: string | null;
  lastAlertAt: string | null;
  lastError: string | null;
  /** 하루 마감 요약 (스키마 v22) — null이면 DB 업데이트 전 */
  closing?: ClosingStatus | null;
  /** 체험 모드 / DB 업데이트 필요 등 */
  demo?: boolean;
  message?: string;
}

/** 하루 마감 요약 설정·상태 (스키마 v22) */
export interface ClosingStatus {
  on: boolean;
  /** 보내는 한국 시각 (0~5시면 방금 끝난 어제 것) */
  hour: number;
  /** 마지막으로 보낸(시도한) 날 YYYY-MM-DD */
  lastDay: string | null;
  lastAt: string | null;
  lastError: string | null;
}

/** ‘지금 보내 보기’ 결과 */
export interface ClosingSent {
  /** 글 전체가 간 곳 — 카톡이 됐으면 kakao (폰 알림도 같이 가요), 아니면 폰 알림만 */
  via: "kakao" | "push";
  /** 폰 알림을 받은 내 기기 수 (카톡 ‘나에게 보내기’는 알림이 안 떠서 같이 보내요) */
  pushed: number;
  /** 보낸 글 */
  text: string;
  /** 카톡으로 못 보내서 폰 알림으로 보냈을 때의 까닭 */
  note?: string;
}

export interface PosSyncResult {
  fetched: number;
  inserted: number;
  matched: number;
  applied: number;
  unmatched: number;
  days?: string[];
  linked?: number;
  /** 빅솔론 판매에 나와서 앱에 자동 등록한 상품 수 */
  created?: number;
  /** 빅솔론에서 바뀐 판매가·이름을 앱에도 맞춘 상품 수 */
  followed?: number;
}

/** 예약 주문 (꽃다발 등) */
export type OrderMethod = "pickup" | "delivery";
export type OrderStatus = "open" | "done" | "canceled";
export type LogenStatus = "registered" | "slip_ready" | "failed";

export interface Order {
  id: string;
  customer: string;
  item: string;
  price: number;
  /** YYYY-MM-DD (픽업일 / 택배 도착 희망일) */
  due_date: string;
  /** 픽업 시간 "HH:MM" (한국 시각, 없으면 null) */
  due_time: string | null;
  /** 택배 출고일(보내는 날) YYYY-MM-DD — 택배만, 없으면 null (스키마 v7) */
  ship_date: string | null;
  /** 택배사 (로젠 · 우체국 · CJ대한통운 …) — 스키마 v8 */
  carrier: string | null;
  /** 송장번호 — 스키마 v8 */
  tracking_no: string | null;
  /** 로젠 API로 접수한 주문번호(fixTakeNo) */
  logen_take_no: string | null;
  /** 로젠 접수 상태: registered(송장 출력 전) · slip_ready(송장번호 받음) · failed */
  logen_status: LogenStatus | null;
  logen_at: string | null;
  /** 로젠 마지막 안내·오류 */
  logen_msg: string | null;
  /** 입금 확인 — true 입금 완료 · false 입금 전 · null 기록 없음(v9 전 주문) (스키마 v9) */
  paid: boolean | null;
  paid_at: string | null;
  method: OrderMethod;
  status: OrderStatus;
  memo: string | null;
  contact: string | null;
  address: string | null;
  source_text: string | null;
  done_at: string | null;
  created_at: string;
  updated_at: string;
}

export type OrderInput = Pick<
  Order,
  "customer" | "item" | "price" | "due_date" | "due_time" | "method" | "memo" | "contact" | "address"
> & {
  status?: OrderStatus;
  /** 넣지 않으면 그대로 둬요 (null = 지우기) — 예전 DB(v6)에서도 저장되게 */
  ship_date?: string | null;
  /** 택배사·송장번호 — 넣지 않으면 그대로 (v8 전 DB에서도 저장되게) */
  carrier?: string | null;
  tracking_no?: string | null;
  /** 입금 확인 — 넣지 않으면 그대로 (v9 전 DB에서도 저장되게). paid_at은 저장할 때 같이 */
  paid?: boolean;
};

export type OrderChangeOp = "create" | "update" | "complete" | "reopen" | "cancel";

export interface OrderChatTurn {
  role: "user" | "assistant";
  text: string;
}

export interface OrderChatResult {
  reply: string;
  changes: { op: OrderChangeOp; order: Order }[];
  skipped: string[];
  /** 손님께 그대로 보낼 글 (송장 안내문) — 있으면 ‘복사’ 버튼 */
  copy?: string;
}

/** 로젠택배 API 준비 상태 (값은 안 보내고 있음/없음만) */
export interface LogenInfo {
  /** 접수에 필요한 값이 다 있는지 */
  configured: boolean;
  /** 아직 없는 Vercel 환경변수 이름 */
  missing: string[];
  env: "test" | "prod";
  /** 궁중수라간 서버(고정 IP)를 거쳐 부르는지 */
  relay: boolean;
  /** 시험 모드 — 로젠에 보내지 않고 가짜 결과 */
  dryRun: boolean;
}

/** 로젠 접수 · 송장번호 가져오기 결과 */
export interface LogenRun {
  /** 접수했거나 송장번호를 받은 주문 */
  done: { id: string; customer: string; tracking_no: string | null }[];
  /** 접수는 됐는데 아직 송장 출력 전 (송장번호 없음) */
  waiting: { id: string; customer: string }[];
  failed: { id: string; customer: string; message: string }[];
}

/** 로젠 연결 확인 (계약 운임 조회) */
export interface LogenCheck {
  ok: boolean;
  env: "test" | "prod";
  message: string;
  fares: { box: string; fare: number }[];
}

export interface KakaoStatus {
  /** Vercel에 KAKAO_REST_API_KEY 가 있는지 */
  configured: boolean;
  /** 카카오 계정이 연결돼 토큰이 저장됐는지 */
  connected: boolean;
  /** 매일 알림(CRON_SECRET)이 켜질 준비가 됐는지 */
  cronReady: boolean;
  lastBriefOn: string | null;
  /** 알림 보낼 한국 시각 (0~23시) */
  briefHour: number;
}

/** 매장 CCTV (v18) — 매장 노트북 프로그램이 Tapo 카메라를 읽어 볼 때만 1초에 한 장씩 올려요 */
export interface CctvCam {
  no: number;
  name: string;
}

export interface CctvStatus {
  /** v18 함수가 있는지 (없으면 /setup에서 DB 업데이트) */
  ready: boolean;
  /** 노트북 연결 열쇠를 만들었는지 */
  paired: boolean;
  /** 노트북이 45초 안에 신호를 보냈는지 */
  online: boolean;
  seenAt: string | null;
  /** 노트북 프로그램이 알려 준 것 */
  agent: { v?: string; host?: string; cams?: CctvCam[] } | null;
  /** 최근 10분 안의 문제 (카메라 비밀번호가 틀렸어요 …) */
  error: string | null;
  /** 이번 달(한국) CCTV로 보여 준 양과 한도 (바이트) */
  usedBytes: number;
  capBytes: number;
}

export interface CctvView {
  paired: boolean;
  online: boolean;
  /** 최근 30초 안의 노트북 문제 */
  error: string | null;
  /** 지금 화면의 사진 시각 */
  frameAt: string | null;
  /** since 뒤 새 사진 (base64 JPEG) — 없으면 null */
  image: string | null;
  /** 이번 달 한도를 다 써서 멈췄어요 */
  capped: boolean;
  usedBytes: number;
  capBytes: number;
}
