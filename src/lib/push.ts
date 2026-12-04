/**
 * 매출 알림 — 이 기기에서 웹 푸시 받기 (2026-12-04)
 * 아이폰: iOS 16.4 이상 + 사파리 ‘홈 화면에 추가’한 앱으로 열었을 때만 돼요. 카톡 안 브라우저는 안 돼요.
 */

export type PushSupport =
  | "ok"
  /** 아이폰인데 홈 화면 앱이 아니라 사파리 등으로 열었어요 */
  | "ios-browser"
  /** 카톡·인스타 등 앱 안 브라우저 */
  | "in-app"
  /** 알림을 거절해 둔 상태 */
  | "denied"
  /** 이 브라우저는 안 돼요 (오래된 iOS 등) */
  | "unsupported";

export const isIOS = () =>
  typeof navigator !== "undefined" &&
  (/iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1));

const isStandalone = () =>
  window.matchMedia("(display-mode: standalone)").matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;

export function pushSupport(): PushSupport {
  if (typeof window === "undefined") return "unsupported";
  if (/KAKAOTALK|Instagram|FBAN|FBAV|NAVER\(inapp|Line\/|DaumApps/i.test(navigator.userAgent)) return "in-app";
  if (isIOS() && !isStandalone()) return "ios-browser";
  if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) return "unsupported";
  if (Notification.permission === "denied") return "denied";
  return "ok";
}

/** 기기 이름 (알림 받는 기기 목록용) */
export function deviceName(): string {
  const ua = navigator.userAgent;
  if (/iPad/.test(ua)) return "아이패드";
  if (/iPhone/.test(ua)) return "아이폰";
  if (/Android/.test(ua)) return "안드로이드";
  if (/Windows/.test(ua)) return "윈도우 PC";
  if (/Mac/.test(ua)) return "맥";
  return "기기";
}

function keyBytes(base64url: string): Uint8Array<ArrayBuffer> {
  const pad = "=".repeat((4 - (base64url.length % 4)) % 4);
  const raw = atob((base64url + pad).replace(/-/g, "+").replace(/_/g, "/"));
  const out = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i += 1) out[i] = raw.charCodeAt(i);
  return out;
}

const sameKey = (a: ArrayBuffer | null | undefined, b: Uint8Array) => {
  if (!a) return false;
  const x = new Uint8Array(a);
  return x.length === b.length && x.every((v, i) => v === b[i]);
};

/** 지금 이 기기의 구독 (없으면 null) */
export async function currentSubscription(): Promise<PushSubscription | null> {
  if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) return null;
  const reg = await navigator.serviceWorker.getRegistration("/");
  return reg ? reg.pushManager.getSubscription() : null;
}

/**
 * 알림 허락받고 구독해요. 아이폰은 버튼을 누른 바로 그 순간에 허락을 물어야 해서,
 * 이 함수는 클릭 처리에서 기다리는 일 없이 맨 먼저 불러 주세요.
 */
export async function subscribePush(vapidPublicKey: string): Promise<PushSubscriptionJSON> {
  const permission = await Notification.requestPermission();
  if (permission !== "granted") throw new Error("알림을 허용해야 받을 수 있어요. 설정 → 알림에서 포포하우스를 허용해 주세요.");
  await navigator.serviceWorker.register("/sw.js", { scope: "/" });
  const reg = await navigator.serviceWorker.ready;
  const key = keyBytes(vapidPublicKey);
  let sub = await reg.pushManager.getSubscription();
  if (sub && !sameKey(sub.options.applicationServerKey, key)) {
    await sub.unsubscribe().catch(() => {});
    sub = null;
  }
  sub ??= await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
  return sub.toJSON();
}

/**
 * 알림 초기화 — 아이폰에서 알림이 꼬였을 때 (궁중수라간 관리자 화면의 ‘푸시 토큰 초기화’와 같은 방법).
 * 이 기기 구독을 끊고 서비스 워커를 모두 내려요. 그 뒤 앱을 다시 열고 ‘알림 받기’를 누르면 새로 받아요.
 */
export async function resetPush(): Promise<string | null> {
  const endpoint = await unsubscribePush().catch(() => null);
  if (typeof navigator !== "undefined" && "serviceWorker" in navigator) {
    for (const reg of await navigator.serviceWorker.getRegistrations()) await reg.unregister().catch(() => {});
  }
  return endpoint;
}

export async function unsubscribePush(): Promise<string | null> {
  const sub = await currentSubscription();
  if (!sub) return null;
  const endpoint = sub.endpoint;
  await sub.unsubscribe().catch(() => {});
  return endpoint;
}
