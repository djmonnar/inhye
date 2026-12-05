// Vercel에 붙여 넣은 값 끝에 줄바꿈이 붙어 있을 수 있어요 (브라우저는 넘어가지만 노트북 PowerShell은 주소를 못 읽어요)
export const SUPABASE_URL = (process.env.NEXT_PUBLIC_SUPABASE_URL ?? "").trim();
export const SUPABASE_KEY = (
  process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ??
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ??
  ""
).trim();

/** Without Supabase settings the app runs in a device-local demo mode. */
export const IS_DEMO = !SUPABASE_URL || !SUPABASE_KEY;

export const LOGIN_DOMAIN =
  process.env.NEXT_PUBLIC_LOGIN_EMAIL_DOMAIN || "inhye.local";

export const APP_NAME = "포포하우스";
export const SHOP_NAME = process.env.NEXT_PUBLIC_SHOP_NAME || "포포하우스";

export const IMAGE_BUCKET = "product-images";
/** 빅솔론 상품 사진을 하루에 받는 수 (사장님 결정 2026-12-05 — 서버 goods-photos.ts·엑셀 화면 공용) */
export const BIXOLON_PHOTOS_PER_DAY = 100;

/** Supabase project ref, used to deep-link into the dashboard. */
export const SUPABASE_REF = (() => {
  try {
    return new URL(SUPABASE_URL).hostname.split(".")[0];
  } catch {
    return "";
  }
})();
