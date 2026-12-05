"use client";

import { Check, CircleAlert, Download, LayoutGrid, Loader2, Search, Table2, Wand2 } from "lucide-react";
import Link from "next/link";
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { toInput } from "@/components/ProductForm";
import { useToast } from "@/components/providers";
import { Loading, PageHeader } from "@/components/ui";
import { marginOf, marginRateOf, rateTone, unitCostOf } from "@/lib/costSheet";
import { download, exportCostSheet } from "@/lib/excel";
import { num, searchText, won } from "@/lib/format";
import { useProducts, useRefresh, useSuppliers } from "@/lib/queries";
import { store } from "@/lib/store";
import type { Product, ProductInput, Supplier } from "@/lib/types";

/**
 * 원가표 (2026-12-05) — 엑셀처럼 한 줄에 한 상품:
 * 상품명 · 거래처 · 세트 원가 · 개수 · 1개당 원가(자동) · 1개당 판매가 · 마진 · 마진율.
 * PC: 넓은 표, 엔터 = 아래 칸 / 폰: 상품마다 카드, ‘다음’ = 다음 칸.
 * 숫자를 치는 동안 1개당 원가·마진이 바로 바뀌고, 칸을 나가면 저장돼요.
 */

type SortKey = "name" | "rate" | "missing";
/** 보기: 자동 = 마우스 화면(PC)은 표, 손가락 화면(폰·태블릿)은 카드. 이 기기에 기억해요 */
type View = "auto" | "table" | "cards";
const VIEW_KEY = "popo.costsView";
type RowState = "saving" | "saved" | "error";
/** 고칠 수 있는 숫자 칸 */
type Col = "pack_cost" | "pack_qty" | "cost_price" | "sale_price";
/** 치는 중인 값 (아직 저장 전) — 바로 계산해서 보여 줘요 */
type Live = Partial<Record<Col, number | null>>;
/** 이 화면에서 고치는 것 */
type Patch = Partial<Pick<ProductInput, "supplier_id" | "pack_cost" | "pack_qty" | "cost_price" | "sale_price">>;

/** 치는 중인 값까지 넣어서 계산 */
function calc(p: Product, live: Live) {
  const packCost = live.pack_cost !== undefined ? live.pack_cost : (p.pack_cost ?? null);
  const packQty = live.pack_qty !== undefined ? live.pack_qty : (p.pack_qty ?? null);
  const fromPack = unitCostOf(packCost, packQty);
  const unit = fromPack ?? (live.cost_price !== undefined ? (live.cost_price ?? 0) : p.cost_price);
  const sale = live.sale_price !== undefined ? (live.sale_price ?? 0) : p.sale_price;
  return {
    hasPack: fromPack !== null,
    unit,
    sale,
    margin: marginOf({ cost_price: unit, sale_price: sale }),
    rate: marginRateOf({ cost_price: unit, sale_price: sale }),
  };
}

/** 칸에 보여 줄 저장된 값 */
const stored = (p: Product, col: Col): number | null =>
  col === "pack_qty" ? (p.pack_qty ?? (p.pack_cost ? 1 : null)) : col === "pack_cost" ? (p.pack_cost ?? null) : p[col] || null;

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
  const [view, setView] = useState<View>("auto");

  useEffect(() => {
    try {
      const v = localStorage.getItem(VIEW_KEY);
      // eslint-disable-next-line react-hooks/set-state-in-effect -- restore per-device preference after mount
      if (v === "table" || v === "cards") setView(v);
    } catch {
      /* ignore */
    }
  }, []);

  function pickView(v: View) {
    setView(v);
    try {
      if (v === "auto") localStorage.removeItem(VIEW_KEY);
      else localStorage.setItem(VIEW_KEY, v);
    } catch {
      /* ignore */
    }
  }

  const supName = useMemo(() => new Map(suppliers.map((s) => [s.id, s.name])), [suppliers]);

  const rows = useMemo(() => {
    const needle = searchText(q);
    const list = products.filter(
      (p) =>
        (showInactive || p.is_active) &&
        (sup === "all" || (sup === "none" ? !p.supplier_id : p.supplier_id === sup)) &&
        (!needle || searchText(p.name, p.barcode, supName.get(p.supplier_id ?? "") ?? "").includes(needle)),
    );
    return [...list].sort((a, b) => {
      if (sort === "rate") return (calc(a, {}).rate ?? 999) - (calc(b, {}).rate ?? 999) || a.name.localeCompare(b.name, "ko");
      if (sort === "missing") {
        const miss = (p: Product) => (calc(p, {}).unit ? 0 : 1) + (p.sale_price ? 0 : 1);
        return miss(b) - miss(a) || a.name.localeCompare(b.name, "ko");
      }
      return a.name.localeCompare(b.name, "ko");
    });
  }, [products, q, sup, sort, showInactive, supName]);

  const summary = useMemo(() => {
    const cs = rows.map((p) => calc(p, {}));
    const rates = cs.map((c) => c.rate).filter((r): r is number => r !== null);
    return {
      count: rows.length,
      noCost: cs.filter((c) => !c.unit).length,
      noSale: cs.filter((c) => !c.sale).length,
      avgRate: rates.length ? Math.round((rates.reduce((a, b) => a + b, 0) / rates.length) * 10) / 10 : null,
    };
  }, [rows]);

  // 같은 상품을 빨리 연달아 고쳐도(세트 원가 → ‘다음’ → 개수) 앞 저장을 덮지 않게:
  // 상품마다 저장을 한 줄로 세우고, 아직 목록에 안 들어온 고침은 모아서 같이 보내요. 화면엔 바로 보여 줘요.
  const pending = useRef(new Map<string, Patch>());
  const queue = useRef(new Map<string, Promise<void>>());
  const [optimistic, setOptimistic] = useState<Record<string, Patch>>({});

  function save(p: Product, patch: Patch) {
    const acc: Patch = { ...pending.current.get(p.id), ...patch };
    const next: ProductInput = { ...toInput(p), ...acc };
    if (next.pack_cost && !next.pack_qty) next.pack_qty = 1;
    // 세트 원가가 있으면 1개당 원가를 다시 계산해서 같이 저장 (리포트·발주도 이 원가를 써요)
    const unit = unitCostOf(next.pack_cost, next.pack_qty);
    if (unit !== null) next.cost_price = unit;
    const shown: Patch = { ...acc, pack_qty: next.pack_qty ?? null, cost_price: next.cost_price };
    pending.current.set(p.id, shown);
    setOptimistic((o) => ({ ...o, [p.id]: shown }));
    setState((s) => ({ ...s, [p.id]: "saving" }));

    const job: Promise<void> = (queue.current.get(p.id) ?? Promise.resolve()).then(async () => {
      let ok = true;
      try {
        await store().saveProduct(next, p.id);
        await refresh("products");
      } catch (e) {
        ok = false;
        toast(e instanceof Error ? e.message : "저장하지 못했어요", "sad");
      }
      if (queue.current.get(p.id) !== job) return; // 뒤에 저장이 또 있어요 (모은 고침을 같이 보내요)
      queue.current.delete(p.id);
      pending.current.delete(p.id);
      setOptimistic(({ [p.id]: _done, ...rest }) => rest);
      setState((s) => ({ ...s, [p.id]: ok ? "saved" : "error" }));
    });
    queue.current.set(p.id, job);
  }

  /** 칸 하나를 저장할 때 같이 바뀌어야 하는 것 (세트를 지우면 개수도) */
  function commit(p: Product, col: Col, n: number | null) {
    if (col === "pack_cost") save(p, n ? { pack_cost: n } : { pack_cost: null, pack_qty: null });
    else if (col === "pack_qty") save(p, { pack_qty: n ?? 1 });
    else save(p, { [col]: n ?? 0 });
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
          unitCost: calc(p, {}).unit,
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

  const rowProps = (p: Product, i: number): RowProps => {
    const view = optimistic[p.id] ? { ...p, ...optimistic[p.id] } : p;
    return { p: view, i, suppliers, state: state[p.id], onSupplier: (id) => save(view, { supplier_id: id }), onCommit: commit };
  };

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
        <section className="card grid grid-cols-4 divide-x-2 divide-dashed divide-line p-3 text-center md:p-4">
          <Stat label="상품" value={`${summary.count}개`} />
          <Stat label="평균 마진율" value={summary.avgRate === null ? "-" : `${summary.avgRate}%`} tone={rateTone(summary.avgRate)} />
          <Stat label="원가 빈 칸" value={`${summary.noCost}개`} tone={summary.noCost ? "text-butter-700" : undefined} />
          <Stat label="판매가 빈 칸" value={`${summary.noSale}개`} tone={summary.noSale ? "text-butter-700" : undefined} />
        </section>

        {/* 찾기 · 거래처 · 정렬 */}
        <section className="space-y-2 md:flex md:items-center md:gap-2 md:space-y-0">
          <div className="relative md:w-80">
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
          {/* 보기 고르기 — 폰은 늘 카드라 태블릿·PC에서만 */}
          <div className="hidden items-center gap-1.5 md:ml-auto md:flex" role="group" aria-label="보기">
            {(
              [
                ["auto", "자동", Wand2, "PC는 표, 폰·태블릿은 카드"],
                ["table", "표", Table2, "늘 표로"],
                ["cards", "카드", LayoutGrid, "늘 카드로"],
              ] as const
            ).map(([k, t, Icon, tip]) => (
              <button key={k} type="button" title={tip} className="chip px-2.5 py-1 text-xs" data-on={view === k} onClick={() => pickView(k)}>
                <Icon size={14} /> {t}
              </button>
            ))}
          </div>
        </section>

        {/* PC: 표 (엔터 = 아래 칸) — ‘자동’이면 마우스 화면에서. 창 폭이 좁아도(윈도우 배율 125·150%) 표로 보여요 */}
        <section className={`card p-0 ${view === "cards" ? "hidden" : view === "table" ? "hidden md:block" : "hidden md:pointer-fine:block"}`}>
          <table className="w-full border-collapse text-sm">
            <thead>
              <tr className="text-xs text-ink-soft">
                {["상품명", "거래처", "세트 원가", "개수", "1개당 원가", "1개당 판매가", "마진", "마진율", ""].map((h, i) => (
                  <th
                    key={i}
                    className={`sticky top-[4.5rem] z-10 border-b-2 border-line bg-cream px-1.5 py-2 font-semibold first:rounded-tl-3xl first:pl-4 last:rounded-tr-3xl xl:px-2 ${i >= 2 && i <= 7 ? "text-right" : "text-left"}`}
                  >
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {rows.map((p, i) => (
                <DeskRow key={p.id} {...rowProps(p, i)} />
              ))}
            </tbody>
          </table>
          {!rows.length && <p className="py-8 text-center text-ink-soft">찾는 상품이 없어요</p>}
        </section>

        {/* 폰·태블릿: 상품마다 카드 (‘다음’ = 다음 칸) — 넓으면 두세 줄 */}
        <div className={view === "cards" ? "" : view === "table" ? "md:hidden" : "md:pointer-fine:hidden"}>
          <section className="space-y-2 md:grid md:grid-cols-2 md:gap-2 md:space-y-0 xl:grid-cols-3">
            {rows.map((p, i) => (
              <MobileCard key={p.id} {...rowProps(p, i)} />
            ))}
            {!rows.length && <p className="card py-8 text-center text-ink-soft md:col-span-full">찾는 상품이 없어요</p>}
          </section>
        </div>

        <section className="space-y-1 px-1 text-xs leading-relaxed text-ink-soft">
          <p>· 세트로 샀으면 <b>세트 원가</b>와 <b>개수</b>만 넣어요 → 치는 동안 1개당 원가·마진이 바로 계산돼요. 낱개로 샀으면 1개당 원가에 바로 넣어요.</p>
          <p>· 칸을 누르면 비워지고 지금 값이 회색으로 보여요. 새 숫자를 넣고 엔터(폰은 ‘다음’)를 누르면 저장하고 다음 칸으로 가요. 지우려면 0.</p>
          <p>· 마진율이 30% 아래면 노랑, 손해면 빨강이에요. ‘엑셀’로 내려받으면 계산이 엑셀 수식으로 들어가요.</p>
          <p>
            · 판매가·원가를 바꾸면 <Link href="/excel" className="underline">엑셀 · 빅솔론 대량등록</Link>의 ‘바뀐 상품’에 올라가요. 빅솔론에 올려야 키오스크 가격도 바뀌어요.
          </p>
        </section>
      </div>
    </div>
  );
}

interface RowProps {
  p: Product;
  i: number;
  suppliers: Supplier[];
  state?: RowState;
  onSupplier: (id: string | null) => void;
  onCommit: (p: Product, col: Col, n: number | null) => void;
}

/** 치는 중인 값 — 칸마다 따로 (나가면 지워요) */
function useLive() {
  const [live, setLive] = useState<Live>({});
  const set = (col: Col) => (n: number | null | undefined) =>
    setLive((l) => {
      const next = { ...l };
      if (n === undefined) delete next[col];
      else next[col] = n;
      return next;
    });
  return { live, set };
}

function StateIcon({ state }: { state?: RowState }) {
  if (state === "saving") return <Loader2 size={14} className="animate-spin text-ink-faint" />;
  if (state === "saved") return <Check size={14} className="text-matcha-600" />;
  if (state === "error") return <CircleAlert size={14} className="text-danger" />;
  return null;
}

function SupplierSelect({ p, suppliers, onChange, className }: { p: Product; suppliers: Supplier[]; onChange: (id: string | null) => void; className: string }) {
  return (
    <select className={className} value={p.supplier_id ?? ""} onChange={(e) => onChange(e.target.value || null)} aria-label={`${p.name} 거래처`}>
      <option value="">거래처 —</option>
      {suppliers.map((s) => (
        <option key={s.id} value={s.id}>
          {s.name}
        </option>
      ))}
    </select>
  );
}

/** 표 칸 — 좁은 PC 창(1280 미만)에선 조금 촘촘히 */
const TD = "px-1.5 py-1.5 text-right xl:px-2";

/** PC 표 한 줄 */
function DeskRow({ p, i, suppliers, state, onSupplier, onCommit }: RowProps) {
  const { live, set } = useLive();
  const c = calc(p, live);
  const cell = (col: Col, extra: Partial<NumCellProps> = {}) => (
    <NumCell
      grid="desk"
      row={i}
      col={col}
      label={`${p.name} ${LABEL[col]}`}
      value={stored(p, col)}
      onLive={set(col)}
      onCommit={(n) => onCommit(p, col, n)}
      width="w-20 xl:w-24"
      {...extra}
    />
  );
  return (
    <tr className={p.is_active ? "" : "opacity-60"}>
      <td className="max-w-56 py-1.5 pl-4 pr-1.5 xl:pr-2">
        <Link href={`/products/${p.id}`} className="line-clamp-2 font-semibold leading-tight hover:underline">
          {p.name}
        </Link>
      </td>
      <td className="px-1.5 py-1.5 xl:px-2">
        <SupplierSelect p={p} suppliers={suppliers} onChange={onSupplier} className="w-28 rounded-lg border border-line bg-white px-1.5 py-1.5 text-sm lg:w-36 xl:w-44" />
      </td>
      <td className={TD}>{cell("pack_cost", { placeholder: "세트일 때" })}</td>
      <td className={TD}>{cell("pack_qty", { placeholder: "1", min: 1, max: 100000, width: "w-14 xl:w-16" })}</td>
      <td className={TD}>
        {c.hasPack ? (
          <span className="inline-block w-20 rounded-lg bg-cream px-2 py-1.5 text-right tabular-nums xl:w-24" title="세트 원가 ÷ 개수 (자동)">
            {num(c.unit)}
          </span>
        ) : (
          cell("cost_price")
        )}
      </td>
      <td className={TD}>{cell("sale_price")}</td>
      <td className={`${TD} whitespace-nowrap tabular-nums ${c.margin !== null && c.margin < 0 ? "text-danger" : ""}`}>
        {c.margin === null ? <span className="text-ink-faint">-</span> : won(c.margin)}
      </td>
      <td className={`${TD} font-semibold tabular-nums ${rateTone(c.rate)}`}>{c.rate === null ? "-" : `${c.rate}%`}</td>
      <td className="w-7 pr-3 text-center">
        <StateIcon state={state} />
      </td>
    </tr>
  );
}

/** 폰 카드 하나 */
function MobileCard({ p, i, suppliers, state, onSupplier, onCommit }: RowProps) {
  const { live, set } = useLive();
  const c = calc(p, live);
  const field = (col: Col, label: string, extra: Partial<NumCellProps> = {}) => (
    <label className="block min-w-0">
      <span className="mb-0.5 block text-[11px] text-ink-soft">{label}</span>
      <NumCell
        grid="mobile"
        row={i}
        col={col}
        label={`${p.name} ${LABEL[col]}`}
        value={stored(p, col)}
        onLive={set(col)}
        onCommit={(n) => onCommit(p, col, n)}
        width="w-full"
        {...extra}
      />
    </label>
  );
  return (
    <div className={`card space-y-2.5 p-3 ${p.is_active ? "" : "opacity-60"}`}>
      <div className="flex items-start gap-2">
        <Link href={`/products/${p.id}`} className="line-clamp-2 min-w-0 flex-1 font-semibold leading-tight">
          {p.name}
        </Link>
        <StateIcon state={state} />
        <span className={`shrink-0 rounded-full bg-cream px-2 py-0.5 text-xs font-semibold tabular-nums ${rateTone(c.rate)}`}>
          {c.rate === null ? "마진 -" : `${c.rate}%`}
        </span>
      </div>
      <SupplierSelect p={p} suppliers={suppliers} onChange={onSupplier} className="w-full rounded-xl border border-line bg-white px-2 py-2 text-sm" />
      <div className="grid grid-cols-[1fr_4.5rem_1fr] items-end gap-2">
        {field("pack_cost", "세트 원가", { placeholder: "세트로 샀으면" })}
        {field("pack_qty", "개수", { placeholder: "1", min: 1, max: 100000 })}
        {c.hasPack ? (
          <div className="min-w-0">
            <span className="mb-0.5 block text-[11px] text-ink-soft">1개당 원가 (자동)</span>
            <span className="block rounded-lg bg-cream px-2 py-1.5 text-right text-sm font-semibold tabular-nums">{num(c.unit)}</span>
          </div>
        ) : (
          field("cost_price", "1개당 원가")
        )}
      </div>
      <div className="grid grid-cols-2 items-end gap-2">
        {field("sale_price", "1개당 판매가")}
        <div className="text-right">
          <span className="mb-0.5 block text-[11px] text-ink-soft">마진 (1개)</span>
          <span className={`block py-1.5 text-sm font-semibold tabular-nums ${c.margin !== null && c.margin < 0 ? "text-danger" : ""}`}>
            {c.margin === null ? "-" : won(c.margin)}
          </span>
        </div>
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

const LABEL: Record<Col, string> = { pack_cost: "세트 원가", pack_qty: "개수", cost_price: "1개당 원가", sale_price: "1개당 판매가" };

/** 엔터: PC는 아래 줄 같은 칸(Shift+엔터는 위), 폰은 다음 칸. 갈 칸이 없으면 저장만 */
function moveFocus(e: KeyboardEvent<HTMLInputElement>, grid: "desk" | "mobile", row: number, col: Col, back: boolean) {
  const all = [...document.querySelectorAll<HTMLInputElement>(`input[data-grid="${grid}"]`)];
  let target: HTMLInputElement | undefined;
  if (grid === "desk") {
    const sameCol = all.filter((el) => el.dataset.col === col);
    target = back ? sameCol.filter((el) => Number(el.dataset.row) < row).pop() : sameCol.find((el) => Number(el.dataset.row) > row);
  } else {
    const idx = all.indexOf(e.currentTarget);
    target = all[back ? idx - 1 : idx + 1];
  }
  if (target) target.focus();
  else e.currentTarget.blur();
}

interface NumCellProps {
  grid: "desk" | "mobile";
  row: number;
  col: Col;
  label: string;
  value: number | null;
  onCommit: (n: number | null) => void;
  /** 치는 동안 값 (undefined = 치는 중 아님) — 바로 계산용 */
  onLive?: (n: number | null | undefined) => void;
  placeholder?: string;
  min?: number;
  max?: number;
  width?: string;
}

/**
 * 엑셀 칸처럼 — 누르면 칸이 비고 지금 값은 회색 글씨로 보여요. 새 숫자를 넣고 엔터(폰은 ‘다음’)나 다른 칸을 누르면 저장.
 * 아무것도 안 넣고 나가면 그대로, Esc는 취소, 0을 넣으면 지워요.
 * (누를 때 값을 그대로 두면 폰에서 숫자가 뒤에 붙어 2,000 → 20,005,000처럼 될 수 있어서 비워요)
 */
function NumCell({ grid, row, col, label, value, onCommit, onLive, placeholder = "", min = 0, max = 999_999_999, width = "w-24" }: NumCellProps) {
  const [text, setText] = useState<string | null>(null);
  const cancel = useRef(false);
  const editing = text !== null;
  return (
    <input
      aria-label={label}
      data-grid={grid}
      data-row={row}
      data-col={col}
      inputMode="numeric"
      enterKeyHint={grid === "mobile" ? "next" : "done"}
      placeholder={editing && value ? num(value) : placeholder}
      className={`${width} rounded-lg border border-line bg-white px-2 py-1.5 text-right text-sm tabular-nums placeholder:text-ink-faint focus:border-berry-400 focus:outline-none focus:ring-2 focus:ring-berry-100 ${editing ? "" : "placeholder:text-[11px]"}`}
      value={editing ? (text ? num(Number(text)) : "") : value ? num(value) : ""}
      onFocus={() => {
        cancel.current = false;
        setText("");
      }}
      onChange={(e) => {
        const t = e.target.value.replace(/[^\d]/g, "").slice(0, 10);
        setText(t);
        // 치는 동안 바로 계산 (아직 저장 전)
        onLive?.(t ? Math.min(max, Math.max(min, Number(t))) : undefined);
      }}
      onBlur={() => {
        const t = text;
        setText(null);
        onLive?.(undefined);
        if (cancel.current || !t) return;
        const n = Math.min(max, Math.max(min, Number(t)));
        if (n !== (value ?? 0)) onCommit(n === 0 ? null : n);
      }}
      onKeyDown={(e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          moveFocus(e, grid, row, col, e.shiftKey);
        }
        if (e.key === "Escape") {
          cancel.current = true;
          e.currentTarget.blur();
        }
      }}
    />
  );
}
