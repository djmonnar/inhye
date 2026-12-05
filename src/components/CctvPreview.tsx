"use client";

import { Cctv, ChevronRight, Play } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { jpegUrl } from "@/lib/cctv";
import { relTime } from "@/lib/format";
import { store } from "@/lib/store";
import type { CctvStatus } from "@/lib/types";

/** 홈 작은 화면은 2초에 한 장 — CCTV 화면(0.7초)보다 데이터를 덜 써요 */
const TICK_MS = 2000;
/** 홈은 자주 열어서 1분 보고 멈춰요 (누르면 다시) */
const AUTO_PAUSE_MS = 60_000;
/** 마지막 사진이 이만큼 오래되면 ‘불러오는 중’ */
const STALE_MS = 10_000;

type Phase = "live" | "paused" | "hidden" | "capped";

/**
 * 홈의 작은 매장 CCTV (관리자, 노트북 연결 뒤). 첫 카메라·보통 화질만, 누르면 /cctv 크게 보기.
 * 노트북이 꺼져 있으면 사진을 묻지 않고 마지막 신호만 보여 줘요.
 */
export function CctvPreview({ st }: { st: CctvStatus }) {
  const first = st.agent?.cams?.[0];
  const cam = first?.no ?? 1;
  const camName = first?.name ?? "매장";
  const [phase, setPhase] = useState<Phase>("live");
  const [img, setImg] = useState<{ url: string; at: string } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [startedAt, setStartedAt] = useState(() => Date.now());
  const [now, setNow] = useState(() => Date.now());
  const sinceRef = useRef<string | null>(null);
  const imgRef = useRef<string | null>(null);
  const running = phase === "live" && st.online;

  // 사진 받기
  useEffect(() => {
    if (!running) return;
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tick = async () => {
      try {
        const v = await store().cctvWatch(cam, false, sinceRef.current);
        if (!alive) return;
        setErr(v.error);
        if (v.capped) {
          setPhase("capped");
          return;
        }
        if (v.image && v.frameAt) {
          sinceRef.current = v.frameAt;
          const url = jpegUrl(v.image);
          if (imgRef.current) URL.revokeObjectURL(imgRef.current);
          imgRef.current = url;
          setImg({ url, at: v.frameAt });
        }
      } catch (e) {
        if (!alive) return;
        setErr(e instanceof Error ? e.message : "CCTV를 불러오지 못했어요");
      }
      if (alive) timer = setTimeout(() => void tick(), TICK_MS);
    };
    void tick();
    return () => {
      alive = false;
      if (timer) clearTimeout(timer);
    };
  }, [running, cam]);

  // 멈추면 노트북도 바로 쉬게 (홈을 떠날 땐 안 불러요 — 크게 보기로 가면 바로 이어 보게. 노트북은 20초 뒤 저절로 쉬어요)
  useEffect(() => {
    if (phase === "paused" || phase === "hidden") void store().cctvStop().catch(() => undefined);
  }, [phase]);
  useEffect(
    () => () => {
      if (imgRef.current) URL.revokeObjectURL(imgRef.current);
    },
    [],
  );

  // 다른 앱으로 가면 멈추고, 돌아오면 다시
  useEffect(() => {
    const onVis = () => {
      if (document.visibilityState === "hidden") setPhase((p) => (p === "live" ? "hidden" : p));
      else {
        setStartedAt(Date.now());
        setPhase((p) => (p === "hidden" ? "live" : p));
      }
    };
    document.addEventListener("visibilitychange", onVis);
    return () => document.removeEventListener("visibilitychange", onVis);
  }, []);

  // 시계 — 오래된 사진 표시, 1분 뒤 멈춤
  useEffect(() => {
    if (!running) return;
    const t = setInterval(() => {
      const n = Date.now();
      setNow(n);
      if (n - startedAt > AUTO_PAUSE_MS) setPhase((p) => (p === "live" ? "paused" : p));
    }, 1000);
    return () => clearInterval(t);
  }, [running, startedAt]);

  function resume() {
    setStartedAt(Date.now());
    setNow(Date.now());
    setPhase("live");
  }

  const stale = img ? now - Date.parse(img.at) > STALE_MS : true;
  const live = running && !stale;

  return (
    <section className="card overflow-hidden">
      <Link href="/cctv" className="flex items-center gap-2 px-4 pb-2 pt-3">
        <span className="relative shrink-0">
          <Cctv size={20} className="text-soda-700" />
          <span className={`absolute -right-1 -top-1 h-2.5 w-2.5 rounded-full border-2 border-white ${st.online ? "bg-matcha-500" : "bg-ink-faint"}`} />
        </span>
        <span className="font-cute text-lg">매장 CCTV</span>
        {live && <span className="badge bg-danger text-white">● LIVE</span>}
        <span className="ml-auto flex shrink-0 items-center text-sm text-berry-600">
          크게 보기 <ChevronRight size={16} />
        </span>
      </Link>
      <div className="px-3 pb-3">
        <div className="relative aspect-video w-full overflow-hidden rounded-2xl bg-ink">
          <Link href="/cctv" className="absolute inset-0" aria-label={`${camName} CCTV 크게 보기`}>
            {img && (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={img.url} alt={`${camName} CCTV 화면`} className={`h-full w-full object-contain ${live ? "" : "opacity-50"}`} />
            )}
          </Link>
          {!st.online ? (
            <Cover>
              <p className="font-cute">매장 노트북이 꺼져 있어요</p>
              <p className="text-xs opacity-80">{st.seenAt ? `마지막 신호 ${relTime(st.seenAt)}` : "노트북을 켜면 저절로 이어져요"}</p>
            </Cover>
          ) : phase === "capped" ? (
            <Cover>
              <p className="font-cute">이번 달 CCTV 데이터를 다 썼어요</p>
              <p className="text-xs opacity-80">다음 달 1일에 다시 보여요 · 그동안은 Tapo 앱으로</p>
            </Cover>
          ) : phase === "paused" || phase === "hidden" ? (
            <button type="button" className="absolute inset-0 flex flex-col items-center justify-center gap-1 bg-ink/40 text-white" onClick={resume}>
              <span className="flex h-12 w-12 items-center justify-center rounded-full bg-white/90 text-berry-600">
                <Play size={22} />
              </span>
              <span className="text-xs">데이터를 아끼려고 1분 뒤 멈춰요 · 누르면 다시</span>
            </button>
          ) : stale ? (
            <Cover>
              <p className="text-sm">카메라 화면을 불러오는 중...</p>
            </Cover>
          ) : null}
          {err && running && <p className="absolute inset-x-0 bottom-0 truncate bg-danger/90 px-3 py-1 text-xs text-white">{err}</p>}
        </div>
      </div>
    </section>
  );
}

function Cover({ children }: { children: ReactNode }) {
  return <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-0.5 bg-ink/60 px-4 text-center text-white">{children}</div>;
}
