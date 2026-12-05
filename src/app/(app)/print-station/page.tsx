"use client";

import { Laptop, Printer, RotateCcw, Usb, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import {
  BrowserFitPanel,
  LabelPrintPortal,
  labelKey,
  PresetPicker,
  buildUsbJobs,
  printNow,
  readPref,
  usePrintSettings,
  UsbSettingsPanel,
  writePref,
  type PrintItem,
  renderLabelImages,
} from "@/components/labels";
import { issueAsProduct } from "@/components/BarcodeMaker";
import { Mascot } from "@/components/Mascot";
import { AUTO_KEY, STATION_BEAT_MS, STATION_KEY } from "@/components/PrintStations";
import { useToast } from "@/components/providers";
import { ConfirmSheet, PageHeader, ProductThumb, Segmented, Toggle } from "@/components/ui";
import { APP_NAME, IS_DEMO } from "@/lib/config";
import { relTime } from "@/lib/format";
import { j } from "@/lib/josa";
import { renderTestCanvas } from "@/lib/labelCanvas";
import { normalizeDesign } from "@/lib/labelDesign";
import { useBarcodeIssues, usePrintJobs, usePrintStations, useProducts, useRefresh } from "@/lib/queries";
import { store } from "@/lib/store";
import { buildTsplJob, canvasToMono, concatJobs } from "@/lib/tspl";
import type { PrintJob, Product } from "@/lib/types";
import { deviceLabel, getPrinter, sendToPrinter, usbAvailable } from "@/lib/usbPrinter";

type Engine = "browser" | "usb";

let chimeCtx: AudioContext | null = null;
function chime() {
  try {
    chimeCtx ??= new AudioContext();
    const t = chimeCtx.currentTime;
    [988, 1319].forEach((f, i) => {
      const osc = chimeCtx!.createOscillator();
      const gain = chimeCtx!.createGain();
      osc.frequency.value = f;
      gain.gain.setValueAtTime(0.0001, t + i * 0.15);
      gain.gain.exponentialRampToValueAtTime(0.15, t + i * 0.15 + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + i * 0.15 + 0.35);
      osc.connect(gain).connect(chimeCtx!.destination);
      osc.start(t + i * 0.15);
      osc.stop(t + i * 0.15 + 0.4);
    });
  } catch {
    /* no audio */
  }
}

/** 이 화면이 실린 빌드 — 배포된 빌드와 다르면(새 버전) 비어 있을 때 새로고침해요 */
const BUILD_ID = process.env.NEXT_PUBLIC_BUILD_ID ?? "dev";
const RELOADED_KEY = "popo.stationReloadedFor";
/**
 * 새 버전이 나왔으면 새로고침해요 (true = 새로고침 시작). 확인을 못 하면 그냥 지금 화면으로 계속.
 * 같은 새 버전으로는 한 번만 — 새로고침해도 옛 화면이면 되풀이하지 않아요.
 */
async function reloadIfNewBuild(): Promise<boolean> {
  if (BUILD_ID === "dev") return false;
  try {
    const r = await fetch(`/api/version?t=${Date.now()}`, { cache: "no-store" });
    const { build } = (await r.json()) as { build?: string };
    if (!build || build === "dev" || build === BUILD_ID) return false;
    if (sessionStorage.getItem(RELOADED_KEY) === build) return false;
    sessionStorage.setItem(RELOADED_KEY, build);
    window.location.reload();
    return true;
  } catch {
    return false;
  }
}

/** ‘인쇄 중’인데 2분 넘게 안 끝남 — 인쇄 창을 닫았거나 노트북이 꺼졌어요 (claim_print_jobs가 2분 뒤 다시 가져가요) */
function isStuck(job: PrintJob): boolean {
  return job.status === "printing" && Boolean(job.claimed_at) && Date.now() - Date.parse(job.claimed_at as string) > 120_000;
}

/** 대기열 한 줄이 뽑을 것 — 상품, 또는 상품 없이 만든 바코드(v12) */
function jobTarget(j: PrintJob, products: Map<string, Product>, issues: Map<string, Product>): Product | undefined {
  if (j.product_id) return products.get(j.product_id);
  if (j.issue_id) return issues.get(j.issue_id);
  return undefined;
}

/** 크기 확인용 테스트 한 장 (라벨 인쇄 화면과 같은 테두리 그림) */
const SIZE_TEST = issueAsProduct({ id: "size-test", code: "", name: "", price: null, memo: null, product_id: null, created_at: "" });

export default function PrintStationPage() {
  const toast = useToast();
  const refresh = useRefresh();
  const { data: products = [] } = useProducts();
  const { data: issueList = [] } = useBarcodeIssues();
  const [engine, setEngine] = useState<Engine>("browser");
  const [auto, setAuto] = useState(false);
  const settings = usePrintSettings(engine === "browser");
  const { preset, show, usb, updateUsb, nudge } = settings;
  // 실시간으로 받으면(보내는 순간 알림) 가끔만 확인하고, 실시간이 안 되면 4초마다 (v11)
  const [live, setLive] = useState(false);
  const { data: pendingAll = [] } = usePrintJobs("pending", live ? 20000 : 4000);
  // 이 노트북 (등록했으면) — 다른 노트북으로 보낸 건 여기서 안 뽑아요
  const { data: stations = [] } = usePrintStations();
  const [stationId, setStationId] = useState<string | null>(null);
  const station = stations.find((x) => x.id === stationId) ?? null;
  const [stationName, setStationName] = useState("매장 노트북");
  const pending = pendingAll.filter((j) => !station || !j.station_id || j.station_id === station.id);
  const { data: recent = [] } = usePrintJobs("recent", 15000);
  const [batch, setBatch] = useState<PrintItem[]>([]);
  const [batchImages, setBatchImages] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [askCancel, setAskCancel] = useState<null | { job: PrintJob } | { all: true }>(null);
  const [device, setDevice] = useState<USBDevice | null>(null);
  const [usbOk, setUsbOk] = useState(false);
  const busyRef = useRef(false);
  const runRef = useRef<() => Promise<void>>(async () => {});
  const byId = new Map(products.map((p) => [p.id, p]));
  const issueById = new Map(issueList.map((i) => [i.id, issueAsProduct(i)]));
  const waiting = pending.filter((j) => j.status === "pending");
  const waitingSheets = waiting.reduce((n, j) => n + j.copies, 0);

  // 폰에서 보내는 순간 바로 알기 (Supabase 실시간)
  useEffect(() => store().watchPrintJobs(() => void refresh("print-jobs"), setLive), [refresh]);

  // 자동 인쇄를 켜 둔 동안 ‘켜져 있어요’를 알려요 → 폰에서 🟢로 보여요
  useEffect(() => {
    if (!auto || !station) return;
    const beat = () => void store().updatePrintStation(station.id, { seen: true }).catch(() => {});
    beat();
    const t = setInterval(beat, STATION_BEAT_MS);
    // 창을 다시 앞으로 가져오면 바로 한 번 (뒤에 있는 동안 크롬이 타이머를 늦춰요)
    const onVisible = () => document.visibilityState === "visible" && beat();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearInterval(t);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [auto, station]);

  // 며칠씩 켜 두는 화면이라, 5분마다(그리고 창을 앞으로 가져올 때) 새 버전이 나왔는지 보고 비어 있으면 새로고침해요
  useEffect(() => {
    const check = () => {
      if (!busyRef.current) void reloadIfNewBuild();
    };
    const t = setInterval(check, 5 * 60_000);
    const onVisible = () => document.visibilityState === "visible" && check();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearInterval(t);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- per-device station prefs exist only after mount
    setStationId(readPref(STATION_KEY));
    // 이 노트북에서 자동 인쇄를 켜 뒀으면 화면을 다시 열어도 이어서 켜요
    if (readPref(AUTO_KEY) === "1") setAuto(true);
    setUsbOk(usbAvailable());
    if (readPref("popo.stationEngine") === "usb" && usbAvailable()) setEngine("usb");
    void getPrinter(false).then((d) => d && setDevice(d)).catch(() => {});
  }, []);

  // 탭 제목에 대기 수 표시
  useEffect(() => {
    document.title = waitingSheets ? `(${waitingSheets}) 인쇄 스테이션 · ${APP_NAME}` : `인쇄 스테이션 · ${APP_NAME}`;
    return () => {
      document.title = APP_NAME;
    };
  }, [waitingSheets]);

  // 자동 인쇄 중엔 노트북 화면이 꺼지지 않게
  useEffect(() => {
    if (!auto || !("wakeLock" in navigator)) return;
    let lock: WakeLockSentinel | null = null;
    const acquire = async () => {
      try {
        lock = await navigator.wakeLock.request("screen");
      } catch {
        /* not allowed right now */
      }
    };
    void acquire();
    const onVisible = () => document.visibilityState === "visible" && void acquire();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      document.removeEventListener("visibilitychange", onVisible);
      void lock?.release().catch(() => {});
    };
  }, [auto]);

  async function connect() {
    try {
      const d = await getPrinter(true);
      if (d) {
        setDevice(d);
        toast(`${deviceLabel(d)} 연결했어요`, "wow");
      }
    } catch (e) {
      toast(e instanceof Error ? e.message : "프린터를 연결하지 못했어요", "sad");
    }
  }

  async function runPrint() {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    let jobs: PrintJob[] = [];
    try {
      // 새 버전이 나왔으면 뽑기 전에 새로고침해요 — 옛 화면이 옛 모양으로 뽑지 않게 (자동 인쇄는 켜진 채로 다시 떠요)
      if (await reloadIfNewBuild()) return;
      jobs = await store().claimPrintJobs(station?.id);
      if (!jobs.length) return;
      const fresh = new Map((await store().listProducts()).map((p) => [p.id, p]));
      // 상품 없이 만든 바코드도 뽑아요 (v12)
      const freshIssues = jobs.some((j) => j.issue_id)
        ? new Map((await store().listBarcodeIssues()).map((i) => [i.id, issueAsProduct(i)]))
        : new Map<string, Product>();
      const target = (j: PrintJob) => jobTarget(j, fresh, freshIssues);
      const ready = jobs.filter((j) => target(j));
      const gone = jobs.filter((j) => !target(j)).map((j) => j.id);
      if (gone.length) await store().finishPrintJobs(gone, false, "상품이 삭제됐어요");
      if (!ready.length) return;
      // 가게 공통 라벨 디자인(글꼴·글자 크기) — 폰 미리보기와 똑같이 뽑게 뽑을 때마다 새로 읽어요
      const design = normalizeDesign(await store().getLabelDesign().catch(() => null));

      if (engine === "usb") {
        const dev = device ?? (await getPrinter(false));
        if (!dev) throw new Error("USB 프린터가 연결되지 않았어요. ‘연결’을 눌러 주세요.");
        const data = await buildUsbJobs(
          ready.map((j) => ({ p: target(j)!, style: j.style, copies: j.copies })),
          { w: preset.w, h: preset.h },
          show,
          usb,
          design,
        );
        await sendToPrinter(dev, concatJobs(data));
      } else {
        const items = ready.flatMap((j) => Array.from({ length: j.copies }, () => ({ p: target(j)!, style: j.style })));
        // 라벨을 프린터 해상도 그림으로 먼저 그려서 꽉 채워 인쇄해요
        const images = await renderLabelImages(items, { w: preset.w, h: preset.h }, show, nudge, design);
        flushSync(() => {
          setBatchImages(images);
          setBatch(items);
        });
        await printNow();
        setBatch([]);
      }
      await store().finishPrintJobs(ready.map((j) => j.id), true);
      chime();
      toast(`${ready.reduce((n, j) => n + j.copies, 0)}장 인쇄했어요`, "wow");
    } catch (e) {
      const msg = e instanceof Error ? e.message : "인쇄하지 못했어요";
      await store().finishPrintJobs(jobs.map((j) => j.id), false, msg).catch(() => {});
      toast(msg, "sad");
    } finally {
      busyRef.current = false;
      setBusy(false);
      void refresh("print-jobs");
    }
  }

  useEffect(() => {
    runRef.current = runPrint;
  });

  useEffect(() => {
    if (auto && waiting.length && !busyRef.current) void runRef.current();
  }, [auto, waiting.length, pending]);

  async function retry(job: PrintJob) {
    await store().addPrintJobs(
      [{ ...(job.product_id ? { product_id: job.product_id } : { issue_id: job.issue_id ?? undefined }), copies: job.copies, style: job.style }],
      job.requested_by_name ?? "",
      job.station_id ?? station?.id,
    );
    void refresh("print-jobs");
  }

  async function cancel(job: PrintJob) {
    // ‘인쇄 중’은 노트북이 뽑고 있을 수 있어서 한 번 물어봐요
    if (job.status === "printing") {
      setAskCancel({ job });
      return;
    }
    try {
      await store().deletePrintJob(job.id);
      toast("인쇄를 취소했어요", "happy");
    } catch (e) {
      toast(e instanceof Error ? e.message : "취소하지 못했어요", "sad");
    }
    void refresh("print-jobs");
  }

  async function cancelJobs(jobs: PrintJob[]) {
    let n = 0;
    for (const job of jobs) {
      try {
        await store().deletePrintJob(job.id);
        n++;
      } catch {
        // 이미 끝났거나 지워진 건 넘어가요
      }
    }
    toast(n ? `${n}건 취소했어요` : "취소할 인쇄가 없어요", n ? "happy" : "sad");
    void refresh("print-jobs");
  }

  /** 드라이버 인쇄: 테두리 + 크기 글자 한 장 — 라벨·용지 크기와 위치가 맞는지 보기 */
  async function printSizeTest() {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    try {
      const c = await renderTestCanvas({ w: preset.w, h: preset.h }, nudge.x, nudge.y);
      flushSync(() => {
        setBatchImages({ [labelKey(SIZE_TEST, "label")]: c.toDataURL("image/png") });
        setBatch([{ p: SIZE_TEST, style: "label" }]);
      });
      await printNow();
      setBatch([]);
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  function printTest() {
    void (async () => {
      if (!device) return connect();
      try {
        const bitmap = canvasToMono(await renderTestCanvas({ w: preset.w, h: preset.h }, usb.offsetMm));
        await sendToPrinter(
          device,
          buildTsplJob({ bitmap, widthMm: preset.w, heightMm: preset.h, gapMm: usb.gapMm, density: usb.density, direction: usb.direction, invert: usb.invert, copies: 1 }),
        );
      } catch (e) {
        toast(e instanceof Error ? e.message : "인쇄하지 못했어요", "sad");
      }
    })();
  }

  return (
    <div>
      <PageHeader back title="인쇄 스테이션" sub="프린터 꽂은 노트북에 띄워두세요" />
      <div className="space-y-4">
        <section className="card space-y-2 p-4">
          <p className="flex items-center gap-1.5 font-cute text-lg">
            <Laptop size={18} className="text-soda-700" /> 이 노트북
          </p>
          {station ? (
            <>
              <p className="text-sm">
                <b>‘{station.name}’</b>
                {j(station.name, "로").slice(station.name.length)} 등록됐어요. 폰에서 이 노트북을 골라 보내면 여기서만 뽑아요.
              </p>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  className="btn-soft btn-sm"
                  onClick={async () => {
                    const name = window.prompt("노트북 이름", station.name);
                    if (!name?.trim()) return;
                    await store().updatePrintStation(station.id, { name });
                    void refresh("print-stations");
                  }}
                >
                  이름 바꾸기
                </button>
                <button
                  type="button"
                  className="btn-ghost btn-sm text-danger"
                  onClick={async () => {
                    if (!window.confirm(`‘${station.name}’ 등록을 해제할까요? 이 노트북으로 보낸 대기 인쇄는 아무 노트북이나 뽑게 돼요.`)) return;
                    await store().removePrintStation(station.id);
                    writePref(STATION_KEY, "");
                    setStationId(null);
                    void refresh("print-stations", "print-jobs");
                  }}
                >
                  등록 해제
                </button>
              </div>
            </>
          ) : (
            <>
              <p className="text-xs text-ink-soft">
                라벨을 뽑을 노트북으로 등록하면, 폰에서 이 노트북이 켜져 있는지(🟢) 보고 골라 보낼 수 있어요. 노트북이 여러 대면 각각 등록해요.
              </p>
              <div className="flex gap-2">
                <input className="input flex-1" value={stationName} onChange={(e) => setStationName(e.target.value)} placeholder="예: 매장 노트북" aria-label="노트북 이름" maxLength={30} />
                <button
                  type="button"
                  className="btn-primary btn-sm shrink-0"
                  onClick={async () => {
                    try {
                      const st = await store().registerPrintStation(stationName);
                      writePref(STATION_KEY, st.id);
                      setStationId(st.id);
                      await refresh("print-stations");
                      toast(`${j(`‘${st.name}’`, "로")} 등록했어요! 자동 인쇄를 켜 두세요`, "wow");
                    } catch (e) {
                      toast(e instanceof Error ? e.message : "등록하지 못했어요", "sad");
                    }
                  }}
                >
                  이 노트북 등록
                </button>
              </div>
            </>
          )}
        </section>

        <section className={`card p-4 ${auto ? "border-matcha-300 bg-matcha-100/60" : ""}`}>
          <div className="flex items-center gap-3">
            <Mascot mood={busy ? "wow" : auto ? "happy" : "sleep"} size={64} className={auto ? "animate-float" : ""} />
            <div className="flex-1">
              <p className="font-cute text-2xl">
                {busy ? "인쇄 중..." : waitingSheets ? `대기 ${waitingSheets}장` : "대기 없음"}
              </p>
              <p className="text-sm text-ink-soft">
                {auto
                  ? "자동 인쇄 켜짐 · 폰에서 보내면 바로 나와요"
                  : station
                    ? "자동 인쇄를 켜야 폰에 🟢(켜져 있음)으로 보이고 들어오는 대로 뽑아요"
                    : "자동 인쇄를 켜면 들어오는 대로 뽑아요"}
              </p>
            </div>
          </div>
          <div className="mt-3 rounded-2xl bg-white px-3">
            <Toggle
              checked={auto}
              onChange={(v) => {
                setAuto(v);
                writePref(AUTO_KEY, v ? "1" : "0");
                if (v) chime();
              }}
              label="자동 인쇄"
              desc={
                live
                  ? "폰에서 보내는 순간 바로 받아요 (실시간 연결됨) · 이 창은 켜 둬요(최소화 OK)"
                  : "이 창을 켜 두는 동안 4초마다 확인해요 (실시간 연결 기다리는 중)"
              }
            />
          </div>
          <button
            type="button"
            className="btn-primary mt-3 w-full"
            disabled={busy || !waiting.length}
            onClick={() => void runPrint()}
          >
            <Printer size={18} /> 지금 모두 인쇄 {waitingSheets ? `(${waitingSheets}장)` : ""}
          </button>
          {IS_DEMO && (
            <p className="mt-2 text-center text-xs text-butter-700">체험 모드라 이 기기 안에서만 대기열이 보여요</p>
          )}
        </section>

        <section className="card space-y-3 p-4">
          <p className="label">인쇄 방식</p>
          <Segmented<Engine>
            value={engine}
            onChange={(v) => {
              setEngine(v);
              writePref("popo.stationEngine", v);
            }}
            options={[
              { value: "browser", label: "🖨️ 프린터 드라이버 (윈도우)" },
              { value: "usb", label: "🔌 USB 직접 (맥)" },
            ]}
          />
          {engine === "usb" ? (
            !usbOk ? (
              <p className="rounded-2xl bg-butter-100 p-3 text-sm text-butter-700">이 브라우저는 USB 직접 인쇄가 안 돼요. 크롬이나 엣지로 열어 주세요.</p>
            ) : (
              <>
                <div className="flex items-center gap-3">
                  <span className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl ${device ? "bg-matcha-100 text-matcha-700" : "bg-cream-deep text-ink-faint"}`}>
                    <Usb size={22} />
                  </span>
                  <p className="min-w-0 flex-1 truncate font-cute">{device ? deviceLabel(device) : "프린터 연결 안 됨"}</p>
                  <button type="button" className="btn-soft btn-sm" onClick={() => void connect()}>
                    {device ? "다시 선택" : "연결"}
                  </button>
                </div>
                <UsbSettingsPanel usb={usb} updateUsb={updateUsb} onTest={printTest} busy={busy} />
              </>
            )
          ) : (
            <details className="rounded-2xl bg-cream p-3 text-sm">
              <summary className="cursor-pointer list-none font-cute text-[15px]">💡 인쇄 창 없이 자동으로 나오게 하기 (윈도우, 한 번만)</summary>
              <ol className="mt-2 list-decimal space-y-1 pl-5 text-ink-soft">
                <li>Xprinter 드라이버 설치 → 설정 › 프린터에서 Xprinter를 <b>기본 프린터</b>로</li>
                <li>Xprinter ‘인쇄 기본 설정’ › 용지에서 <b>실제 라벨 크기</b>(한 칸, 간격 빼고 — 우리 매장은 40×20mm)를 새로 만들어 고르고, 아래 ‘라벨 크기’도 같게 (다르면 라벨이 작게·한쪽에 나와요)</li>
                <li>
                  바탕화면 크롬 아이콘 복사 → 속성 → ‘대상’ 맨 끝에 한 칸 띄고 <code className="rounded bg-white px-1">--kiosk-printing</code> 추가
                </li>
                <li>크롬을 모두 닫고, 그 아이콘으로 이 화면을 열어 ‘자동 인쇄’ 켜기</li>
                <li>노트북 전원 설정에서 전원 연결 시 ‘절전 안 함’</li>
                <li>
                  크롬 설정 › 성능 › 메모리 절약 › <b>항상 활성 상태로 유지할 사이트</b>에 이 주소 추가 (오래 뒤에 두면 크롬이 창을 잠재워서 ‘꺼져 있어요’가 돼요)
                </li>
              </ol>
              <p className="mt-2 text-xs text-ink-soft">이 설정 없이도 돼요. 그땐 인쇄할 때마다 인쇄 창이 떠서 Enter만 누르면 돼요.</p>
            </details>
          )}
          {engine === "browser" && <BrowserFitPanel settings={settings} onTest={() => void printSizeTest()} busy={busy} />}
          <PresetPicker settings={settings} />
        </section>

        <section className="card p-4">
          <div className="mb-2 flex items-center justify-between gap-2">
            <p className="font-cute text-lg">대기열</p>
            {pending.length > 1 && (
              <button type="button" className="btn-ghost btn-sm text-danger" onClick={() => setAskCancel({ all: true })}>
                <X size={16} /> 모두 취소
              </button>
            )}
          </div>
          {pending.length === 0 ? (
            <p className="py-4 text-center text-sm text-ink-soft">폰에서 ‘📡 노트북으로’ 보내면 여기에 떠요</p>
          ) : (
            <ul className="divide-y-2 divide-dashed divide-line">
              {pending.map((j) => {
                const p = jobTarget(j, byId, issueById);
                return (
                  <li key={j.id} className="flex items-center gap-3 py-2">
                    {p ? <ProductThumb product={p} className="h-11 w-11" frame="rounded-xl border-2" /> : <span className="h-11 w-11" />}
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-semibold">{p ? p.name || `바코드 ${p.barcode}` : "상품 불러오는 중"}</p>
                      <p className="text-xs text-ink-soft">
                        {j.style === "price" ? "이름+가격" : "라벨"} × {j.copies} · {j.requested_by_name || "누군가"} · {relTime(j.created_at)}
                      </p>
                      {isStuck(j) && (
                        <p className="text-xs text-butter-700">인쇄가 멈췄어요 — 노트북 인쇄 스테이션이 켜지면 다시 뽑아요. 필요 없으면 취소하세요</p>
                      )}
                    </div>
                    {j.status === "printing" &&
                      (isStuck(j) ? (
                        <span className="badge bg-butter-100 text-butter-700">멈춤</span>
                      ) : (
                        <span className="badge bg-soda-100 text-soda-700">인쇄 중</span>
                      ))}
                    <button type="button" className="p-2 text-ink-faint" aria-label="인쇄 취소" onClick={() => void cancel(j)}>
                      <X size={18} />
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        {recent.length > 0 && (
          <section className="card p-4">
            <p className="mb-2 font-cute text-lg">최근 인쇄</p>
            <ul className="divide-y-2 divide-dashed divide-line">
              {recent.map((j) => (
                <li key={j.id} className="flex items-center gap-2 py-2 text-sm">
                  <span className={`badge ${j.status === "done" ? "bg-matcha-100 text-matcha-700" : "bg-danger/10 text-danger"}`}>
                    {j.status === "done" ? "완료" : "실패"}
                  </span>
                  <span className="min-w-0 flex-1 truncate">
                    {(() => {
                      const p = jobTarget(j, byId, issueById);
                      return p ? p.name || `바코드 ${p.barcode}` : "삭제된 상품";
                    })()}{" "}
                    × {j.copies}
                    {j.error && <span className="block truncate text-xs text-danger">{j.error}</span>}
                  </span>
                  <span className="text-xs text-ink-faint">{relTime(j.printed_at)}</span>
                  <button type="button" className="p-1.5 text-berry-600" aria-label="다시 인쇄" onClick={() => void retry(j)}>
                    <RotateCcw size={16} />
                  </button>
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>

      {engine === "browser" && <LabelPrintPortal items={batch} preset={preset} show={show} images={batchImages} />}

      <ConfirmSheet
        open={askCancel !== null}
        onClose={() => setAskCancel(null)}
        danger
        title={askCancel && "all" in askCancel ? `대기열 ${pending.length}건을 모두 취소할까요?` : "인쇄 중인 라벨을 취소할까요?"}
        desc={
          askCancel && "all" in askCancel
            ? "아직 안 뽑은 라벨이 대기열에서 빠져요. 노트북이 지금 뽑고 있는 건 멈추지 못할 수 있어요."
            : "대기열에서 빠져요. 노트북이 지금 뽑고 있는 중이면 그 장은 나올 수 있어요."
        }
        confirmText="취소하기"
        onConfirm={async () => {
          if (!askCancel) return;
          await cancelJobs("all" in askCancel ? pending : [askCancel.job]);
        }}
      />
    </div>
  );
}
