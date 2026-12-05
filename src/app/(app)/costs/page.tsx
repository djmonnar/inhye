"use client";

import { Check, CircleAlert, Download, Loader2, Search } from "lucide-react";
import Link from "next/link";
import { useMemo, useRef, useState } from "react";
import { toInput } from "@/components/ProductForm";
import { useToast } from "@/components/providers";
import { Loading, PageHeader } from "@/components/ui";
import { marginOf, marginRateOf, packMatches, rateTone, unitCostOf } from "@/lib/costSheet";
import { download, exportCostSheet } from "@/lib/excel";
import { num, searchText, won } from "@/lib/format";
import { useProducts, useRefresh, useSuppliers } from "@/lib/queries";
import { store } from "@/lib/store";
import type { Product, ProductInput } from "@/lib/types";

/**
 * 원가표 (2026-12-05) — 엑셀처럼 한 줄에 한 상품:
 * 상품명 · 거래처 · 세트 원가 · 개수 · 1개당 원가(자동) · 1개당 판매가 · 마진 · 마진율.
 * 칸을 고치고 나가면(엔터) 바로 저장돼요.
 */

type SortKey = "name" | "rate" | "missing";
type RowState = "saving" | "saved" | "error";

export default function CostsPage() {
  const toast = useToast();
  const refresh = useRefresh();
  const { data: products = [], isLoading } = useProducts();
  const { data: suppliers = [] } = useSuppliers();
  const [q, setQ] = useState("");
  const [sup, setSup] = useState("all");
  const [sort, setSort] = useState<SortKey>("name");
  const [showInactive, setShowInactive] = useState(false);
  const [state, setState] = useState<Record<string, RowState>>({});
  const [exporting, setExporting] = useState(false);

  const supName = useMemo(() => new Map(suppliers.map((s) => [s.id, s.name])), [suppliers]);
  /** 화면에 보일 1개당 원가 — 세트 원가가 있으면 세트 ÷ 개수 */
  const unitOf = (p: Product) => unitCostOf(p.pack_cost, p.pack_qty) ?? p.cost_price;

  const rows = useMemo(() => {
    const needle = searchText(q);
    const list = products.filter(
      (p) =>
        (showInactive || p.is_active) &&
        (sup === "all" || (sup === "none" ? !p.supplier_id : p.supplier_id === sup)) &&
        (!needle || searchText(p.name, p.barcode, supName.get(p.supplier_id ?? "") ?? "").includes(needle)),
    );
    const rate = (p: Product) => marginRateOf({ cost_price: unitCostOf(p.pack_cost, p.pack_qty) ?? p.cost_price, sale_price: p.sale_price });
    return [...list].sort((a, b) => {
      if (sort === "rate") return (rate(a) ?? 999) - (rate(b) ?? 999) || a.name.localeCompare(b.name, "ko");
      if (sort === "missing") {
        const miss = (p: Product) => (p.cost_price ? 0 : 1) + (p.sale_price ? 0 : 1);
        return miss(b) - miss(a) || a.name.localeCompare(b.name, "ko");
      }
      return a.name.localeCompare(b.name, "ko");
    });
  }, [products, q, sup, sort, showInactive, supName]);

  const summary = useMemo(() => {
    const rates = rows.map((p) => marginRateOf({ cost_price: unitOf(p), sale_price: p.sale_price })).filter((r): r is number => r !== null);
    return {
      count: rows.length,
      noCost: rows.filter((p) => !unitOf(p)).length,
      noSale: rows.filter((p) => !p.sale_price).length,
      avgRate: rates.length ? Math.round((rates.reduce((a, b) => a + b, 0) / rates.length) * 10) / 10 : null,
    };
  }, [rows]);

  async function save(p: Product, patch: Partial<ProductInput>) {
    const next: ProductInput = { ...toInput(p), ...patch };
    // 세트 원가가 있으면 1개당 원가를 다시 계산해서 같이 저장 (리포트·발주도 이 원가를 써요)
    const unit = unitCostOf(next.pack_cost, next.pack_qty);
    if (unit !== null) next.cost_price = unit;
    setState((s) => ({ ...s, [p.id]: "saving" }));
    try {
      await store().saveProduct(next, p.id);
      await refresh("products");
      setState((s) => ({ ...s, [p.id]: "saved" }));
    } catch (e) {
      setState((s) => ({ ...s, [p.id]: "error" }));
      toast(e instanceof Error ? e.message : "저장하지 못했어요", "sad");
    }
  }

  async function exportExcel() {
    setExporting(true);
    try {
      const blob = await exportCostSheet(
        rows.map((p) => ({
          name: p.name,
          supplier: supName.get(p.supplier_id ?? "") ?? "",
          packCost: p.pack_cost ?? null,
          packQty: p.pack_qty ?? null,
          unitCost: unitOf(p),
          salePrice: p.sale_price,
        })),
      );
      const day = new Date().toLocaleDateString("sv-SE", { timeZone: "Asia/Seoul" });
      download(blob, `포포하우스-원가표-${day}.xlsx`);
    } catch (e) {
      toast(e instanceof Error ? e.message : "엑셀을 만들지 못했어요", "sad");
    } finally {
      setExporting(false);
    }
  }

  if (isLoading) return <Loading />;

  return (
    <div>
      <PageHeader
        back
        title="원가표"
        sub="세트 원가 ÷ 개수 = 1개당 원가 · 마진까지 자동"
        right={
          <button type="button" className="btn-soft btn-sm" disabled={exporting || !rows.length} onClick={() => void exportExcel()}>
            <Download size={16} /> 엑셀
          </button>
        }
      />

      <div className="space-y-3">
        {/* 요약 */}
        <section className="card grid grid-cols-4 divide-x-2 divide-dashed divide-line p-3 text-center">
          <Stat label="상품" value={`${summary.count}개`} />
          <Stat label="평균 마진율" value={summary.avgRate === null ? "-" : `${summary.avgRate}%`} tone={rateTone(summary.avgRate)} />
          <Stat label="원가 빈 칸" value={`${summary.noCost}개`} tone={summary.noCost ? "text-butter-700" : undefined} />
          <Stat label="판매가 빈 칸" value={`${summary.noSale}개`} tone={summary.noSale ? "text-butter-700" : undefined} />
        </section>

        {/* 찾기 · 거래처 · 정렬 */}
        <section className="space-y-2">
          <div className="relative">
            <Search size={18} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-ink-faint" />
            <input className="input pl-10" type="search" placeholder="상품 이름, 바코드, 거래처로 찾기" value={q} onChange={(e) => setQ(e.target.value)} />
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <select className="input w-auto py-1.5 text-sm" value={sup} onChange={(e) => setSup(e.target.value)} aria-label="거래처">
              <option value="all">거래처 전체</option>
              <option value="none">거래처 없음</option>
              {suppliers.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
            {(
              [
                ["name", "이름순"],
                ["rate", "마진율 낮은 순"],
                ["missing", "빈 칸 먼저"],
              ] as [SortKey, string][]
            ).map(([k, t]) => (
              <button key={k} type="button" className="chip px-2.5 py-1 text-xs" data-on={sort === k} onClick={() => setSort(k)}>
                {t}
              </button>
            ))}
            <button type="button" className="chip px-2.5 py-1 text-xs" data-on={showInactive} onClick={() => setShowInactive((v) => !v)}>
              판매 중지도
            </button>
          </div>
        </section>

        {/* 표 */}
        <section className="card overflow-hidden p-0">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[760px] border-collapse text-sm">
              <thead>
                <tr className="bg-cream text-xs text-ink-soft">
                  <th className="sticky left-0 z-10 w-40 bg-cream px-3 py-2 text-left font-semibold">상품명</th>
                  <th className="px-2 py-2 text-left font-semibold">거래처</th>
                  <th className="px-2 py-2 text-right font-semibold">세트 원가</th>
                  <th className="px-2 py-2 text-right font-semibold">개수</th>
                  <th className="px-2 py-2 text-right font-semibold">1개당 원가</th>
                  <th className="px-2 py-2 text-right font-semibold">1개당 판매가</th>
                  <th className="px-2 py-2 text-right font-semibold">마진</th>
                  <th className="px-2 py-2 text-right font-semibold">마진율</th>
                  <th className="w-7" />
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {rows.map((p) => {
                  const hasPack = Boolean(p.pack_cost && p.pack_cost > 0);
                  const unit = unitOf(p);
                  const margin = marginOf({ cost_price: unit, sale_price: p.sale_price });
                  const rate = marginRateOf({ cost_price: unit, sale_price: p.sale_price });
                  const st = state[p.id];
                  return (
                    <tr key={p.id} className={p.is_active ? "" : "opacity-60"}>
                      <td className="sticky left-0 z-10 w-40 max-w-40 bg-white px-3 py-1.5">
                        <Link href={`/products/${p.id}`} className="line-clamp-2 font-semibold leading-tight">
                          {p.name}
                        </Link>
                      </td>
                      <td className="px-2 py-1.5">
                        <select
                          className="w-28 rounded-lg border border-line bg-white px-1.5 py-1.5 text-sm"
                          value={p.supplier_id ?? ""}
                          onChange={(e) => void save(p, { supplier_id: e.target.value || null })}
                          aria-label={`${p.name} 거래처`}
                        >
                          <option value="">—</option>
                          {suppliers.map((s) => (
                            <option key={s.id} value={s.id}>
                              {s.name}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td className="px-2 py-1.5">
                        <NumCell
                          label={`${p.name} 세트 원가`}
                          value={p.pack_cost ?? null}
                          placeholder="세트로 샀으면"
                          onCommit={(n) => void save(p, n ? { pack_cost: n, pack_qty: p.pack_qty ?? 1 } : { pack_cost: null, pack_qty: null })}
                        />
                      </td>
                      <td className="px-2 py-1.5">
                        <NumCell
                          label={`${p.name} 개수`}
                          value={p.pack_qty ?? (hasPack ? 1 : null)}
                          placeholder="1"
                          min={1}
                          max={100000}
                          width="w-16"
                          onCommit={(n) => void save(p, { pack_qty: n ?? 1 })}
                        />
                      </td>
                      <td className="px-2 py-1.5">
                        {hasPack ? (
                          <div className="w-24 rounded-lg bg-cream px-2 py-1.5 text-right tabular-nums" title="세트 원가 ÷ 개수 (자동)">
                            {num(unit)}
                            {!packMatches(p) && <span className="block text-[10px] text-butter-700">저장하면 맞춰요</span>}
                          </div>
                        ) : (
                          <NumCell label={`${p.name} 1개당 원가`} value={p.cost_price || null} onCommit={(n) => void save(p, { cost_price: n ?? 0 })} />
                        )}
                      </td>
                      <td className="px-2 py-1.5">
                        <NumCell label={`${p.name} 1개당 판매가`} value={p.sale_price || null} onCommit={(n) => void save(p, { sale_price: n ?? 0 })} />
                      </td>
                      <td className={`px-2 py-1.5 text-right tabular-nums ${margin !== null && margin < 0 ? "text-danger" : ""}`}>
                        {margin === null ? <span className="text-ink-faint">-</span> : won(margin)}
                      </td>
                      <td className={`px-2 py-1.5 text-right font-semibold tabular-nums ${rateTone(rate)}`}>{rate === null ? "-" : `${rate}%`}</td>
                      <td className="pr-2 text-center">
                        {st === "saving" ? (
                          <Loader2 size={14} className="animate-spin text-ink-faint" />
                        ) : st === "saved" ? (
                          <Check size={14} className="text-matcha-600" />
                        ) : st === "error" ? (
                          <CircleAlert size={14} className="text-danger" />
                        ) : null}
                      </td>
                    </tr>
                  );
                })}
                {!rows.length && (
                  <tr>
                    <td colSpan={9} className="py-8 text-center text-ink-soft">
                      찾는 상품이 없어요
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </section>

        <section className="space-y-1 px-1 text-xs leading-relaxed text-ink-soft">
          <p>· 세트로 샀으면 <b>세트 원가</b>와 <b>개수</b>만 넣어요 → 1개당 원가가 자동으로 나와요. 낱개로 샀으면 1개당 원가에 바로 넣어요.</p>
          <p>· 칸을 누르면 비워지고 지금 값이 회색으로 보여요. 새 숫자를 넣고 완료를 누르면 저장돼요. 지우려면 0.</p>
          <p>· 마진율이 30% 아래면 노랑, 손해면 빨강이에요. ‘엑셀’로 내려받으면 계산이 엑셀 수식으로 들어가요.</p>
          <p>
            · 판매가·원가를 바꾸면 <Link href="/excel" className="underline">엑셀 · 빅솔론 대량등록</Link>의 ‘바뀐 상품’에 올라가요. 빅솔론에 올려야 키오스크 가격도 바뀌어요.
          </p>
        </section>
      </div>
    </div>
  );
}

function Stat({ label, value, tone }: { label: string; value: string; tone?: string }) {
  return (
    <div className="px-1">
      <p className="text-[11px] text-ink-soft">{label}</p>
      <p className={`font-cute text-[17px] ${tone ?? ""}`}>{value}</p>
    </div>
  );
}

/**
 * 엑셀 칸처럼 — 누르면 칸이 비고 지금 값은 회색 글씨로 보여요. 새 숫자를 넣고 엔터(완료)나 다른 칸을 누르면 저장.
 * 아무것도 안 넣고 나가면 그대로, Esc는 취소, 0을 넣으면 지워요.
 * (누를 때 값을 그대로 두면 폰에서 숫자가 뒤에 붙어 2,000 → 20,005,000처럼 될 수 있어서 비워요)
 */
function NumCell({
  label,
  value,
  onCommit,
  placeholder = "",
  min = 0,
  max = 999_999_999,
  width = "w-24",
}: {
  label: string;
  value: number | null;
  onCommit: (n: number | null) => void;
  placeholder?: string;
  min?: number;
  max?: number;
  width?: string;
}) {
  const [text, setText] = useState<string | null>(null);
  const cancel = useRef(false);
  const editing = text !== null;
  return (
    <input
      aria-label={label}
      inputMode="numeric"
      enterKeyHint="done"
      placeholder={editing && value ? num(value) : placeholder}
      className={`${width} rounded-lg border border-line bg-white px-2 py-1.5 text-right text-sm tabular-nums placeholder:text-ink-faint focus:border-berry-400 focus:outline-none ${editing ? "" : "placeholder:text-[11px]"}`}
      value={editing ? (text ? num(Number(text)) : "") : value ? num(value) : ""}
      onFocus={() => {
        cancel.current = false;
        setText("");
      }}
      onChange={(e) => setText(e.target.value.replace(/[^\d]/g, "").slice(0, 10))}
      onBlur={() => {
        const t = text;
        setText(null);
        if (cancel.current || !t) return;
        const n = Math.min(max, Math.max(min, Number(t)));
        if (n !== (value ?? 0)) onCommit(n === 0 ? null : n);
      }}
      onKeyDown={(e) => {
        if (e.key === "Enter") e.currentTarget.blur();
        if (e.key === "Escape") {
          cancel.current = true;
          e.currentTarget.blur();
        }
      }}
    />
  );
}
