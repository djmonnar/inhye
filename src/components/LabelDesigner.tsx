"use client";

import { Palette, RotateCcw } from "lucide-react";
import { useEffect, useState } from "react";
import { autoSizes, dotsToPt, renderLabelCanvas, type LabelShow, type LabelStyle } from "@/lib/labelCanvas";
import { DEFAULT_DESIGN, fontById, LABEL_FONTS, loadFontCss, PT_MAX, PT_MIN } from "@/lib/labelDesign";
import type { LabelDesign, LabelStyleDesign, LabelTextDesign, Product } from "@/lib/types";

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
  const changed = JSON.stringify(sd) !== JSON.stringify(DEFAULT_DESIGN[target]);

  return (
    <details className="card group p-4" open>
      <summary className="flex cursor-pointer list-none items-center gap-2">
        <Palette size={18} className="text-berry-500" />
        <span className="font-cute text-lg">글꼴 · 글자 크기</span>
        <span className="ml-auto truncate text-xs text-ink-soft">
          {fontById(sd.name.font).name}
          {sd.price.font !== sd.name.font ? ` + ${fontById(sd.price.font).name}` : ""}
        </span>
      </summary>

      <div className="mt-3 space-y-4">
        {/* 미리보기 — 프린터로 가는 그림 그대로 */}
        <div>
          <div className="mx-auto w-full max-w-[380px]">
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
        </fieldset>

        <div className="flex items-center gap-2">
          {canEdit && changed && (
            <button type="button" className="btn-ghost btn-sm" onClick={() => set(DEFAULT_DESIGN[target])}>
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
          글꼴은 모두 상업용으로도 무료(SIL OFL)예요. 크기를 크게 골라 라벨을 넘치면 미리보기처럼 조금 줄여서 맞춰요.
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
