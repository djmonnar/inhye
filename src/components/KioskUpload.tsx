"use client";

import { CloudUpload, ImageUp, ListChecks } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useAuth, useToast } from "@/components/providers";
import { ConfirmSheet, ProductThumb, Segmented, Sheet } from "@/components/ui";
import { IS_DEMO } from "@/lib/config";
import type { UnitPriceMode } from "@/lib/excel";
import { needsKioskSync, relTime } from "@/lib/format";
import { useLastKioskPhotoUpload, useLastKioskUpload, usePosStatus, useProducts, useRefresh } from "@/lib/queries";
import { store } from "@/lib/store";
import type { KioskUploadPreview, KioskUploadResult, KioskUploadRow } from "@/lib/types";

const BADGE: Record<KioskUploadRow["status"], { text: string; cls: string }> = {
  create: { text: "새로", cls: "bg-matcha-100 text-matcha-700" },
  modify: { text: "수정", cls: "bg-soda-100 text-soda-700" },
  same: { text: "같음", cls: "bg-cream-deep text-ink-soft" },
  error: { text: "확인 필요", cls: "bg-danger/10 text-danger" },
};

const UNIT_LABEL: Record<UnitPriceMode, string> = { cost: "원가", price: "판매가", blank: "그대로 두기" };
const sendable = (r: KioskUploadRow) => r.status === "create" || r.status === "modify";

/** 빅솔론에 바로 올리기를 쓸 수 있는지 — 관리자 + 빅솔론 로그인(Vercel 환경변수) 또는 체험 모드 */
export function useKioskUploadReady(): boolean {
  const { user } = useAuth();
  const { data: pos } = usePosStatus();
  return user?.role === "admin" && (IS_DEMO || Boolean(pos?.goodsLogin));
}

/**
 * 빅솔론에 바로 올리기 (관리자) — 엑셀 화면 카드(KioskUpload)와 상품 탭 창(KioskUploadSheet)이 같이 써요.
 * ‘미리 확인’(빅솔론에 저장 안 함) → 바뀌는 값을 보고 → 고른 것만 ‘올리기’.
 * focus = 그 상품만 골라 둬요(상품 화면에서 넘어온 상품).
 * auto = 열자마자 미리 확인(상품 탭 창 — 관리자가 ‘미리 보고 올리기’를 누른 것). 올리기는 여전히 누를 때만.
 */
function KioskUploadFlow({
  unitPrice,
  onUnitPrice,
  dirtyCount,
  focus,
  auto,
}: {
  unitPrice: UnitPriceMode;
  onUnitPrice: (v: UnitPriceMode) => void;
  dirtyCount: number;
  focus?: { id: string; name: string } | null;
  auto?: boolean;
}) {
  const toast = useToast();
  const refresh = useRefresh();
  const { data: lastUpload } = useLastKioskUpload();
  const { data: products } = useProducts();
  const byId = useMemo(() => new Map((products ?? []).map((p) => [p.id, p])), [products]);
  const [preview, setPreview] = useState<KioskUploadPreview | null>(null);
  const [picked, setPicked] = useState<string[]>([]);
  const [busy, setBusy] = useState<"check" | "apply" | null>(null);
  const [confirm, setConfirm] = useState(false);
  const [result, setResult] = useState<KioskUploadResult | null>(null);
  const focusId = focus?.id ?? null;

  // 넘어온 상품은 목록 맨 위에
  const rows = [...(preview?.rows ?? [])].sort((a, b) => Number(b.id === focusId) - Number(a.id === focusId));
  const can = rows.filter(sendable);
  const same = rows.filter((r) => r.status === "same");
  const errors = rows.filter((r) => r.status === "error");
  const chosen = can.filter((r) => picked.includes(r.id));
  const one = Boolean(preview?.firstTime);
  const max = preview?.max ?? 100;
  const allOn = can.length > 0 && chosen.length === Math.min(can.length, max);

  function changeUnit(v: UnitPriceMode) {
    onUnitPrice(v);
    setPreview(null);
  }

  async function check() {
    setBusy("check");
    setResult(null);
    try {
      const p = await store().kioskUploadCheck(unitPrice);
      setPreview(p);
      const ok = p.rows.filter(sendable).map((r) => r.id);
      setPicked(focusId && ok.includes(focusId) ? [focusId] : p.firstTime ? ok.slice(0, 1) : ok.slice(0, p.max));
      if (!p.rows.length) toast("빅솔론에 올릴 상품이 없어요", "sleep");
    } catch (e) {
      setPreview(null);
      toast(e instanceof Error ? e.message : "미리 확인을 못 했어요", "sad");
    } finally {
      setBusy(null);
    }
  }

  // 상품 탭 창: 열자마자 한 번 미리 확인 (빅솔론에 저장은 안 해요)
  const started = useRef(false);
  useEffect(() => {
    if (!auto || started.current || dirtyCount === 0) return;
    const t = setTimeout(() => {
      if (started.current) return;
      started.current = true;
      void check();
    }, 0);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 처음 열 때 한 번만
  }, [auto, dirtyCount]);

  function toggle(id: string) {
    setPicked((cur) => {
      if (one) return [id];
      if (cur.includes(id)) return cur.filter((x) => x !== id);
      return cur.length >= max ? cur : [...cur, id];
    });
  }

  async function apply() {
    setBusy("apply");
    try {
      const picks = [...chosen, ...same].map((r) => ({ id: r.id, sig: r.sig }));
      const r = await store().kioskUploadApply(unitPrice, picks);
      setResult(r);
      setPreview(null);
      await refresh("products", "pos");
      const bad = r.failed.length || r.warnings.length;
      toast(
        r.demo
          ? "체험 모드라 빅솔론에 접속하지 않았어요"
          : r.sent
            ? `빅솔론에 ${r.sent}개 올림 · 확인 ${r.verified}개${r.failed.length ? ` · 실패 ${r.failed.length}개` : ""}`
            : `값이 같은 ${r.same}개를 반영 완료로 바꿨어요`,
        bad ? "sad" : "wow",
      );
    } catch (e) {
      await refresh("pos");
      toast(e instanceof Error ? e.message : "빅솔론에 올리지 못했어요", "sad");
    } finally {
      setBusy(null);
    }
  }

  const unitPicker = (
    <Segmented<UnitPriceMode>
      value={unitPrice}
      onChange={changeUnit}
      options={(["cost", "price", "blank"] as const).map((v) => ({ value: v, label: UNIT_LABEL[v] }))}
    />
  );

  return (
    <div className="space-y-3">
      {/* 상품 탭 창에선 미리 보기가 먼저 보이게 — 거의 안 바꾸는 칸이라 맨 아래 ‘자세히’로 */}
      {!auto && (
        <div>
          <p className="label">‘상품단가’ 칸</p>
          {unitPicker}
        </div>
      )}

      {result && !result.demo && (
        <div
          className={`rounded-2xl p-3 text-sm ${result.failed.length || result.warnings.length ? "bg-danger/10 text-danger" : "bg-matcha-100 text-matcha-700"}`}
          role={result.failed.length || result.warnings.length ? "alert" : "status"}
        >
          <p className="font-semibold">
            {result.sent ? `빅솔론에 ${result.sent}개 보냄 · 다시 받아서 확인 ${result.verified}개` : "빅솔론에 보낸 상품은 없어요"}
            {result.created ? ` · 새 상품 ${result.created}개` : ""}
            {result.same ? ` · 값이 같아 반영 완료 ${result.same}개` : ""}
          </p>
          {result.warnings.map((w) => (
            <p key={w} className="mt-1 text-xs">
              ⚠️ {w}
            </p>
          ))}
          {result.failed.map((f) => (
            <p key={f.name} className="mt-1 text-xs">
              {f.name}: {f.why}
            </p>
          ))}
        </div>
      )}
      {result?.demo && <p className="rounded-2xl bg-butter-100 p-3 text-xs text-butter-700">체험 모드라 빅솔론에 접속하지 않고 반영 완료로만 바꿨어요.</p>}

      {focus && !preview && !result && busy !== "check" && (
        <p className="rounded-2xl bg-soda-100 p-3 text-sm text-soda-700" role="status">
          <b>‘{focus.name}’</b>만 올리려면 ‘미리 확인’을 눌러 주세요. 이 상품만 골라 둘게요.
        </p>
      )}

      {(!preview || busy === "check") && (
        <button type="button" className="btn-soft w-full" disabled={busy !== null || dirtyCount === 0} onClick={check}>
          <ListChecks size={18} />
          {busy === "check"
            ? "빅솔론 값과 비교하는 중... (10초쯤)"
            : !dirtyCount
              ? "올릴 상품이 없어요"
              : result
                ? `남은 ${dirtyCount}개 미리 확인`
                : "미리 확인 (저장 안 해요)"}
        </button>
      )}

      {preview && rows.length > 0 && busy !== "check" && (
        <>
          {preview.demo && <p className="rounded-2xl bg-butter-100 p-3 text-xs text-butter-700">체험 모드예요 — 빅솔론에 접속하지 않고 예시만 보여 드려요.</p>}
          <p className="text-xs text-ink-soft">
            <b className="text-ink">미리 보기예요</b> — 빅솔론에는 아직 아무것도 안 바뀌었어요. 고른 상품만 아래 ‘올리기’를 눌러야 키오스크에 들어가요.
          </p>
          {one && can.length > 0 && (
            <p className="rounded-2xl bg-butter-100 p-3 text-sm text-butter-700" role="status">
              처음이라 <b>상품 1개만</b> 먼저 올려서 확인해요. 잘 올라가면 다음부터는 한꺼번에 올릴 수 있어요.
            </p>
          )}
          <div className="grid grid-cols-3 gap-2 text-center">
            <div className="rounded-2xl bg-soda-100 p-2">
              <p className="text-xs text-soda-700">올릴 수 있어요</p>
              <p className="font-cute text-xl">{can.length}</p>
            </div>
            <div className="rounded-2xl bg-cream-deep p-2">
              <p className="text-xs text-ink-soft">값이 같아요</p>
              <p className="font-cute text-xl">{same.length}</p>
            </div>
            <div className="rounded-2xl bg-danger/10 p-2">
              <p className="text-xs text-danger">확인 필요</p>
              <p className="font-cute text-xl">{errors.length}</p>
            </div>
          </div>
          {!one && can.length > 1 && (
            <div className="flex items-center justify-between text-xs">
              <span className="text-ink-soft">
                {chosen.length} / {can.length}개 골랐어요
              </span>
              <button
                type="button"
                className="font-semibold text-berry-500 underline"
                disabled={busy !== null}
                onClick={() => setPicked(allOn ? [] : can.slice(0, max).map((r) => r.id))}
              >
                {allOn ? "모두 빼기" : "모두 고르기"}
              </button>
            </div>
          )}
          <ul className="max-h-[50dvh] divide-y-2 divide-dashed divide-line overflow-y-auto rounded-2xl border-2 border-line bg-white px-3">
            {rows.slice(0, 300).map((r) => {
              const on = picked.includes(r.id);
              const pickable = sendable(r);
              const p = byId.get(r.id);
              return (
                <li key={r.id} className="py-2 text-sm">
                  <label className={`flex items-start gap-2 ${pickable ? "cursor-pointer" : ""}`}>
                    <input
                      type={one ? "radio" : "checkbox"}
                      className="mt-4 h-4 w-4 shrink-0 accent-berry-500 disabled:opacity-30"
                      checked={pickable && on}
                      disabled={!pickable || busy !== null}
                      onChange={() => toggle(r.id)}
                      aria-label={`${r.name} 올리기`}
                    />
                    {p && <ProductThumb product={p} className="h-12 w-12" frame="rounded-xl border-2" />}
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-1.5">
                        <span className={`badge shrink-0 ${BADGE[r.status].cls}`}>{BADGE[r.status].text}</span>
                        <span className="truncate font-semibold">{r.name}</span>
                      </span>
                      {r.changes.map((c) => (
                        <span key={c.label} className="block text-xs text-ink-soft">
                          {c.label}: {c.from} → <b className="text-ink">{c.to}</b>
                        </span>
                      ))}
                      {r.status === "create" && p && (
                        <span className="block text-xs text-ink-soft">{p.barcode ? `바코드 ${p.barcode}` : "바코드 없음"}</span>
                      )}
                      {r.status === "same" && <span className="block text-xs text-ink-soft">빅솔론 값과 같아요 — 올릴 때 반영 완료로 바꿔요</span>}
                      {r.note && r.status !== "error" && <span className="block text-xs text-ink-soft">{r.note}</span>}
                      {r.why && <span className="block text-xs text-danger">{r.why}</span>}
                    </span>
                  </label>
                </li>
              );
            })}
          </ul>
          <button
            type="button"
            className="btn-primary w-full"
            disabled={busy !== null || chosen.length + same.length === 0}
            onClick={() => setConfirm(true)}
          >
            <CloudUpload size={18} />
            {busy === "apply"
              ? "빅솔론에 올리고 확인하는 중..."
              : chosen.length
                ? `${chosen.length}개 빅솔론에 올리기`
                : same.length
                  ? `값이 같은 ${same.length}개 반영 완료로 바꾸기`
                  : "올릴 상품을 골라 주세요"}
          </button>
          <button type="button" className="btn-ghost btn-sm w-full" disabled={busy !== null} onClick={check}>
            <ListChecks size={16} /> 다시 미리 확인
          </button>
          {!one && can.length > max && <p className="text-xs text-ink-faint">한 번에 {max}개까지 올려요. 나머지는 다시 ‘미리 확인’해서 올려 주세요.</p>}
        </>
      )}

      {lastUpload && !result && (
        <p className={`rounded-2xl p-3 text-xs ${lastUpload.ok === false ? "bg-danger/10 text-danger" : "bg-cream text-ink-soft"}`}>
          <b className="text-ink">마지막 올리기: {relTime(lastUpload.started_at)}</b>{" "}
          {lastUpload.ok === null
            ? "· 올리는 중"
            : `· 보냄 ${lastUpload.fetched} · 확인 ${lastUpload.applied}${lastUpload.unmatched ? ` · 실패 ${lastUpload.unmatched}` : ""}`}
          {lastUpload.error ? ` — ${lastUpload.error}` : ""}
        </p>
      )}

      {auto && (
        <details className="rounded-2xl bg-cream-deep/60 px-3 py-2 text-sm">
          <summary className="cursor-pointer text-ink-soft">
            ‘상품단가’ 칸: <b className="text-ink">{UNIT_LABEL[unitPrice]}</b> (바꾸면 다시 미리 확인해요)
          </summary>
          <div className="pt-2">{unitPicker}</div>
        </details>
      )}

      <ConfirmSheet
        open={confirm}
        onClose={() => setConfirm(false)}
        title={chosen.length ? "빅솔론에 올릴까요?" : "반영 완료로 바꿀까요?"}
        desc={
          chosen.length
            ? `키오스크 상품 ${chosen.length}개가 바로 바뀌어요 (새로 ${chosen.filter((r) => r.status === "create").length} · 수정 ${
                chosen.filter((r) => r.status === "modify").length
              }). 올린 뒤 빅솔론에서 다시 받아 값이 맞는지 확인해요.`
            : `빅솔론 값과 같은 ${same.length}개의 ‘반영 필요’ 표시를 지워요. 빅솔론은 바뀌지 않아요.`
        }
        confirmText={chosen.length ? "올리기" : "바꾸기"}
        onConfirm={apply}
      />
    </div>
  );
}

/**
 * 엑셀 화면 카드 ‘빅솔론에 바로 올리기’ (관리자) — 앱에서 고친 상품(반영 필요)을 엑셀 없이 빅솔론에 올려요.
 * focus = 예전 상품 화면 링크(/excel?up=상품)로 넘어온 상품 — 그 상품만 골라 둬요.
 */
export function KioskUpload({
  unitPrice,
  onUnitPrice,
  dirtyCount,
  focus,
}: {
  unitPrice: UnitPriceMode;
  onUnitPrice: (v: UnitPriceMode) => void;
  dirtyCount: number;
  focus?: { id: string; name: string } | null;
}) {
  const toast = useToast();
  const refresh = useRefresh();
  const { data: lastPhotoUp } = useLastKioskPhotoUpload();
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState(false);

  const box = useRef<HTMLElement>(null);
  const focusId = focus?.id ?? null;
  useEffect(() => {
    if (focusId) box.current?.scrollIntoView({ block: "start" });
  }, [focusId]);

  async function photos() {
    setBusy(true);
    try {
      const r = await store().kioskPhotoUpload();
      await refresh("pos");
      toast(
        r.demo
          ? "체험 모드라 빅솔론에 접속하지 않았어요"
          : r.sent || r.failed
            ? `사진 ${r.sent}장 올림${r.failed ? ` · 못 올림 ${r.failed}장` : ""}${r.left ? ` · 남은 ${r.left}장` : ""}`
            : (r.note ?? "올릴 사진이 없어요"),
        r.failed ? "sad" : r.sent ? "wow" : "sleep",
      );
    } catch (e) {
      await refresh("pos");
      toast(e instanceof Error ? e.message : "사진을 올리지 못했어요", "sad");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section ref={box} className="card scroll-mt-20 space-y-3 p-4">
      <div className="flex items-start gap-3">
        <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-soda-100 text-soda-700">
          <CloudUpload size={22} />
        </span>
        <div className="min-w-0">
          <p className="font-cute text-lg">빅솔론에 바로 올리기</p>
          <p className="text-sm text-ink-soft">
            앱에서 고친 상품(반영 필요 {dirtyCount}개)을 엑셀 없이 빅솔론에 올려요. 먼저 ‘미리 확인’으로 무엇이 바뀌는지 보고, 누른 것만 올려요. 상품
            탭에서도 할 수 있어요.
          </p>
        </div>
      </div>

      <KioskUploadFlow unitPrice={unitPrice} onUnitPrice={onUnitPrice} dirtyCount={dirtyCount} focus={focus} />

      <div className="space-y-2 border-t-2 border-dashed border-line pt-3">
        <button type="button" className="btn-soft btn-sm w-full" disabled={busy} onClick={() => setConfirm(true)}>
          <ImageUp size={16} />
          {busy ? "사진을 올리는 중..." : "앱 사진을 빅솔론에 올리기"}
        </button>
        {lastPhotoUp && (
          <p className={`text-xs ${lastPhotoUp.ok === false ? "text-danger" : "text-ink-soft"}`}>
            <b className="text-ink">사진 올리기: {relTime(lastPhotoUp.started_at)}</b>{" "}
            {lastPhotoUp.ok === null
              ? "· 올리는 중"
              : `· 올린 사진 ${lastPhotoUp.inserted}장${lastPhotoUp.unmatched ? ` · 못 올림 ${lastPhotoUp.unmatched}` : ""}${
                  lastPhotoUp.applied ? ` · 남은 ${lastPhotoUp.applied}장` : ""
                }`}
            {lastPhotoUp.error ? ` — ${lastPhotoUp.error}` : ""}
          </p>
        )}
      </div>

      <p className="text-xs text-ink-faint">
        관리자 사이트 ‘상품 일괄 등록’에 대량등록 엑셀을 올리는 것과 같아요. 앱에서 비어 있는 칸(바코드·외국어 이름·설명)은 빅솔론 값을 그대로 두고,
        재고 사용이 꺼진 상품은 재고 수량을 건드리지 않아요. 올린 뒤 빅솔론에서 다시 받아 값이 맞는 상품만 ‘반영 완료’로 바꿔요. 사진은 빅솔론에 사진이
        없는 상품만, 키오스크 크기(흰 바탕)로 한 번에 20장까지 올려요.
      </p>

      <ConfirmSheet
        open={confirm}
        onClose={() => setConfirm(false)}
        title="앱 사진을 빅솔론에 올릴까요?"
        desc="빅솔론에 사진이 없는 상품에만 앱 사진을 올려요 — 키오스크 화면에 바로 보여요. 처음엔 1장만 올려서 확인하고, 그다음부터 한 번에 20장까지 올려요."
        confirmText="올리기"
        onConfirm={photos}
      />
    </section>
  );
}

/**
 * 상품 탭에서 바로 ‘빅솔론에 올리기’ 창 (2026-12-08 사장님: “엑셀 화면까지 안 가고도, 미리보기 보여 주게”).
 * 열면 바로 미리 확인(빅솔론에 저장 안 함) → 바뀌는 값·사진·바코드를 보고 → 고른 것만 올려요. 서버 확인은 엑셀 화면과 같아요.
 * focus = 상품 상세에서 열었을 때 그 상품만 골라 둬요.
 */
export function KioskUploadSheet({
  open,
  onClose,
  focus,
}: {
  open: boolean;
  onClose: () => void;
  focus?: { id: string; name: string } | null;
}) {
  const { data: products } = useProducts();
  const dirtyCount = useMemo(() => (products ?? []).filter(needsKioskSync).length, [products]);
  const [unitPrice, setUnitPrice] = useState<UnitPriceMode>("cost");
  return (
    <Sheet open={open} onClose={onClose} title="빅솔론에 올리기">
      <KioskUploadFlow unitPrice={unitPrice} onUnitPrice={setUnitPrice} dirtyCount={dirtyCount} focus={focus} auto />
      <p className="mt-3 text-xs text-ink-faint">
        앱에서 비어 있는 칸(바코드·외국어 이름·설명)은 빅솔론 값을 그대로 둬요. 올린 뒤 빅솔론에서 다시 받아 값이 맞는 상품만 ‘반영 완료’로 바꿔요. 사진은
        상품 화면에서 하나씩 올릴 때, 또는 ‘엑셀 · 빅솔론’의 ‘앱 사진을 빅솔론에 올리기’로 올라가요.
      </p>
    </Sheet>
  );
}
