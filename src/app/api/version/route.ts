/**
 * 지금 배포된 빌드 번호 — 인쇄 스테이션(노트북에 며칠씩 켜 둠)이 자기 번호와 다르면 새로고침해요.
 * 커밋 번호라 비밀이 아니에요.
 */
export const dynamic = "force-dynamic";

export function GET() {
  return Response.json({ build: process.env.NEXT_PUBLIC_BUILD_ID ?? "dev" }, { headers: { "Cache-Control": "no-store" } });
}
