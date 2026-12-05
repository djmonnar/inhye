"use client";

import { Camera, Copy, Download, Laptop, Maximize2, Pause, Play, RefreshCw, Unplug } from "lucide-react";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { Mascot } from "@/components/Mascot";
import { useAuth, useToast } from "@/components/providers";
import { ConfirmSheet, Loading, PageHeader, Segmented } from "@/components/ui";
import { cctvInstallCommand, cctvRemoveCommand, jpegUrl, megabytes } from "@/lib/cctv";
import { IS_DEMO } from "@/lib/config";
import { relTime } from "@/lib/format";
import { useCctvStatus, useRefresh } from "@/lib/queries";
import { store } from "@/lib/store";
import type { CctvCam, CctvStatus } from "@/lib/types";

/** 사진을 물어보는 간격 — 노트북은 1초에 한 장 보내요 */
const TICK_MS = 700;
/** 켜 둔 채 잊어버려도 데이터를 다 쓰지 않게 3분 뒤 멈춰요 */
const AUTO_PAUSE_MS = 3 * 60_000;
/** 마지막 사진이 이만큼 오래되면 ‘멈췄어요’ */
const STALE_MS = 10_000;

export default function CctvPage() {
  const { user } = useAuth();
  if (user?.role !== "admin") {
    return (
      <div>
        <PageHeader back title="매장 CCTV" />
        <section className="card flex flex-col items-center gap-2 p-6 text-center">
          <Mascot mood="sleep" size={72} />
          <p className="font-cute text-lg">관리자만 볼 수 있어요</p>
          <p className="text-sm text-ink-soft">손님이 찍힌 영상이라 사장님(관리자) 계정에서만 열려요.</p>
        </section>
      </div>
    );
  }
  return <CctvAdmin />;
}

function CctvAdmin() {
  const { data: st, isLoading, error } = useCctvStatus();
  if (isLoading) return <Loading />;
  return (
    <div>
      <PageHeader back title="매장 CCTV" sub="매장 노트북이 Tapo 카메라 화면을 보내 줘요" />
      <div className="space-y-4">
        {error instanceof Error && <p className="rounded-2xl bg-butter-100 p-3 text-sm text-butter-700">{error.message}</p>}
        {st && !st.ready && (
          <p className="rounded-2xl bg-butter-100 p-3 text-sm text-butter-700">
            CCTV를 쓰려면 DB 업데이트가 필요해요. 설정 화면(/setup)에서 ‘앱에서 바로 실행’을 눌러 주세요.
          </p>
        )}
        {st?.ready && st.paired && <Viewer st={st} />}
        {st?.ready && <Setup st={st} />}
        <section className="card space-y-1.5 p-4 text-sm text-ink-soft">
          <p className="font-cute text-[15px] text-ink">알아 두기</p>
          <p>
            · <b>1초에 한 장</b>씩 보여 주는 ‘거의 실시간’ 화면이에요. 부드러운 영상·녹화 다시 보기는 Tapo 앱으로 봐 주세요.
          </p>
          <p>· 이 화면을 보고 있을 때만 노트북이 카메라를 켜요. 녹화·저장은 안 하고, 소리는 받지 않아요 (CCTV 녹음은 법으로 금지).</p>
          <p>· 데이터를 아끼려고 3분 뒤 저절로 멈추고, 한 달에 {megabytes(st?.capBytes || 1610612736)}까지만 보여 줘요.</p>
          <p>· 매장 입구에 ‘CCTV 설치 안내판’이 붙어 있어야 해요.</p>
        </section>
      </div>
    </div>
  );
}

type Phase = "live" | "paused" | "hidden" | "capped";

function Viewer({ st }: { st: CctvStatus }) {
  const toast = useToast();
  const cams: CctvCam[] = st.agent?.cams?.length ? st.agent.cams : [{ no: 1, name: "매장" }];
  const [cam, setCam] = useState(cams[0].no);
  const [hd, setHd] = useState(false);
  const [phase, setPhase] = useState<Phase>("live");
  const [img, setImg] = useState<{ url: string; at: string } | null>(null);
  const [view, setView] = useState<{ online: boolean; error: string | null; used: number; cap: number } | null>(null);
  const [startedAt, setStartedAt] = useState(() => Date.now());
  const [now, setNow] = useState(() => Date.now());
  const sinceRef = useRef<string | null>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const imgRef = useRef<string | null>(null);

  // 다른 카메라·화질로 바꾸면 처음부터
  const restart = useCallback(() => {
    sinceRef.current = null;
    setStartedAt(Date.now());
    setPhase("live");
  }, []);

  // 사진 받기
  useEffect(() => {
    if (phase !== "live") return;
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tick = async () => {
      try {
        const v = await store().cctvWatch(cam, hd, sinceRef.current);
        if (!alive) return;
        setView({ online: v.online, error: v.error, used: v.usedBytes, cap: v.capBytes });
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
        setView((old) => ({ online: old?.online ?? false, error: e instanceof Error ? e.message : "CCTV를 불러오지 못했어요", used: old?.used ?? 0, cap: old?.cap ?? 0 }));
      }
      if (alive) timer = setTimeout(() => void tick(), TICK_MS);
    };
    void tick();
    return () => {
      alive = false;
      if (timer) clearTimeout(timer);
    };
  }, [phase, cam, hd]);

  // 화면을 떠나거나 멈추면 노트북도 바로 쉬게
  useEffect(() => {
    if (phase === "live") return;
    void store().cctvStop().catch(() => undefined);
  }, [phase]);
  useEffect(
    () => () => {
      void store().cctvStop().catch(() => undefined);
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

  // 시계 (오래된 사진·3분 멈춤 확인)
  useEffect(() => {
    if (phase !== "live") return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [phase]);
  useEffect(() => {
    // 3분이 지나면 멈춤 (시계가 바뀔 때만 확인)
    if (phase === "live" && now - startedAt > AUTO_PAUSE_MS) setPhase("paused");
  }, [now, startedAt, phase]);

  const online = view ? view.online : st.online;
  const stale = img ? now - new Date(img.at).getTime() > STALE_MS : false;
  const waiting = phase === "live" && (!img || stale);

  function save() {
    if (!img) return;
    const d = new Date(img.at);
    const pad = (n: number) => String(n).padStart(2, "0");
    const name = cams.find((c) => c.no === cam)?.name ?? "CCTV";
    const a = document.createElement("a");
    a.href = img.url;
    a.download = `CCTV-${name}-${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}.jpg`;
    a.click();
    toast("사진을 저장했어요", "happy");
  }

  async function full() {
    try {
      await boxRef.current?.requestFullscreen();
    } catch {
      toast("이 기기는 전체 화면을 지원하지 않아요. 폰을 가로로 돌려 보세요", "wink");
    }
  }

  return (
    <section className="card space-y-3 p-3">
      <div ref={boxRef} className="relative aspect-video w-full overflow-hidden rounded-2xl bg-[#1d1a18]">
        {img && (
          // eslint-disable-next-line @next/next/no-img-element -- 1초마다 바뀌는 사진이라 next/image를 안 써요
          <img src={img.url} alt="매장 CCTV 화면" className={`h-full w-full object-contain ${phase !== "live" || stale ? "opacity-50" : ""}`} />
        )}
        {phase === "live" && img && !stale && (
          <span className="absolute left-2 top-2 flex items-center gap-1 rounded-full bg-black/55 px-2 py-0.5 text-[11px] font-semibold text-white">
            <span className="h-2 w-2 animate-pulse rounded-full bg-red-500" /> LIVE · {clock(img.at)}
          </span>
        )}
        <Overlay
          phase={phase}
          waiting={waiting}
          hasImage={Boolean(img)}
          online={online}
          seenAt={st.seenAt}
          error={view?.error ?? null}
          onResume={restart}
        />
      </div>

      {cams.length > 1 && (
        <Segmented
          options={cams.map((c) => ({ value: String(c.no), label: c.name }))}
          value={String(cam)}
          onChange={(v) => {
            setCam(Number(v));
            setImg(null);
            restart();
          }}
        />
      )}
      <Segmented
        options={[
          { value: "sd", label: "보통 (데이터 적게)" },
          { value: "hd", label: "선명하게" },
        ]}
        value={hd ? "hd" : "sd"}
        onChange={(v) => {
          setHd(v === "hd");
          restart();
        }}
      />
      <div className="grid grid-cols-3 gap-2">
        {phase === "live" ? (
          <button type="button" className="btn-soft btn-sm" onClick={() => setPhase("paused")}>
            <Pause size={16} /> 멈추기
          </button>
        ) : (
          <button type="button" className="btn-primary btn-sm" onClick={restart} disabled={phase === "capped"}>
            <Play size={16} /> 다시 보기
          </button>
        )}
        <button type="button" className="btn-soft btn-sm" onClick={save} disabled={!img}>
          <Download size={16} /> 사진 저장
        </button>
        <button type="button" className="btn-soft btn-sm" onClick={() => void full()} disabled={!img}>
          <Maximize2 size={16} /> 크게
        </button>
      </div>
      <p className="text-center text-xs text-ink-faint">
        1초에 한 장 · 녹화 안 함 · 소리 없음
        {view && view.cap > 0 && ` · 이번 달 ${megabytes(view.used)} / ${megabytes(view.cap)}`}
      </p>
    </section>
  );
}

function clock(iso: string): string {
  return new Date(iso).toLocaleTimeString("ko-KR", { hour: "numeric", minute: "2-digit", second: "2-digit" });
}

function Overlay(p: {
  phase: Phase;
  waiting: boolean;
  hasImage: boolean;
  online: boolean;
  seenAt: string | null;
  error: string | null;
  onResume: () => void;
}) {
  let body: ReactNode = null;
  if (p.phase === "capped") {
    body = (
      <>
        <p className="font-cute text-lg">이번 달 CCTV 데이터를 다 썼어요</p>
        <p className="text-xs opacity-80">앱 전체가 멈추지 않게 여기서 막았어요. 다음 달 1일에 다시 열려요 — 그동안은 Tapo 앱으로 봐 주세요.</p>
      </>
    );
  } else if (p.phase === "paused" || p.phase === "hidden") {
    body = (
      <>
        <p className="font-cute text-lg">{p.phase === "paused" ? "멈췄어요" : "다른 화면이라 잠시 멈췄어요"}</p>
        <button type="button" className="btn-primary btn-sm" onClick={p.onResume}>
          <Play size={16} /> 계속 보기
        </button>
      </>
    );
  } else if (!p.online) {
    body = (
      <>
        <Laptop size={28} />
        <p className="font-cute text-lg">매장 노트북이 꺼져 있어요</p>
        <p className="text-xs opacity-80">
          마지막 신호: {p.seenAt ? relTime(p.seenAt) : "아직 없어요"} — 노트북이 켜져 있고 인터넷이 되는지 봐 주세요.
        </p>
      </>
    );
  } else if (p.waiting) {
    body = (
      <>
        <RefreshCw size={26} className="animate-spin" />
        <p className="font-cute text-lg">{p.hasImage ? "화면이 멈췄어요 · 다시 연결하는 중" : "노트북이 카메라를 켜는 중이에요"}</p>
        <p className="text-xs opacity-80">처음엔 5~10초 걸려요</p>
      </>
    );
  }
  return (
    <>
      {body && (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 p-4 text-center text-white">{body}</div>
      )}
      {p.error && p.phase === "live" && (
        <p className="absolute inset-x-2 bottom-2 rounded-xl bg-danger/90 px-3 py-1.5 text-center text-xs text-white">{p.error}</p>
      )}
    </>
  );
}

function Setup({ st }: { st: CctvStatus }) {
  const toast = useToast();
  const refresh = useRefresh();
  const [open, setOpen] = useState(!st.paired);
  const [command, setCommand] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [ask, setAsk] = useState<null | "renew" | "forget">(null);
  const app = typeof window === "undefined" ? "" : window.location.origin;

  async function pair() {
    setBusy(true);
    try {
      const code = await store().cctvPair();
      setCommand(cctvInstallCommand(app, code));
      await refresh("cctv");
      toast("연결 명령을 만들었어요. 매장 노트북 PowerShell에 붙여 넣어 주세요", "wow");
    } catch (e) {
      toast(e instanceof Error ? e.message : "연결 명령을 만들지 못했어요", "sad");
    } finally {
      setBusy(false);
    }
  }

  async function copy(text: string, done: string) {
    try {
      await navigator.clipboard.writeText(text);
      toast(done, "happy");
    } catch {
      toast("복사가 안 됐어요. 글자를 길게 눌러 직접 복사해 주세요", "sad");
    }
  }

  return (
    <section className="card space-y-3 p-4">
      <button type="button" className="flex w-full items-center gap-2 text-left" onClick={() => setOpen((v) => !v)}>
        <Laptop size={18} className="text-berry-500" />
        <span className="flex-1 font-cute text-lg">노트북 연결</span>
        <span className={`text-xs ${st.online ? "text-matcha-700" : "text-ink-soft"}`}>
          {!st.paired ? "아직 연결 안 됨" : st.online ? `● 켜져 있어요${st.agent?.host ? ` (${st.agent.host})` : ""}` : `○ 꺼져 있어요 · ${st.seenAt ? relTime(st.seenAt) : "신호 없음"}`}
        </span>
      </button>
      {st.paired && st.error && <p className="rounded-2xl bg-danger/10 p-3 text-sm text-danger">노트북이 알려 온 문제: {st.error}</p>}

      {open && (
        <div className="space-y-3 text-sm">
          {IS_DEMO && <p className="rounded-2xl bg-butter-100 p-3 text-butter-700">체험 모드라 가짜 노트북·가짜 화면으로 보여 드려요.</p>}
          <ol className="list-decimal space-y-2 pl-5 text-ink-soft">
            <li>
              <b>Tapo 앱</b>에서 카메라 → 설정(톱니) → <b>고급 설정 → 카메라 계정</b>을 만들어요 (Tapo 로그인과 다른 아이디·비밀번호).
              같은 화면의 <b>네트워크(정적 IP)</b>에서 카메라 IP도 확인해요 (예: 192.168.0.13).
            </li>
            <li>
              매장 노트북에서 포포하우스를 열고 → 더보기 → <b>매장 CCTV</b> → 아래 <b>연결 명령 만들기</b>를 눌러요.
            </li>
            <li>
              <b>복사</b> → 시작 버튼을 마우스 오른쪽 클릭 → <b>터미널</b>(또는 Windows PowerShell) → 창에 오른쪽 클릭으로 붙여 넣고 엔터.
            </li>
            <li>카메라 IP·카메라 계정 아이디·비밀번호를 물어보면 넣어요. ‘연결됐어요’가 나오면 끝이에요.</li>
            <li>노트북은 켜 둬요 (절전·덮개 닫으면 잠자기는 꺼 두기). 켤 때마다 저절로 다시 연결돼요.</li>
          </ol>

          {command ? (
            <div className="space-y-2 rounded-2xl bg-cream p-3">
              <p className="font-semibold">노트북 PowerShell에 붙여 넣을 명령 (이 화면에서만 한 번 보여요)</p>
              <pre className="max-h-36 overflow-auto whitespace-pre-wrap break-all rounded-xl bg-white p-2 font-mono text-[11px] leading-snug">{command}</pre>
              <button type="button" className="btn-primary w-full" onClick={() => void copy(command, "복사했어요! 노트북 PowerShell에 붙여 넣어 주세요")}>
                <Copy size={18} /> 명령 복사
              </button>
              <p className="text-xs text-ink-faint">이 명령엔 노트북 열쇠가 들어 있어요. 다른 사람에게 보내지 마세요.</p>
            </div>
          ) : (
            <button type="button" className="btn-primary w-full" disabled={busy} onClick={() => (st.paired ? setAsk("renew") : void pair())}>
              <Camera size={18} /> {st.paired ? "연결 명령 새로 만들기" : "연결 명령 만들기"}
            </button>
          )}

          {st.paired && (
            <div className="space-y-2 border-t-2 border-dashed border-line pt-3">
              <p className="text-xs text-ink-soft">
                카메라 비밀번호나 IP를 바꿨다면 ‘연결 명령 새로 만들기’로 다시 설치해 주세요. 노트북 프로그램은 새 버전이 나오면 스스로 바꿔요
                {st.agent?.v ? ` (지금 ${st.agent.v})` : ""}.
              </p>
              <div className="grid grid-cols-2 gap-2">
                <button type="button" className="btn-soft btn-sm" onClick={() => void copy(cctvRemoveCommand(app), "지우기 명령을 복사했어요. 노트북 PowerShell에 붙여 넣어 주세요")}>
                  <Copy size={16} /> 노트북에서 지우기 명령
                </button>
                <button type="button" className="btn-danger btn-sm" onClick={() => setAsk("forget")}>
                  <Unplug size={16} /> 연결 끊기
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      <ConfirmSheet
        open={ask !== null}
        onClose={() => setAsk(null)}
        danger={ask === "forget"}
        title={ask === "forget" ? "노트북 연결을 끊을까요?" : "연결 명령을 새로 만들까요?"}
        desc={
          ask === "forget"
            ? "노트북이 더는 CCTV 화면을 보낼 수 없어요. 다시 쓰려면 연결 명령을 새로 만들어 설치해요."
            : "지금 연결된 노트북은 끊겨요. 새 명령을 노트북에 다시 붙여 넣어야 해요."
        }
        confirmText={ask === "forget" ? "끊기" : "새로 만들기"}
        onConfirm={async () => {
          if (ask === "forget") {
            try {
              await store().cctvForget();
              setCommand(null);
              await refresh("cctv");
              toast("노트북 연결을 끊었어요", "wink");
            } catch (e) {
              toast(e instanceof Error ? e.message : "끊지 못했어요", "sad");
            }
          } else {
            await pair();
          }
        }}
      />
    </section>
  );
}
