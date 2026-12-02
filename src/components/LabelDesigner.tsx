"use client";

import { ImagePlus, Palette, RotateCcw, Trash2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Mascot } from "@/components/Mascot";
import { useToast } from "@/components/providers";
import { autoSizes, dotsToPt, renderLabelCanvas, type LabelShow, type LabelStyle } from "@/lib/labelCanvas";
import { DEFAULT_DESIGN, DEFAULT_IMAGE, fontById, IMAGE_MAX_CHARS, LABEL_FONTS, loadFontCss, PT_MAX, PT_MIN } from "@/lib/labelDesign";
import type { LabelDesign, LabelImageDesign, LabelStyleDesign, LabelTextDesign, Product } from "@/lib/types";

/** 고른 상품이 없을 때 미리보기에 쓰는 예시 */
const SAMPLE: Pick<Product, "name" | "barcode" | "sale_price"> = { name: "소프비 피규어", barcode: "2000000000015", sale_price: 13000 };

export type DesignStatus = "idle" | "saving" | "saved" | "error";

/** 프린터는 검은 점/흰 점만 찍어요 — 미리보기도 그 점 그대로(흑백)로 보여 줘요 (USB 직접 인쇄와 같은 기준) */
function toPrinterDots(src: HTMLCanvasElement, threshold = 150): string {
  const c = document.createElement("canvas");
  c.width = src.width;
  c.height = src.height;
  const ctx = c.getContext("2d");
  const sctx = src.getContext("2d");
  if (!ctx || !sctx) return src.toDataURL("image/png");
  const img = sctx.getImageData(0, 0, src.width, src.height);
  const px = img.data;
  for (let i = 0; i < px.length; i += 4) {
    const v = 0.299 * px[i] + 0.587 * px[i + 1] + 0.114 * px[i + 2] < threshold ? 0 : 255;
    px[i] = px[i + 1] = px[i + 2] = v;
    px[i + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  return c.toDataURL("image/png");
}

/**
 * 라벨 디자인 편집기 — 글꼴 12가지(무료) · 글자 크기(pt, 자동) · 프린터로 가는 그림 그대로 미리보기.
 * 디자인은 가게 공통(관리자가 바꿈)이라 노트북 인쇄 스테이션도 똑같이 뽑아요.
 */
export function LabelDesigner({
  style,
  design,
  onChange,
  canEdit,
  status,
  sample,
  size,
  show,
}: {
  style: LabelStyle;
  design: LabelDesign;
  onChange: (d: LabelDesign) => void;
  canEdit: boolean;
  status: DesignStatus;
  sample?: Pick<Product, "name" | "barcode" | "sale_price"> | null;
  size: { w: number; h: number };
  show: LabelShow;
}) {
  const p = sample ?? SAMPLE;
  // 바코드 라벨인데 바코드를 끄거나 번호가 없으면 ‘이름+가격만’ 모양으로 나가서, 그 디자인을 고쳐요
  const target: LabelStyle = style === "price" || !show.barcode || !p.barcode ? "price" : "label";
  const sd = design[target];
  const auto = autoSizes(target, size.h, show.name && p.name.trim() !== "", show.price && p.sale_price > 0);
  const [img, setImg] = useState<string | null>(null);
  const [dots, setDots] = useState(true);

  // 글꼴 이름을 그 글꼴로 보여 주려고 다 붙여 둬요 (구글 폰트는 화면에 나온 글자 조각만 받아요)
  useEffect(() => {
    for (const f of LABEL_FONTS) void loadFontCss(f);
  }, []);

  useEffect(() => {
    let alive = true;
    void renderLabelCanvas(p, size, show, style, 0, 0, design).then((c) => {
      if (alive) setImg(dots ? toPrinterDots(c) : c.toDataURL("image/png"));
    });
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- size·p는 값으로 비교해요 (매번 새 객체라)
  }, [p.name, p.barcode, p.sale_price, size.w, size.h, show, style, design, dots]);

  const set = (next: LabelStyleDesign) => onChange({ ...design, [target]: next });
  // ‘처음대로’는 글꼴·크기만 — 넣어 둔 그림은 그대로 둬요
  const fontsOnly = (x: LabelStyleDesign) => JSON.stringify({ ...x, image: null });
  const changed = fontsOnly(sd) !== fontsOnly(DEFAULT_DESIGN[target]);

  return (
    <details className="card group p-4" open>
      <summary className="flex cursor-pointer list-none items-center gap-2">
        <Palette size={18} className="text-berry-500" />
        <span className="font-cute text-lg">글꼴 · 글자 크기 · 그림</span>
        <span className="ml-auto truncate text-xs text-ink-soft">
          {fontById(sd.name.font).name}
          {sd.price.font !== sd.name.font ? ` + ${fontById(sd.price.font).name}` : ""}
          {sd.image ? " + 그림" : ""}
        </span>
      </summary>

      <div className="mt-3 space-y-4">
        {/* 미리보기 — 프린터로 가는 그림 그대로. 아래 글꼴·그림을 고치는 동안에도 보이게 위에 붙어 있어요 */}
        <div className="sticky top-[4.5rem] z-20 -mx-4 bg-white/95 px-4 pb-2 pt-1 backdrop-blur-sm">
          <div className="mx-auto w-full max-w-[320px]">
            <div
              className="overflow-hidden rounded-xl border-2 border-dashed border-ink-faint bg-white shadow-soft"
              style={{ aspectRatio: `${size.w} / ${size.h}` }}
            >
              {img && (
                // eslint-disable-next-line @next/next/no-img-element -- 프린터로 가는 그림(data URL)
                <img src={img} alt="라벨 미리보기" className="block h-full w-full" style={{ imageRendering: dots ? "pixelated" : "auto" }} />
              )}
            </div>
          </div>
          <div className="mt-1.5 flex items-center justify-center gap-2 text-xs text-ink-soft">
            <span>
              {size.w}×{size.h}mm · {target === "price" ? "이름+가격만" : "바코드 라벨"}
              {sample ? "" : " · 예시 상품"}
            </span>
            <button type="button" className="chip py-0.5 text-xs" data-on={dots} onClick={() => setDots((v) => !v)}>
              {dots ? "프린터 점으로 보는 중" : "부드럽게 보는 중"}
            </button>
          </div>
        </div>

        {!canEdit && <p className="rounded-2xl bg-butter-100 px-3 py-2 text-xs text-butter-700">글꼴·글자 크기는 관리자만 바꿀 수 있어요. 지금 디자인으로 인쇄돼요.</p>}

        <fieldset disabled={!canEdit} className="min-w-0 space-y-4 disabled:opacity-60">
          <TextControl label="이름" value={sd.name} autoPt={dotsToPt(auto.name)} onChange={(name) => set({ ...sd, name })} />
          <TextControl label="가격" value={sd.price} autoPt={dotsToPt(auto.price)} onChange={(price) => set({ ...sd, price })} />
          {target === "label" && (
            <SizeControl label="바코드 번호 크기" value={sd.code.size} autoPt={dotsToPt(auto.code)} onChange={(s) => set({ ...sd, code: { size: s } })} />
          )}
          {target === "price" ? (
            <ImageControl value={sd.image ?? null} onChange={(image) => set({ ...sd, image })} />
          ) : (
            <p className="rounded-2xl bg-cream px-3 py-2 text-xs text-ink-soft">
              🖼️ 그림은 ‘💰 이름+가격만’ 라벨에 넣을 수 있어요. 바코드 라벨은 바코드가 가로를 다 써야 잘 찍혀서요.
            </p>
          )}
        </fieldset>

        <div className="flex items-center gap-2">
          {canEdit && changed && (
            <button type="button" className="btn-ghost btn-sm" onClick={() => set({ ...DEFAULT_DESIGN[target], image: sd.image ?? null })}>
              <RotateCcw size={14} /> 처음대로
            </button>
          )}
          <p className="ml-auto text-xs text-ink-soft">
            {status === "saving"
              ? "저장하는 중…"
              : status === "saved"
                ? "✓ 저장했어요 · 노트북도 이 디자인으로 뽑아요"
                : status === "error"
                  ? "저장하지 못했어요"
                  : "가게 공통 디자인 · 노트북도 똑같이 뽑아요"}
          </p>
        </div>
        <p className="text-[11px] leading-relaxed text-ink-faint">
          글꼴은 모두 상업용으로도 무료(SIL OFL)예요. 크기를 크게 골라 라벨을 넘치면 미리보기처럼 조금 줄여서 맞춰요. 그림은 프린터가 검은 점·흰 점으로만 찍어요.
        </p>
      </div>
    </details>
  );
}

function TextControl({ label, value, autoPt, onChange }: { label: string; value: LabelTextDesign; autoPt: number; onChange: (v: LabelTextDesign) => void }) {
  return (
    <div className="space-y-2">
      <p className="text-sm font-semibold">{label} 글꼴</p>
      <div className="no-scrollbar -mx-1 flex gap-1.5 overflow-x-auto px-1 pb-1">
        {LABEL_FONTS.map((f) => (
          <button
            key={f.id}
            type="button"
            className="chip shrink-0 flex-col items-start gap-0 rounded-2xl py-1.5 text-left"
            data-on={value.font === f.id}
            onClick={() => onChange({ ...value, font: f.id })}
            title={f.note}
          >
            <span style={{ fontFamily: `"${f.family}", "Pretendard Variable", sans-serif`, fontWeight: f.weight }} className="text-[15px] leading-tight">
              {f.name}
            </span>
            <span className="text-[10px] font-normal text-ink-faint">{f.note}</span>
          </button>
        ))}
      </div>
      <SizeControl label={`${label} 크기`} value={value.size} autoPt={autoPt} onChange={(size) => onChange({ ...value, size })} />
    </div>
  );
}

function SizeControl({ label, value, autoPt, onChange }: { label: string; value: number | null; autoPt: number; onChange: (v: number | null) => void }) {
  const shown = value ?? autoPt;
  return (
    <div className="flex items-center gap-2">
      <span className="w-24 shrink-0 text-sm">{label}</span>
      <button type="button" className="chip shrink-0 px-2.5 py-1 text-xs" data-on={value === null} onClick={() => onChange(null)}>
        자동
      </button>
      <input
        type="range"
        min={PT_MIN}
        max={PT_MAX}
        step={0.5}
        value={shown}
        onChange={(e) => onChange(Number(e.target.value))}
        aria-label={label}
        className="min-w-0 flex-1 accent-berry-500"
      />
      <span className="w-14 shrink-0 text-right font-mono text-xs tabular-nums">
        {value === null ? `약 ${autoPt}` : shown}pt
      </span>
    </div>
  );
}

/** 그림을 가로·세로 400px 이하로 줄여 data URL로 (투명은 그대로 PNG, 너무 크면 흰 바탕 JPEG) */
async function shrinkImage(url: string): Promise<string> {
  const img = new Image();
  img.src = url;
  await img.decode();
  const fit = (max: number) => {
    const s = Math.min(1, max / Math.max(img.naturalWidth || max, img.naturalHeight || max));
    const c = document.createElement("canvas");
    c.width = Math.max(1, Math.round((img.naturalWidth || max) * s));
    c.height = Math.max(1, Math.round((img.naturalHeight || max) * s));
    return c;
  };
  const c = fit(400);
  const ctx = c.getContext("2d");
  if (!ctx) throw new Error("canvas unavailable");
  ctx.drawImage(img, 0, 0, c.width, c.height);
  let out = c.toDataURL("image/png");
  if (out.length > IMAGE_MAX_CHARS * 0.9) {
    const j = fit(320);
    const jx = j.getContext("2d");
    if (!jx) throw new Error("canvas unavailable");
    jx.fillStyle = "#fff";
    jx.fillRect(0, 0, j.width, j.height);
    jx.drawImage(img, 0, 0, j.width, j.height);
    out = j.toDataURL("image/jpeg", 0.85);
  }
  if (out.length > IMAGE_MAX_CHARS) throw new Error("too big");
  return out;
}

function ImageControl({ value, onChange }: { value: LabelImageDesign | null; onChange: (v: LabelImageDesign | null) => void }) {
  const toast = useToast();
  const fileRef = useRef<HTMLInputElement>(null);
  const popoRef = useRef<HTMLDivElement>(null);
  const [busy, setBusy] = useState(false);

  const applySrc = (src: string) => onChange({ ...DEFAULT_IMAGE, ...(value ?? {}), src });

  async function fromUrl(url: string, revoke = false) {
    setBusy(true);
    try {
      applySrc(await shrinkImage(url));
    } catch {
      toast("그림을 읽지 못했어요. PNG·JPG 그림으로 다시 골라 주세요", "sad");
    } finally {
      if (revoke) URL.revokeObjectURL(url);
      setBusy(false);
    }
  }

  function addPopo() {
    const svg = popoRef.current?.querySelector("svg");
    if (!svg) return;
    const copy = svg.cloneNode(true) as SVGSVGElement;
    copy.setAttribute("width", "400");
    copy.setAttribute("height", "400");
    copy.removeAttribute("class");
    void fromUrl(`data:image/svg+xml;charset=utf-8,${encodeURIComponent(new XMLSerializer().serializeToString(copy))}`);
  }

  const set = (patch: Partial<LabelImageDesign>) => value && onChange({ ...value, ...patch });

  return (
    <div className="space-y-2.5">
      <p className="text-sm font-semibold">그림</p>
      <div className="flex flex-wrap gap-1.5">
        <button type="button" className="btn-soft btn-sm" disabled={busy} onClick={() => fileRef.current?.click()}>
          <ImagePlus size={14} /> {value ? "다른 그림 고르기" : "사진·그림 고르기"}
        </button>
        <button type="button" className="btn-soft btn-sm" disabled={busy} onClick={addPopo}>
          포포 넣기
        </button>
        {value && (
          <button type="button" className="btn-ghost btn-sm" onClick={() => onChange(null)}>
            <Trash2 size={14} /> 그림 빼기
          </button>
        )}
      </div>
      <input
        ref={fileRef}
        type="file"
        accept="image/*"
        className="hidden"
        aria-label="라벨에 넣을 그림"
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = "";
          if (f) void fromUrl(URL.createObjectURL(f), true);
        }}
      />
      <div ref={popoRef} className="hidden" aria-hidden>
        <Mascot mood="happy" size={120} />
      </div>
      {value && (
        <>
          <ChipRow
            label="자리"
            value={value.position}
            options={[
              ["left", "왼쪽"],
              ["right", "오른쪽"],
              ["full", "그림만"],
            ]}
            onChange={(position) => set({ position })}
          />
          <ChipRow
            label="모양"
            value={value.mode}
            options={[
              ["line", "선만 (또렷)"],
              ["dots", "점 무늬 (명암)"],
            ]}
            onChange={(mode) => set({ mode })}
          />
          <RangeRow label="진하기" value={value.darkness} min={0} max={100} unit="" onChange={(darkness) => set({ darkness })} />
          {value.position !== "full" && <RangeRow label="그림 칸" value={value.width} min={25} max={60} unit="%" onChange={(width) => set({ width })} />}
        </>
      )}
      <p className="text-[11px] leading-relaxed text-ink-faint">가게 로고나 직접 그린 그림이 잘 어울려요. 선 그림은 ‘선만’, 사진은 ‘점 무늬’로 해 보세요.</p>
    </div>
  );
}

function ChipRow<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: [T, string][]; onChange: (v: T) => void }) {
  return (
    <div className="flex items-center gap-2">
      <span className="w-14 shrink-0 text-sm">{label}</span>
      <div className="flex flex-wrap gap-1.5">
        {options.map(([v, t]) => (
          <button key={v} type="button" className="chip px-2.5 py-1 text-xs" data-on={value === v} onClick={() => onChange(v)}>
            {t}
          </button>
        ))}
      </div>
    </div>
  );
}

function RangeRow({ label, value, min, max, unit, onChange }: { label: string; value: number; min: number; max: number; unit: string; onChange: (v: number) => void }) {
  return (
    <div className="flex items-center gap-2">
      <span className="w-14 shrink-0 text-sm">{label}</span>
      <input
        type="range"
        min={min}
        max={max}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        aria-label={label}
        className="min-w-0 flex-1 accent-berry-500"
      />
      <span className="w-10 shrink-0 text-right font-mono text-xs tabular-nums">
        {value}
        {unit}
      </span>
    </div>
  );
}
