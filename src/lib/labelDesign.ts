import type { LabelDesign, LabelImageDesign, LabelStyleDesign, LabelTextDesign } from "./types";

/**
 * 라벨 글꼴 — 모두 상업적으로도 무료(SIL OFL)인 한글 글꼴이에요.
 * 프리텐다드·주아는 앱에 들어 있고, 나머지는 고르면 그때 구글 폰트에서 필요한 글자 조각만 받아요.
 */
export interface LabelFont {
  id: string;
  /** 화면에 보일 이름 */
  name: string;
  /** CSS font-family */
  family: string;
  /** 구글 폰트 css2의 family 값 (없으면 앱에 이미 있어요) */
  google?: string;
  /** 이름 글자 굵기 */
  weight: number;
  /** 가격 글자 굵기 (더 굵게 있는 글꼴만 더 굵게) */
  heavy: number;
  /** 한 줄 설명 */
  note: string;
}

export const LABEL_FONTS: LabelFont[] = [
  { id: "pretendard", name: "프리텐다드", family: "Pretendard Variable", weight: 700, heavy: 800, note: "기본 · 깔끔" },
  { id: "noto-sans", name: "본고딕", family: "Noto Sans KR", google: "Noto+Sans+KR:wght@700;800", weight: 700, heavy: 800, note: "또렷한 고딕" },
  { id: "nanum-gothic", name: "나눔고딕", family: "Nanum Gothic", google: "Nanum+Gothic:wght@700;800", weight: 700, heavy: 800, note: "익숙한 고딕" },
  { id: "black-han-sans", name: "검은고딕", family: "Black Han Sans", google: "Black+Han+Sans", weight: 400, heavy: 400, note: "아주 굵게" },
  { id: "do-hyeon", name: "도현", family: "Do Hyeon", google: "Do+Hyeon", weight: 400, heavy: 400, note: "굵은 제목" },
  { id: "jua", name: "주아", family: "Jua", weight: 400, heavy: 400, note: "동글동글" },
  { id: "gowun-dodum", name: "고운돋움", family: "Gowun Dodum", google: "Gowun+Dodum", weight: 400, heavy: 400, note: "부드럽게" },
  { id: "nanum-myeongjo", name: "나눔명조", family: "Nanum Myeongjo", google: "Nanum+Myeongjo:wght@700;800", weight: 700, heavy: 800, note: "명조" },
  { id: "gowun-batang", name: "고운바탕", family: "Gowun Batang", google: "Gowun+Batang:wght@700", weight: 700, heavy: 700, note: "감성 명조" },
  { id: "gaegu", name: "개구", family: "Gaegu", google: "Gaegu:wght@700", weight: 700, heavy: 700, note: "손글씨" },
  { id: "nanum-pen", name: "나눔손글씨 펜", family: "Nanum Pen Script", google: "Nanum+Pen+Script", weight: 400, heavy: 400, note: "펜 손글씨" },
  { id: "hi-melody", name: "하이멜로디", family: "Hi Melody", google: "Hi+Melody", weight: 400, heavy: 400, note: "귀여운 손글씨" },
];

export const DEFAULT_FONT = "pretendard";

export const fontById = (id: string | null | undefined): LabelFont => LABEL_FONTS.find((f) => f.id === id) ?? LABEL_FONTS[0];

/** 캔버스·화면에 쓸 font 값 (글꼴이 아직 없으면 프리텐다드로) */
export const fontCss = (font: LabelFont, weight: number, sizePx: number) =>
  `${weight} ${sizePx}px "${font.family}", "Pretendard Variable", sans-serif`;

const loading = new Map<string, Promise<void>>();

/** 글꼴 CSS를 한 번만 붙이고 다 읽을 때까지 기다려요 (못 읽어도 8초 뒤엔 그냥 진행 — 프리텐다드로 나와요) */
export function loadFontCss(font: LabelFont): Promise<void> {
  if (!font.google || typeof document === "undefined") return Promise.resolve();
  let p = loading.get(font.id);
  if (!p) {
    p = new Promise<void>((resolve) => {
      const link = document.createElement("link");
      link.rel = "stylesheet";
      link.href = `https://fonts.googleapis.com/css2?family=${font.google}&display=swap`;
      link.onload = () => resolve();
      link.onerror = () => resolve();
      setTimeout(resolve, 8000);
      document.head.appendChild(link);
    });
    loading.set(font.id, p);
  }
  return p;
}

/** 글자 크기로 고를 수 있는 범위 (pt) — 40×20 라벨에서 자동은 이름 약 11pt, 가격 약 18pt */
export const PT_MIN = 6;
export const PT_MAX = 40;

const auto = (font = DEFAULT_FONT): LabelTextDesign => ({ font, size: null });
const autoStyle = (): LabelStyleDesign => ({ name: auto(), price: auto(), code: { size: null }, image: null });

export const DEFAULT_DESIGN: LabelDesign = { label: autoStyle(), price: autoStyle() };

const cleanSize = (v: unknown): number | null =>
  typeof v === "number" && Number.isFinite(v) ? Math.min(PT_MAX, Math.max(PT_MIN, Math.round(v * 2) / 2)) : null;

const cleanText = (v: unknown): LabelTextDesign => {
  const o = (v ?? {}) as Partial<LabelTextDesign>;
  return { font: fontById(o.font).id, size: cleanSize(o.size) };
};

/** 그림은 data URL만, 너무 크면(약 600KB 넘게) 버려요 — 디자인은 노트북이 뽑을 때마다 읽어서 가볍게 */
export const IMAGE_MAX_CHARS = 600_000;
const clamp = (v: unknown, lo: number, hi: number, d: number) =>
  typeof v === "number" && Number.isFinite(v) ? Math.min(hi, Math.max(lo, Math.round(v))) : d;

export const DEFAULT_IMAGE: Omit<LabelImageDesign, "src"> = { position: "left", mode: "line", darkness: 50, width: 38 };

const cleanImage = (v: unknown): LabelImageDesign | null => {
  const o = (v ?? null) as Partial<LabelImageDesign> | null;
  if (!o || typeof o.src !== "string" || !/^data:image\/(png|jpeg|webp);base64,/.test(o.src) || o.src.length > IMAGE_MAX_CHARS) return null;
  return {
    src: o.src,
    position: o.position === "right" || o.position === "full" ? o.position : "left",
    mode: o.mode === "dots" ? "dots" : "line",
    darkness: clamp(o.darkness, 0, 100, DEFAULT_IMAGE.darkness),
    width: clamp(o.width, 25, 60, DEFAULT_IMAGE.width),
  };
};

const cleanStyle = (v: unknown): LabelStyleDesign => {
  const o = (v ?? {}) as Partial<LabelStyleDesign>;
  return {
    name: cleanText(o.name),
    price: cleanText(o.price),
    code: { size: cleanSize(o.code?.size) },
    image: cleanImage(o.image),
  };
};

/** DB에서 온 값(없거나 모양이 틀려도)을 안전한 디자인으로 */
export function normalizeDesign(v: unknown): LabelDesign {
  const o = (v ?? {}) as Partial<LabelDesign>;
  return { label: cleanStyle(o.label), price: cleanStyle(o.price) };
}

/** 디자인이 기본(전부 프리텐다드·자동)인지 */
export const isDefaultDesign = (d: LabelDesign) => JSON.stringify(normalizeDesign(d)) === JSON.stringify(DEFAULT_DESIGN);
