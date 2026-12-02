import JsBarcode from "jsbarcode";
import { barcodeFormat } from "@/components/BarcodeSvg";
import { won } from "./format";
import { DEFAULT_DESIGN, fontById, fontCss, loadFontCss, type LabelFont } from "./labelDesign";
import type { LabelDesign, Product } from "./types";

/** 203dpi 라벨 프린터 = 1mm에 8점 */
export const DOTS_PER_MM = 8;

export type LabelStyle = "label" | "price";
export interface LabelShow {
  name: boolean;
  price: boolean;
  barcode: boolean;
}

const FONT = '"Pretendard Variable", Pretendard, sans-serif';

/** pt(글자 크기) → 프린터 점 (203dpi) */
export const ptToDots = (pt: number) => Math.round(((pt * 25.4) / 72) * DOTS_PER_MM);
/** 프린터 점 → pt (화면에 ‘자동 = 약 11pt’로 보여 줄 때) */
export const dotsToPt = (dots: number) => Math.round(((dots / DOTS_PER_MM) * 72) / 25.4);

/** 그 글꼴로 이 글자들을 그릴 수 있게 미리 받아 둬요 (못 받으면 있는 글꼴로) */
async function ensureFont(font: string, text: string) {
  try {
    await document.fonts.load(font, text);
  } catch {
    /* fall back to whatever is available */
  }
}

/** Shrinks (down to 70%) then truncates with … so the text fits maxWidth. `font(s)` = 크기 s일 때 ctx.font 값 */
function fitText(
  ctx: CanvasRenderingContext2D,
  text: string,
  size: number,
  maxWidth: number,
  font: (s: number) => string = (s) => `700 ${s}px ${FONT}`,
): { text: string; size: number } {
  let s = size;
  ctx.font = font(s);
  while (ctx.measureText(text).width > maxWidth && s > size * 0.7) {
    s -= 1;
    ctx.font = font(s);
  }
  if (ctx.measureText(text).width <= maxWidth) return { text, size: s };
  let t = text;
  while (t.length > 1 && ctx.measureText(`${t}…`).width > maxWidth) t = t.slice(0, -1);
  return { text: `${t}…`, size: s };
}

/** 라벨 글자 자동 크기 (프린터 점) — 디자인에서 크기를 비워 두면 이걸 써요 */
export function autoSizes(style: LabelStyle, hMm: number, hasName = true, hasPrice = true) {
  const H = Math.round(hMm * DOTS_PER_MM);
  if (style === "price") {
    return {
      name: Math.max(16, Math.round(H * (hasPrice ? 0.2 : 0.26))),
      price: Math.max(18, Math.round(H * (hasName ? 0.32 : 0.45))),
      code: Math.max(16, Math.round(H * 0.15)),
    };
  }
  return { name: Math.max(18, Math.round(H * 0.19)), price: Math.max(18, Math.round(H * 0.19)), code: Math.max(16, Math.round(H * 0.15)) };
}

/** 바코드 양옆에 남길 빈 공간(모듈 수, 한쪽) — 라벨 가장자리까지 포함 */
const QUIET_MODULES = 5;

/**
 * 글자를 maxWidth 안에 최대 maxLines 줄로 나눠요 — 띄어쓰기에서 먼저, 너무 긴 낱말은 글자 단위로.
 * 넘치면 마지막 줄 끝을 …로 (fits = false).
 */
function wrapText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number, maxLines: number): { lines: string[]; fits: boolean } {
  const fit = (t: string) => ctx.measureText(t).width <= maxWidth;
  const lines: string[] = [];
  let cur = "";
  for (const word of text.split(/\s+/).filter(Boolean)) {
    const joined = cur ? `${cur} ${word}` : word;
    if (fit(joined)) {
      cur = joined;
      continue;
    }
    if (cur) lines.push(cur);
    cur = "";
    if (fit(word)) {
      cur = word;
      continue;
    }
    for (const ch of Array.from(word)) {
      if (fit(cur + ch)) cur += ch;
      else {
        if (cur) lines.push(cur);
        cur = ch;
      }
    }
  }
  if (cur) lines.push(cur);
  if (lines.length <= maxLines) return { lines, fits: true };
  const kept = lines.slice(0, maxLines);
  let last = `${kept[maxLines - 1]} ${lines.slice(maxLines).join(" ")}`;
  while (last.length > 1 && !fit(`${last}…`)) last = last.slice(0, -1);
  kept[maxLines - 1] = `${last.trimEnd()}…`;
  return { lines: kept, fits: false };
}

function barcodeCanvas(value: string, maxWidth: number, barHeight: number, digits: number | null): HTMLCanvasElement | null {
  const format = barcodeFormat(value);
  const draw = (moduleWidth: number, height: number, withDigits: boolean) => {
    const c = document.createElement("canvas");
    JsBarcode(c, value, {
      format,
      width: moduleWidth,
      height,
      margin: 0,
      displayValue: withDigits,
      fontSize: digits ?? 0,
      textMargin: 0,
      font: FONT,
      background: "#ffffff",
      lineColor: "#000000",
    });
    return c;
  };
  try {
    const modules = draw(1, 1, false).width;
    // 라벨 가로를 거의 꽉 채워요 (사장님 요청 2026-11-17): 양옆 빈 공간은 5모듈씩만 — maxWidth는 라벨 전체 폭.
    // 막대 굵기는 정수 점으로 (선명하게, 스캔 잘 되게). 40mm 라벨: 8자리 4점(약 84%), 13자리 3점(약 89%).
    let moduleWidth = Math.max(1, Math.min(4, Math.floor(maxWidth / (modules + QUIET_MODULES * 2))));
    let c = draw(moduleWidth, Math.max(8, barHeight), digits !== null);
    while (c.width > maxWidth && moduleWidth > 1) {
      moduleWidth -= 1;
      c = draw(moduleWidth, Math.max(8, barHeight), digits !== null);
    }
    return c;
  } catch {
    return null;
  }
}

const imageCache = new Map<string, Promise<HTMLImageElement>>();

/** 라벨 그림 읽기 (같은 그림은 한 번만 풀어요) */
function loadImage(src: string): Promise<HTMLImageElement> {
  let p = imageCache.get(src);
  if (!p) {
    p = new Promise<HTMLImageElement>((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error("그림을 읽지 못했어요"));
      img.src = src;
    });
    imageCache.set(src, p);
    if (imageCache.size > 6) imageCache.delete(imageCache.keys().next().value as string);
  }
  return p;
}

/**
 * 회색 그림을 프린터 점(검정/흰색)으로 — 선만: 기준보다 어두우면 검정 / 점 무늬: 명암을 점의 촘촘함으로(Floyd–Steinberg).
 * darkness 0~100 (50 = 보통, 높을수록 더 까맣게)
 */
export function toPrinterDots(img: ImageData, mode: "line" | "dots", darkness = 50) {
  const { width: w, height: h, data: px } = img;
  const g = new Float32Array(w * h);
  for (let i = 0; i < w * h; i += 1) {
    const a = px[i * 4 + 3] / 255;
    g[i] = (0.299 * px[i * 4] + 0.587 * px[i * 4 + 1] + 0.114 * px[i * 4 + 2]) * a + 255 * (1 - a);
  }
  if (mode === "line") {
    const t = 70 + darkness * 1.5;
    for (let i = 0; i < w * h; i += 1) g[i] = g[i] < t ? 0 : 255;
  } else {
    const shift = (50 - darkness) * 2.4;
    for (let i = 0; i < w * h; i += 1) g[i] += shift;
    for (let y = 0; y < h; y += 1) {
      for (let x = 0; x < w; x += 1) {
        const i = y * w + x;
        const old = g[i];
        const v = old < 128 ? 0 : 255;
        const e = old - v;
        g[i] = v;
        if (x + 1 < w) g[i + 1] += (e * 7) / 16;
        if (y + 1 < h) {
          if (x > 0) g[i + w - 1] += (e * 3) / 16;
          g[i + w] += (e * 5) / 16;
          if (x + 1 < w) g[i + w + 1] += e / 16;
        }
      }
    }
  }
  for (let i = 0; i < w * h; i += 1) {
    const v = g[i] < 128 ? 0 : 255;
    px[i * 4] = px[i * 4 + 1] = px[i * 4 + 2] = v;
    px[i * 4 + 3] = 255;
  }
}

/** 그림을 칸 안에 비율 그대로 맞춰(가운데) 프린터 점으로 바꿔 그려요 */
function drawMonoImage(
  ctx: CanvasRenderingContext2D,
  pic: HTMLImageElement,
  box: { x: number; y: number; w: number; h: number },
  mode: "line" | "dots",
  darkness: number,
) {
  const s = Math.min(box.w / pic.naturalWidth, box.h / pic.naturalHeight);
  const w = Math.max(1, Math.round(pic.naturalWidth * s));
  const h = Math.max(1, Math.round(pic.naturalHeight * s));
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  const x = c.getContext("2d");
  if (!x) return;
  x.fillStyle = "#fff";
  x.fillRect(0, 0, w, h);
  x.imageSmoothingEnabled = true;
  x.imageSmoothingQuality = "high";
  x.drawImage(pic, 0, 0, w, h);
  const data = x.getImageData(0, 0, w, h);
  toPrinterDots(data, mode, darkness);
  x.putImageData(data, 0, 0);
  ctx.drawImage(c, Math.round(box.x + (box.w - w) / 2), Math.round(box.y + (box.h - h) / 2));
}

export async function renderLabelCanvas(
  p: Pick<Product, "name" | "barcode" | "sale_price">,
  size: { w: number; h: number },
  show: LabelShow,
  style: LabelStyle,
  offsetXmm = 0,
  offsetYmm = 0,
  design: LabelDesign = DEFAULT_DESIGN,
): Promise<HTMLCanvasElement> {
  const W = Math.round(size.w * DOTS_PER_MM);
  const H = Math.round(size.h * DOTS_PER_MM);
  const pad = Math.round(1.5 * DOTS_PER_MM);
  const inner = W - pad * 2;
  const price = won(p.sale_price);
  // 이름이 비었거나 가격이 0원이면 안 찍어요 (상품 없이 만든 바코드 라벨 등) — 그만큼 다른 게 커져요
  const showName = show.name && p.name.trim() !== "";
  const showPrice = show.price && p.sale_price > 0;
  const name = showName ? p.name.trim() : "";

  // 바코드 라벨인데 바코드를 끄거나 번호가 없으면 ‘이름+가격만’ 모양으로
  const textOnly = style === "price" || !show.barcode || !p.barcode;
  const d = design[textOnly ? "price" : "label"] ?? DEFAULT_DESIGN[textOnly ? "price" : "label"];
  const nf: LabelFont = fontById(d.name.font);
  const pf: LabelFont = fontById(d.price.font);
  await Promise.all([loadFontCss(nf), loadFontCss(pf)]);
  const auto = autoSizes(textOnly ? "price" : "label", size.h, Boolean(name), showPrice);
  const nameFont = (s: number) => fontCss(nf, nf.weight, s);
  const priceFont = (s: number) => fontCss(pf, pf.heavy, s);

  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("canvas unavailable");
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, W, H);
  ctx.imageSmoothingEnabled = false;
  ctx.translate(Math.round(offsetXmm * DOTS_PER_MM), Math.round(offsetYmm * DOTS_PER_MM));
  ctx.fillStyle = "#000";
  ctx.textAlign = "center";
  ctx.textBaseline = "alphabetic";

  // 이름+가격만 (‘가격표’, 2026-12-01 사장님 요청): 바코드 없이 이름(두 줄까지)과 가격을 크게, 가운데에.
  //   그림(2026-12-02)을 넣으면 그림 칸을 빼고 남은 자리에서 가운데로.
  if (textOnly) {
    let area = { x: pad, w: inner };
    const im = d.image;
    if (im) {
      const pic = await loadImage(im.src).catch(() => null);
      if (pic) {
        const edge = Math.round(pad / 2);
        if (im.position === "full") {
          drawMonoImage(ctx, pic, { x: edge, y: edge, w: W - edge * 2, h: H - edge * 2 }, im.mode, im.darkness);
          return canvas;
        }
        const boxW = Math.round((W * im.width) / 100);
        const gapX = DOTS_PER_MM; // 그림과 글자 사이 1mm
        const box = im.position === "left" ? { x: edge, y: edge, w: boxW - edge, h: H - edge * 2 } : { x: W - boxW, y: edge, w: boxW - edge, h: H - edge * 2 };
        drawMonoImage(ctx, pic, box, im.mode, im.darkness);
        area = im.position === "left" ? { x: boxW + gapX, w: W - boxW - gapX - pad } : { x: pad, w: W - boxW - gapX - pad };
      }
    }
    const cx = area.x + area.w / 2;
    let nsMax = d.name.size ? ptToDots(d.name.size) : auto.name;
    let psMax = d.price.size ? ptToDots(d.price.size) : auto.price;
    await ensureFont(nameFont(nsMax), name || "0");
    await ensureFont(priceFont(psMax), `${price}0123456789`);
    const avail = H - pad; // 위아래 여백은 반씩만
    let nameLines: string[] = [];
    let ns = nsMax;
    let pfit: { text: string; size: number } | null = null;
    let lineH = 0;
    let gap = 0;
    let total = 0;
    // 크게 골라 라벨을 넘치면 둘 다 조금씩 줄여요 (미리보기에 보이는 그대로 인쇄돼요)
    for (let tries = 0; tries < 40; tries += 1) {
      nameLines = [];
      ns = nsMax;
      if (name) {
        const nameMin = Math.max(10, Math.round(nsMax * (d.name.size ? 0.7 : 0.55)));
        for (; ; ns -= 1) {
          ctx.font = nameFont(ns);
          const r = wrapText(ctx, name, area.w, 2);
          nameLines = r.lines;
          if (r.fits || ns <= nameMin) break;
        }
      }
      pfit = showPrice ? fitText(ctx, price, psMax, area.w, priceFont) : null;
      lineH = Math.round(ns * 1.18);
      gap = nameLines.length && pfit ? Math.round(H * 0.04) : 0;
      total = nameLines.length * lineH + gap + (pfit ? pfit.size : 0);
      if (total <= avail || (nsMax <= 10 && psMax <= 10)) break;
      nsMax = Math.max(10, Math.floor(nsMax * 0.93));
      psMax = Math.max(10, Math.floor(psMax * 0.93));
    }
    let y = Math.max(Math.round(pad / 2), Math.round((H - total) / 2));
    ctx.font = nameFont(ns);
    for (const line of nameLines) {
      ctx.fillText(line, cx, y + ns * 0.92);
      y += lineH;
    }
    if (pfit) {
      ctx.font = priceFont(pfit.size);
      ctx.fillText(pfit.text, cx, y + gap + pfit.size * 0.86);
    }
    return canvas;
  }

  // 바코드 라벨 (사장님 예시 라벨과 같게, 2026-11-17):
  //   맨 위 한 줄 ‘이름 가격’ · 가운데 바코드 막대 (가로 꽉) · 아래 바코드 번호 (가운데)
  const code = p.barcode as string;
  let nS = d.name.size ? ptToDots(d.name.size) : auto.name;
  let pS = d.price.size ? ptToDots(d.price.size) : auto.price;
  let cS = d.code.size ? ptToDots(d.code.size) : auto.code;
  await ensureFont(nameFont(nS), name || "0");
  await ensureFont(priceFont(Math.max(pS, cS)), `${price}${code}0123456789`);
  const barGap = Math.round(DOTS_PER_MM * 0.4);
  const minBar = Math.round(H * 0.3);
  // 글자를 크게 골라도 바코드 막대는 라벨 높이의 30%는 남겨요 (스캔되게) — 모자라면 글자를 조금씩 줄여요
  for (let tries = 0; tries < 40; tries += 1) {
    const lineH = name || showPrice ? Math.round(Math.max(name ? nS : 0, showPrice ? pS : 0) * 1.12) : 0;
    const barH = H - pad * 2 - lineH - Math.round(cS * 1.05) - barGap * 2;
    if (barH >= minBar || (nS <= 10 && pS <= 10 && cS <= 10)) break;
    nS = Math.max(10, Math.floor(nS * 0.93));
    pS = Math.max(10, Math.floor(pS * 0.93));
    cS = Math.max(10, Math.floor(cS * 0.93));
  }

  let top = pad;
  let bottom = H - pad;
  if (name || showPrice) {
    // 이름과 가격은 글꼴이 달라도 한 줄에 — 넘치면 둘 다 70%까지 줄이고, 그래도 넘치면 이름 끝을 …로
    const measure = (t: string, f: string) => {
      ctx.font = f;
      return t ? ctx.measureText(t).width : 0;
    };
    let k = 1;
    let sep = 0;
    let wN = 0;
    let wP = 0;
    for (; ; k -= 0.02) {
      sep = name && showPrice ? Math.round(Math.min(nS, pS) * k * 0.6) : 0;
      wN = measure(name, nameFont(Math.round(nS * k)));
      wP = showPrice ? measure(price, priceFont(Math.round(pS * k))) : 0;
      if (wN + sep + wP <= inner || k <= 0.7) break;
    }
    const ns = Math.round(nS * k);
    const ps = Math.round(pS * k);
    let nameText = name;
    if (wN + sep + wP > inner && name) {
      ctx.font = nameFont(ns);
      const room = Math.max(0, inner - sep - wP);
      while (nameText.length > 1 && ctx.measureText(`${nameText}…`).width > room) nameText = nameText.slice(0, -1);
      nameText = `${nameText}…`;
      wN = ctx.measureText(nameText).width;
    }
    const lineSize = Math.max(name ? ns : 0, showPrice ? ps : 0);
    const base = top + lineSize * 0.9;
    let x = (W - (wN + sep + wP)) / 2;
    ctx.textAlign = "left";
    if (name) {
      ctx.font = nameFont(ns);
      ctx.fillText(nameText, x, base);
      x += wN + sep;
    }
    if (showPrice) {
      ctx.font = priceFont(ps);
      ctx.fillText(price, x, base);
    }
    ctx.textAlign = "center";
    top += Math.round(lineSize * 1.12);
  }

  const fc = fitText(ctx, code, cS, inner, (s) => fontCss(pf, pf.weight, s));
  ctx.font = fontCss(pf, pf.weight, fc.size);
  ctx.fillText(fc.text, W / 2, bottom - fc.size * 0.1);
  bottom -= Math.round(fc.size * 1.05);
  const barH = bottom - top - barGap * 2;
  const bc = barcodeCanvas(code, W, barH, null);
  if (bc) ctx.drawImage(bc, Math.round((W - bc.width) / 2), top + barGap + Math.max(0, Math.round((barH - bc.height) / 2)));
  return canvas;
}

/** 위치·크기 맞추기용: 테두리 + 십자선 + 글자 */
export async function renderTestCanvas(size: { w: number; h: number }, offsetXmm = 0, offsetYmm = 0): Promise<HTMLCanvasElement> {
  const W = Math.round(size.w * DOTS_PER_MM);
  const H = Math.round(size.h * DOTS_PER_MM);
  const fontSize = Math.max(16, Math.round(H * 0.12));
  await ensureFont(`700 ${fontSize}px ${FONT}`, "포포하우스 테스트 0123456789×mm");
  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("canvas unavailable");
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, W, H);
  ctx.translate(Math.round(offsetXmm * DOTS_PER_MM), Math.round(offsetYmm * DOTS_PER_MM));
  ctx.strokeStyle = "#000";
  ctx.lineWidth = 3;
  ctx.strokeRect(4, 4, W - 8, H - 8);
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(W / 2, 4);
  ctx.lineTo(W / 2, H - 4);
  ctx.moveTo(4, H / 2);
  ctx.lineTo(W - 4, H / 2);
  ctx.stroke();
  ctx.fillStyle = "#000";
  ctx.textAlign = "center";
  ctx.font = `700 ${fontSize}px ${FONT}`;
  ctx.fillText("포포하우스 테스트", W / 2, H / 2 - fontSize * 0.4);
  ctx.fillText(`${size.w}×${size.h}mm`, W / 2, H / 2 + fontSize * 1.2);
  return canvas;
}
