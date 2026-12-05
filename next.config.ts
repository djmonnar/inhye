import type { NextConfig } from "next";

/**
 * Supabase 값을 찾아요. Vercel 연동은 이름 앞에 접두어(예: STORAGE_)를 붙이거나
 * NEXT_PUBLIC_ 없이 넣기도 해서, 끝부분이 맞는 이름도 받아줘요.
 */
function findEnv(...names: string[]): string | undefined {
  for (const n of names) if (process.env[n]) return process.env[n];
  for (const n of names) {
    const key = Object.keys(process.env).find((k) => k.endsWith(n) && process.env[k]);
    if (key) return process.env[key];
  }
  return undefined;
}

const supabaseUrl = findEnv("NEXT_PUBLIC_SUPABASE_URL", "SUPABASE_URL");
const supabaseKey = findEnv(
  "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY",
  "NEXT_PUBLIC_SUPABASE_ANON_KEY",
  "SUPABASE_PUBLISHABLE_KEY",
  "SUPABASE_ANON_KEY",
);

const supabaseHost = (() => {
  try {
    return new URL(supabaseUrl ?? "").hostname;
  } catch {
    return undefined;
  }
})();

const nextConfig: NextConfig = {
  reactStrictMode: true,
  // DB 바로 적용(/api/setup/schema)이 서버에서 schema.sql 을 읽어요
  outputFileTracingIncludes: { "/api/setup/schema": ["./public/schema.sql"] },
  serverExternalPackages: ["pg"],
  // 예전 상품·구매처 주소(/products/{id}) → 새 정적 화면(?id=). 카톡에 남은 링크·즐겨찾기가 그대로 열려요 (src/lib/links.ts)
  async redirects() {
    return [
      { source: "/products/:id/edit", destination: "/products/edit?id=:id", permanent: false },
      { source: "/products/:id((?!new$|view$|edit$)[^/]+)", destination: "/products/view?id=:id", permanent: false },
      { source: "/suppliers/:id((?!view$)[^/]+)", destination: "/suppliers/view?id=:id", permanent: false },
    ];
  },
  // 직원용 챗봇 안내(로그인 없이 열리는 정적 페이지)
  async rewrites() {
    return [{ source: "/kakao-guide", destination: "/kakao-guide.html" }];
  },
  env: {
    // 이 빌드의 번호 — 오래 켜 두는 인쇄 스테이션이 새 버전이 나왔는지 알아채요 (/api/version과 비교)
    NEXT_PUBLIC_BUILD_ID: process.env.VERCEL_GIT_COMMIT_SHA || process.env.VERCEL_DEPLOYMENT_ID || "dev",
    ...(supabaseUrl ? { NEXT_PUBLIC_SUPABASE_URL: supabaseUrl } : {}),
    ...(supabaseKey ? { NEXT_PUBLIC_SUPABASE_ANON_KEY: supabaseKey } : {}),
  },
  images: supabaseHost
    ? { remotePatterns: [{ protocol: "https", hostname: supabaseHost }] }
    : undefined,
};

export default nextConfig;
