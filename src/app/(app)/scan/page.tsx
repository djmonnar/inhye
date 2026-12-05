"use client";

import { Camera, CameraOff, Minus, Pencil, Plus, ShoppingBasket, Undo2 } from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { BarcodeScanner, beep } from "@/components/BarcodeScanner";
import { Mascot } from "@/components/Mascot";
import { useToast } from "@/components/providers";
import { KIND_LABEL } from "@/components/SupplierSheet";
import { Loading, PageHeader, ProductThumb, Segmented, StockBadge } from "@/components/ui";
import { toInput } from "@/components/ProductForm";
import { productEditHref, productHref } from "@/lib/links";
import { ensureUrl, isWebBarcode, needsKioskSync, num, searchText, shortDate, WEB_BARCODE_MSG, won } from "@/lib/format";
import { useBarcodeIssues, useProducts, useRefresh, useSupplierMap } from "@/lib/queries";
import { store } from "@/lib/store";
import type { Product } from "@/lib/types";
import { useWedgeScanner } from "@/lib/useWedgeScanner";

type Mode = "find" | "in" | "out";

interface LogItem {
  key: number;
  product: Product;
  /** 입고 화면에서 한 건지 출고 화면에서 한 건지 (수량 고치기는 화면별로 따로 세요) */
  mode: "in" | "out";
  delta: number;
  stock: number;
  undone?: boolean;
}

/**
 * 찍은 상품의 이번 입고(출고) 수량 고치기 — 한 번 찍고 “20”처럼 적으면 그 수량이 돼요 (2026-12-06).
 * 적는 동안엔 카메라가 같은 상품을 또 세지 않게 스캔을 잠깐 멈춰요(onEditing).
 */
function QtyBox({
  mode,
  total,
  stock,
  onApply,
  onEditing,
}: {
  mode: "in" | "out";
  total: number;
  stock: number;
  onApply: (n: number) => Promise<void>;
  onEditing: (on: boolean) => void;
}) {
  const [v, setV] = useState(String(total));
  const [focused, setFocused] = useState(false);
  const [busy, setBusy] = useState(false);
  const box = useRef<HTMLFormElement>(null);
  const n = Math.min(9999, Math.max(0, Math.floor(Number(v) || 0)));
  const dirty = n !== total;
  const word = mode === "in" ? "입고" : "출고";

  // 카메라 아래라 안 보일 수 있어서, 찍으면 수량 칸이 보이게 살짝 내려요 (이미 보이면 그대로)
  useEffect(() => {
    box.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, []);

  useEffect(() => {
    onEditing(focused || dirty);
    return () => onEditing(false);
  }, [focused, dirty, onEditing]);

  return (
    <form
      ref={box}
      className="mt-3 scroll-mb-32 rounded-2xl bg-butter-100 p-3"
      onSubmit={async (e) => {
        e.preventDefault();
        if (!dirty || busy) return;
        setBusy(true);
        await onApply(n);
        setBusy(false);
      }}
    >
      <p className="text-sm font-semibold text-butter-700">이번에 {word}한 수량</p>
      <div className="mt-2 flex items-center gap-2">
        <button type="button" className="btn-soft h-11 w-11 shrink-0 px-0" aria-label="하나 빼기" onClick={() => setV(String(Math.max(0, n - 1)))}>
          <Minus size={18} />
        </button>
        <input
          className="input text-center font-cute text-lg tabular-nums"
          inputMode="numeric"
          aria-label={`${word} 수량`}
          value={v}
          onChange={(e) => setV(e.target.value.replace(/\D/g, "").slice(0, 4))}
          onFocus={(e) => {
            setFocused(true);
            e.target.select();
          }}
          onBlur={() => setFocused(false)}
        />
        <button type="button" className="btn-soft h-11 w-11 shrink-0 px-0" aria-label="하나 더하기" onClick={() => setV(String(Math.min(9999, n + 1)))}>
          <Plus size={18} />
        </button>
        <button type="submit" className="btn-primary shrink-0" disabled={!dirty || busy}>
          {busy ? "고치는 중" : "적용"}
        </button>
      </div>
      <div className="mt-2 flex flex-wrap gap-1.5">
        {[5, 10, 20, 30, 50].map((k) => (
          <button key={k} type="button" className="chip" data-on={n === k} onClick={() => setV(String(k))}>
            {k}개
          </button>
        ))}
      </div>
      <p className="mt-1.5 text-xs text-butter-700">
        {dirty ? `‘적용’을 누르면 ${word} ${num(total)}개 → ${num(n)}개로 고쳐요. 적는 동안엔 스캔을 잠깐 멈춰요.` : `지금 재고 ${num(stock)}개`}
      </p>
    </form>
  );
}

const sameCode = (a: string, b: string) => a.replace(/^0+/, "") === b.replace(/^0+/, "");

/**
 * 앱에 없는 바코드 → 이미 있는 상품(대개 빅솔론에서 자동 등록돼 바코드가 빈 상품)에 붙여요.
 * 빅솔론에 같은 바코드로 등록된 상품이면 그대로 두고, 아니면 빅솔론에도 넣어야 리더기에서 찍혀요.
 */
function AttachBarcode({ code, products, onDone }: { code: string; products: Product[]; onDone: (p: Product) => void }) {
  const toast = useToast();
  const refresh = useRefresh();
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState(false);
  const list = useMemo(() => {
    const needle = searchText(q);
    return products
      .filter((p) => !p.barcode || isWebBarcode(p.barcode))
      .filter((p) => !needle || searchText(p.name, p.category).includes(needle))
      .slice(0, 6);
  }, [products, q]);

  async function attach(p: Product) {
    setBusy(true);
    try {
      const wasClean = !needsKioskSync(p);
      const saved = await store().saveProduct({ ...toInput(p), barcode: code }, p.id);
      // 빅솔론에서 온 상품에 리더기 바코드를 붙인 거라 ‘반영 필요’로 바꾸지 않아요
      if (wasClean) await store().markKioskSynced([p.id]);
      await refresh("products");
      toast(`‘${p.name}’에 바코드를 붙였어요`, "wow");
      onDone(saved);
    } catch (e) {
      toast(e instanceof Error ? e.message : "붙이지 못했어요", "sad");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mt-4 w-full text-left">
      <p className="font-cute">이미 있는 상품에 붙이기</p>
      <p className="text-xs text-ink-soft">빅솔론에 등록된 상품이면 여기서 골라요. 바코드가 빈 상품만 보여요.</p>
      <input className="input mt-2" placeholder="상품 이름으로 찾기" value={q} onChange={(e) => setQ(e.target.value)} aria-label="붙일 상품 찾기" />
      <ul className="mt-2 space-y-1">
        {list.map((p) => (
          <li key={p.id}>
            <button
              type="button"
              disabled={busy}
              className="flex w-full items-center gap-2 rounded-2xl bg-cream px-3 py-2 text-left text-sm active:bg-cream-deep"
              onClick={() => void attach(p)}
            >
              <span className="min-w-0 flex-1 truncate">{p.name}</span>
              <span className="shrink-0 text-xs text-ink-soft">{p.category}</span>
            </button>
          </li>
        ))}
        {list.length === 0 && <li className="text-xs text-ink-faint">바코드가 빈 상품이 없어요</li>}
      </ul>
    </div>
  );
}

function ScanInner() {
  const params = useSearchParams();
  const toast = useToast();
  const refresh = useRefresh();
  const { data: products, isLoading } = useProducts();
  const { data: issues = [] } = useBarcodeIssues();
  const suppliers = useSupplierMap();
  const [mode, setMode] = useState<Mode>("find");
  const [camera, setCamera] = useState(true);
  const [manual, setManual] = useState("");
  const [result, setResult] = useState<{ code: string; product?: Product } | null>(null);
  const [log, setLog] = useState<LogItem[]>([]);
  const seq = useRef(0);
  const handledParam = useRef(false);
  // 수량을 적는 동안엔 카메라·스캐너가 찍어도 세지 않아요
  const hold = useRef(false);
  const setHold = useCallback((on: boolean) => {
    hold.current = on;
  }, []);

  const find = useCallback(
    (code: string) => (products ?? []).find((p) => p.barcode && sameCode(p.barcode, code)),
    [products],
  );

  const handle = useCallback(
    async (raw: string) => {
      const code = raw.trim();
      if (!code) return;
      const product = find(code);
      setResult({ code, product });
      if (!product || mode === "find") return;
      const delta = mode === "in" ? 1 : -1;
      try {
        const stock = await store().addMove({
          product_id: product.id,
          kind: mode,
          qty: delta,
          memo: "스캔",
        });
        setLog((l) => [{ key: ++seq.current, product, mode, delta, stock }, ...l].slice(0, 50));
        void refresh("products", "moves");
      } catch (e) {
        toast(e instanceof Error ? e.message : "재고를 바꾸지 못했어요", "sad");
      }
    },
    [find, mode, refresh, toast],
  );

  useWedgeScanner((code) => {
    if (hold.current) return;
    beep();
    void handle(code);
  });

  useEffect(() => {
    const code = params.get("code");
    if (code && products && !handledParam.current) {
      handledParam.current = true;
      void handle(code);
    }
  }, [params, products, handle]);

  async function undo(item: LogItem) {
    try {
      await store().addMove({
        product_id: item.product.id,
        kind: item.delta > 0 ? "out" : "in",
        qty: -item.delta,
        memo: "스캔 되돌리기",
      });
      setLog((l) => l.map((x) => (x.key === item.key ? { ...x, undone: true } : x)));
      void refresh("products", "moves");
    } catch (e) {
      toast(e instanceof Error ? e.message : "되돌리지 못했어요", "sad");
    }
  }

  const live = result?.product ? (products ?? []).find((p) => p.id === result.product?.id) ?? result.product : undefined;
  const supplier = live?.supplier_id ? suppliers.get(live.supplier_id) : undefined;
  const totals = log
    .filter((l) => !l.undone)
    .reduce<Map<string, { product: Product; qty: number }>>((acc, l) => {
      const cur = acc.get(l.product.id) ?? { product: l.product, qty: 0 };
      acc.set(l.product.id, { ...cur, qty: cur.qty + l.delta });
      return acc;
    }, new Map());

  /** 이 화면(입고/출고)에서 이번에 센 수량 — 되돌린 건 빼고 */
  const modeTotal = (productId: string, m: "in" | "out") =>
    Math.max(
      0,
      log.filter((l) => !l.undone && l.mode === m && l.product.id === productId).reduce((sum, l) => sum + (m === "in" ? l.delta : -l.delta), 0),
    );

  /** 찍은 뒤 수량 고치기: 이번에 센 수량을 n개로 (모자란 만큼 더하거나 넘친 만큼 빼요) */
  async function setTotal(product: Product, n: number) {
    if (mode === "find") return;
    const diff = (mode === "in" ? 1 : -1) * (n - modeTotal(product.id, mode));
    if (!diff) return;
    try {
      const stock = await store().addMove({ product_id: product.id, kind: diff > 0 ? "in" : "out", qty: diff, memo: "스캔 수량" });
      setLog((l) => [{ key: ++seq.current, product, mode, delta: diff, stock }, ...l].slice(0, 50));
      void refresh("products", "moves");
      toast(`${mode === "in" ? "입고" : "출고"} ${num(n)}개로 고쳤어요`, "wow");
    } catch (e) {
      toast(e instanceof Error ? e.message : "수량을 고치지 못했어요", "sad");
    }
  }

  if (isLoading) return <Loading />;

  return (
    <div>
      <PageHeader
        title="바코드 스캔"
        right={
          <button
            type="button"
            className="btn-soft btn-sm px-2.5"
            aria-label={camera ? "카메라 끄기" : "카메라 켜기"}
            onClick={() => setCamera((c) => !c)}
          >
            {camera ? <CameraOff size={18} /> : <Camera size={18} />}
          </button>
        }
      />
      <div className="space-y-3">
        <Segmented<Mode>
          value={mode}
          onChange={(m) => {
            setMode(m);
            setResult(null);
          }}
          options={[
            { value: "find", label: "🔍 상품 찾기" },
            { value: "in", label: "📦 입고 +1" },
            { value: "out", label: "🛍️ 출고 −1" },
          ]}
        />
        {mode !== "find" && (
          <p className="rounded-2xl bg-butter-100 px-3 py-2 text-center text-sm text-butter-700">
            {mode === "in" ? "찍으면 1개 입고돼요. 여러 개면 찍은 뒤 수량을 적어 주세요" : "찍으면 1개 출고돼요. 여러 개면 찍은 뒤 수량을 적어 주세요"}
          </p>
        )}

        {camera && (
          <BarcodeScanner
            className="aspect-[4/3] max-h-[46vh] w-full"
            onDetected={(c) => {
              if (!hold.current) void handle(c);
            }}
          />
        )}

        <form
          onSubmit={(e) => {
            e.preventDefault();
            void handle(manual);
            setManual("");
          }}
          className="flex gap-2"
        >
          <input
            className="input font-mono tabular-nums"
            inputMode="numeric"
            placeholder="바코드 직접 입력 · USB 스캐너도 OK"
            value={manual}
            onChange={(e) => setManual(e.target.value)}
          />
          <button type="submit" className="btn-primary shrink-0">
            찾기
          </button>
        </form>

        {result &&
          (live ? (
            <section className="card animate-pop-in p-3">
              <Link href={productHref(live.id)} className="flex items-center gap-3">
                <ProductThumb product={live} className="h-20 w-20" />
                <div className="min-w-0 flex-1">
                  <p className="truncate font-cute text-lg">{live.name}</p>
                  <p className="font-cute text-xl tabular-nums text-berry-600">{won(live.sale_price)}</p>
                  <div className="mt-0.5 flex items-center gap-1">
                    <StockBadge product={live} />
                    <span className="text-xs text-ink-faint">원가 {won(live.cost_price)}</span>
                  </div>
                </div>
              </Link>
              {mode !== "find" && (
                <QtyBox
                  key={`${live.id}:${mode}:${modeTotal(live.id, mode)}`}
                  mode={mode}
                  total={modeTotal(live.id, mode)}
                  stock={live.stock_qty}
                  onApply={(n) => setTotal(live, n)}
                  onEditing={setHold}
                />
              )}
              <div className="mt-3 rounded-2xl bg-cream p-3 text-sm">
                <span className="text-ink-soft">산 곳 </span>
                <b>{supplier ? `${supplier.name} (${KIND_LABEL[supplier.kind]})` : "미지정"}</b>
                {live.supplier_sku && <p className="mt-0.5 truncate text-xs text-ink-soft">{live.supplier_sku}</p>}
              </div>
              <div className="mt-2 grid grid-cols-2 gap-2">
                {live.purchase_url ? (
                  <a href={ensureUrl(live.purchase_url)} target="_blank" rel="noreferrer" className="btn-primary btn-sm">
                    <ShoppingBasket size={16} /> 다시 주문
                  </a>
                ) : (
                  <Link href={productHref(live.id)} className="btn-primary btn-sm">
                    상세 보기
                  </Link>
                )}
                <Link href={productEditHref(live.id)} className="btn-soft btn-sm">
                  <Pencil size={16} /> 수정
                </Link>
              </div>
            </section>
          ) : (
            <section className="card flex animate-pop-in flex-col items-center p-5 text-center">
              <Mascot mood="sad" size={72} />
              {isWebBarcode(result.code) ? (
                <>
                  <p className="mt-2 font-cute text-lg">QR코드를 찍었어요</p>
                  <p className="break-all font-mono text-xs text-ink-soft">{result.code}</p>
                  <p className="mt-2 text-sm text-ink-soft">{WEB_BARCODE_MSG}</p>
                </>
              ) : (
                <>
                  <p className="mt-2 font-cute text-lg">앱에 없는 바코드예요</p>
                  <p className="font-mono text-sm text-ink-soft">{result.code}</p>
                  {(() => {
                    const issued = issues.find((i) => i.code === result.code);
                    return issued ? (
                      <p className="mt-1 rounded-xl bg-matcha-100 px-2 py-1 text-xs text-matcha-700">
                        라벨 화면에서 상품 없이 만든 바코드예요{issued.name ? ` · ‘${issued.name}’` : ""} ({shortDate(issued.created_at)}). 빅솔론 상품에 이 번호를 넣었다면
                        아래에서 그 상품에 붙여 주세요.
                      </p>
                    ) : null;
                  })()}
                  <AttachBarcode
                    code={result.code}
                    products={products ?? []}
                    onDone={(p) => setResult({ code: result.code, product: p })}
                  />
                  <Link href={`/products/new?barcode=${encodeURIComponent(result.code)}`} className="btn-ghost btn-sm mt-3">
                    <Plus size={16} /> 새 상품으로 등록 (빅솔론에도 올려야 해요)
                  </Link>
                </>
              )}
            </section>
          ))}

        {totals.size > 0 && (
          <section className="card p-3">
            <p className="mb-2 font-cute">이번에 스캔한 것</p>
            <ul className="space-y-1.5 text-sm">
              {[...totals.values()].map((t) => (
                <li key={t.product.id} className="flex items-center gap-2">
                  <span className="flex-1 truncate">{t.product.name}</span>
                  <span className={`font-cute tabular-nums ${t.qty >= 0 ? "text-matcha-700" : "text-berry-600"}`}>
                    {t.qty > 0 ? "+" : ""}
                    {num(t.qty)}
                  </span>
                </li>
              ))}
            </ul>
            <div className="mt-3 border-t-2 border-dashed border-line pt-2">
              {log.slice(0, 5).map((l) => (
                <div key={l.key} className="flex items-center gap-2 py-1 text-xs text-ink-soft">
                  <span className={`flex-1 truncate ${l.undone ? "line-through" : ""}`}>
                    {l.product.name} {l.delta > 0 ? "+" : "−"}
                    {num(Math.abs(l.delta))} → {num(l.stock)}개
                  </span>
                  {!l.undone && (
                    <button type="button" className="flex items-center gap-0.5 text-berry-600" onClick={() => undo(l)}>
                      <Undo2 size={12} /> 되돌리기
                    </button>
                  )}
                </div>
              ))}
            </div>
          </section>
        )}
      </div>
    </div>
  );
}

export default function ScanPage() {
  return (
    <Suspense fallback={<Loading />}>
      <ScanInner />
    </Suspense>
  );
}
