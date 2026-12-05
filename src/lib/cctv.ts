/**
 * 매장 CCTV (v18) — 앱 화면·데이터 계층 공용.
 * 노트북 프로그램(public/cctv-agent/)은 이 앱이 만든 ‘연결 코드’ 하나로 Supabase에 붙어요:
 *   base64(JSON { a: 앱 주소, u: Supabase 주소, k: 공개 키(publishable), t: 노트북 열쇠 })
 * 공개 키는 원래 브라우저에도 있는 값이고, 열쇠로는 ‘켜져 있어요’·사진 올리기만 할 수 있어요 (보기는 관리자만).
 */

export const CCTV_AGENT_PATH = "/cctv-agent";

export function cctvCode(p: { app: string; url: string; key: string; token: string }): string {
  return btoa(JSON.stringify({ a: p.app.trim(), u: p.url.trim(), k: p.key.trim(), t: p.token.trim() }));
}

/**
 * PowerShell에 붙여 넣을 한 줄. 설치 파일은 UTF-8 바이트로 받아 직접 풀어요
 * (윈도우 기본 PowerShell 5.1은 글자 인코딩을 잘못 짐작해서 한글이 깨져요).
 */
export function cctvInstallCommand(app: string, code: string): string {
  return (
    `$popoCode='${code}'; [Net.ServicePointManager]::SecurityProtocol=3072; ` +
    `iex ([Text.Encoding]::UTF8.GetString((New-Object Net.WebClient).DownloadData('${app}${CCTV_AGENT_PATH}/install.ps1')))`
  );
}

/** 노트북에서 지우기 (시작프로그램·폴더) */
export function cctvRemoveCommand(app: string): string {
  return (
    `$popoCode='remove'; [Net.ServicePointManager]::SecurityProtocol=3072; ` +
    `iex ([Text.Encoding]::UTF8.GetString((New-Object Net.WebClient).DownloadData('${app}${CCTV_AGENT_PATH}/install.ps1')))`
  );
}

export function megabytes(bytes: number): string {
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(1)}GB`;
  return `${Math.round(bytes / 1024 ** 2)}MB`;
}

/** base64 JPEG → 화면에 띄울 주소 (다 쓰면 URL.revokeObjectURL) */
export function jpegUrl(base64: string): string {
  const bin = atob(base64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return URL.createObjectURL(new Blob([bytes], { type: "image/jpeg" }));
}
