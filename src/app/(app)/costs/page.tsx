"use client";

import { Check, CircleAlert, Download, History, LayoutGrid, Loader2, Plus, Search, Table2, Wand2 } from "lucide-react";
import Link from "next/link";
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { emptyProduct, toInput } from "@/components/ProductForm";
import { useToast } from "@/components/providers";
import { SupplierSheet } from "@/components/SupplierSheet";
import { Loading, PageHeader, Sheet } from "@/components/ui";
import { productHref } from "@/lib/links";
import { marginOf, marginRateOf, rateTone, unitCostOf } from "@/lib/costSheet";
import { download, exportCostSheet } from "@/lib/excel";
import { num, searchText, shortDate, won } from "@/lib/format";
import { j } from "@/lib/josa";
import { useCategories, usePriceLogs, useProducts, useRefresh, useSuppliers } from "@/lib/queries";
import { store } from "@/lib/store";
import { KIND_LABEL, KIND_ORDER } from "@/lib/supplierKind";
import type { PriceInput, PriceLog, Product, ProductInput, Supplier, SupplierKind } from "@/lib/types";

/**
 * 원가표 (2026-12-05) — 엑셀처럼 한 줄에 한 상품:
 * 상품명 · 구매처 · 세트 원가 · 개수 · 1개당 원가(자동) · 1개당 판매가 · 마진 · 마진율.
 * PC: 넓은 표, 엔터 = 아래 칸 / 폰: 상품마다 카드, ‘다음’ = 다음 칸.
 * 숫자를 치는 동안 1개당 원가·마진이 바로 바뀌고, 칸을 나가면 저장돼요.
 * 분류별로 묶어 보고, 구매처는 구분(온라인·네이버밴드·남도마켓·오프라인·기타)으로 거르고,
 * 원가가 바뀌면 가격 기록(price_logs)에 쌓여 ‘전보다 ▲300’처럼 보여요. 여기서 바로 상품 추가도 돼요.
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
/** 구매처 고르기 칸: 구분마다 묶음 */
type SupplierGroup = { kind: SupplierKind; list: Supplier[] };

/** 원가를 바꾸고 이만큼 가만히 있으면 가격 기록에 한 줄 (세트 원가 → 개수처럼 이어서 고칠 때 중간값이 안 남게) */
const PRICE_LOG_DELAY = 2500;
const NEW_SUPPLIER = "__new";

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

const avgRate = (list: Product[]) => {
  const rates = list.map((p) => calc(p, {}).rate).filter((r): r is number => r !== null);
  return rates.length ? Math.round((rates.reduce((a, b) => a + b, 0) / rates.length) * 10) / 10 : null;
};

/** 전에 산 값과 비교 — 지금 1개당 원가와 다른 가장 최근 기록. 기록은 있는데 다 같으면 diff 0 */
type Trend = { diff: number; prev?: PriceLog } | null;
function trendOf(unit: number, logs: PriceLog[] | undefined): Trend {
  if (!logs?.length) return null;
  const prev = unit ? logs.find((l) => l.price !== unit) : undefined;
  return prev ? { diff: unit - prev.price, prev } : { diff: 0 };
}

const setMemo = (pack: number | null | undefined, qty: number | null | undefined) => (pack ? `세트 ${num(pack)}원 ÷ ${qty || 1}개` : null);

export default function CostsPage() {
  const toast = useToast();
  const refresh = useRefresh();
  const { data: products = [], isLoading } = useProducts();
  const { data: suppliers = [] } = useSuppliers();
  const { data: logs = [] } = usePriceLogs({}, 1000);
  const categories = useCategories();
  const [q, setQ] = useState("");
  const [cat, setCat] = useState("all");
  const [sup, setSup] = useState("all");
  const [sort, setSort] = useState<SortKey>("name");
  const [grouped, setGrouped] = useState(true);
  const [showInactive, setShowInactive] = useState(false);
  const [state, setState] = useState<Record<string, RowState>>({});
  const [exporting, setExporting] = useState(false);
  const [view, setView] = useState<View>("auto");
  const [adding, setAdding] = useState(false);
  const [history, setHistory] = useState<Product | null>(null);
  /** ‘새 구매처 만들기’ — 만든 뒤 할 일 */
  const [askSupplier, setAskSupplier] = useState<{ done: (s: Supplier) => void } | null>(null);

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

  const supById = useMemo(() => new Map(suppliers.map((s) => [s.id, s])), [suppliers]);
  const supplierGroups = useMemo<SupplierGroup[]>(
    () =>
      ([...KIND_ORDER, "wholesale"] as SupplierKind[])
        .map((kind) => ({ kind, list: suppliers.filter((s) => s.kind === kind).sort((a, b) => a.name.localeCompare(b.name, "ko")) }))
        .filter((g) => g.list.length),
    [suppliers],
  );
  const logsBy = useMemo(() => {
    const m = new Map<string, PriceLog[]>();
    for (const l of logs) m.set(l.product_id, [...(m.get(l.product_id) ?? []), l]);
    return m;
  }, [logs]);

  const rows = useMemo(() => {
    const needle = searchText(q);
    const supOk = (p: Product) =>
      sup === "all" ||
      (sup === "none" ? !p.supplier_id : sup.startsWith("kind:") ? supById.get(p.supplier_id ?? "")?.kind === sup.slice(5) : p.supplier_id === sup);
    const list = products.filter(
      (p) =>
        (showInactive || p.is_active) &&
        (cat === "all" || p.category === cat) &&
        supOk(p) &&
        (!needle || searchText(p.name, p.barcode, p.category, supById.get(p.supplier_id ?? "")?.name ?? "").includes(needle)),
    );
    return [...list].sort((a, b) => {
      if (sort === "rate") return (calc(a, {}).rate ?? 999) - (calc(b, {}).rate ?? 999) || a.name.localeCompare(b.name, "ko");
      if (sort === "missing") {
        const miss = (p: Product) => (calc(p, {}).unit ? 0 : 1) + (p.sale_price ? 0 : 1);
        return miss(b) - miss(a) || a.name.localeCompare(b.name, "ko");
      }
      return a.name.localeCompare(b.name, "ko");
    });
  }, [products, q, cat, sup, sort, showInactive, supById]);

  /** 분류별로 묶기 (‘기타’는 맨 뒤). 안 묶으면 한 묶음. i = 화면 순서 (엔터로 아래 칸 갈 때 써요) */
  const groups = useMemo(() => {
    const keyed = grouped
      ? [...new Set(rows.map((p) => p.category || "기타"))]
          .sort((a, b) => (a === "기타" ? 1 : b === "기타" ? -1 : a.localeCompare(b, "ko")))
          .map((name) => ({ name, list: rows.filter((p) => (p.category || "기타") === name) }))
      : [{ name: "", list: rows }];
    let i = 0;
    return keyed.map((g) => ({ ...g, avg: avgRate(g.list), items: g.list.map((p) => ({ p, i: i++ })) }));
  }, [rows, grouped]);

  const summary = useMemo(() => {
    const cs = rows.map((p) => calc(p, {}));
    return {
      count: rows.length,
      noCost: cs.filter((c) => !c.unit).length,
      noSale: cs.filter((c) => !c.sale).length,
      avgRate: avgRate(rows),
    };
  }, [rows]);

  // ── 가격 기록: 원가를 바꾸고 잠깐 그대로면 한 줄 (같은 값이면 안 적어요). 화면을 떠나면 바로 적어요 ──
  const priceTimers = useRef(new Map<string, { timer: ReturnType<typeof setTimeout>; input: PriceInput }>());
  /** 고치기 시작하기 전 구매처·원가 — 기록이 하나도 없던 상품이면 이 값도 ‘바꾸기 전 원가’로 남겨서 바로 ▲▼가 보이게 */
  const priceBefore = useRef(new Map<string, { supplier_id: string | null; cost: number }>());
  const logsRef = useRef(logsBy);
  useEffect(() => {
    logsRef.current = logsBy;
  }, [logsBy]);
  const sameAsLast = (input: PriceInput) => logsRef.current.get(input.product_id)?.find((l) => l.supplier_id === input.supplier_id)?.price === input.price;

  async function writePriceLog(input: PriceInput) {
    const before = priceBefore.current.get(input.product_id);
    priceBefore.current.delete(input.product_id);
    if (sameAsLast(input)) return;
    const first = !logsRef.current.get(input.product_id)?.length;
    if (first && before && before.cost > 0 && before.supplier_id === input.supplier_id && before.cost !== input.price) {
      await store().recordPrice({ product_id: input.product_id, supplier_id: input.supplier_id, price: before.cost, memo: "바꾸기 전 원가" });
    }
    await store().recordPrice(input);
  }

  useEffect(() => {
    const timers = priceTimers.current;
    return () => {
      for (const { timer, input } of timers.values()) {
        clearTimeout(timer);
        void writePriceLog(input).catch(() => {});
      }
      timers.clear();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 화면을 떠날 때 한 번만 (refs만 읽어요)
  }, []);

  function schedulePriceLog(input: PriceInput) {
    const timers = priceTimers.current;
    const old = timers.get(input.product_id);
    if (old) clearTimeout(old.timer);
    const timer = setTimeout(() => {
      timers.delete(input.product_id);
      writePriceLog(input)
        .then(() => refresh("sources"))
        .catch((e) => toast(e instanceof Error ? `가격 기록을 못 남겼어요: ${e.message}` : "가격 기록을 못 남겼어요", "sad"));
    }, PRICE_LOG_DELAY);
    timers.set(input.product_id, { timer, input });
  }

  // 같은 상품을 빨리 연달아 고쳐도(세트 원가 → ‘다음’ → 개수) 앞 저장을 덮지 않게:
  // 상품마다 저장을 한 줄로 세우고, 아직 목록에 안 들어온 고침은 모아서 같이 보내요. 화면엔 바로 보여 줘요.
  const pending = useRef(new Map<string, Patch>());
  const queue = useRef(new Map<string, Promise<void>>());
  const priceTouched = useRef(new Set<string>());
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
    if (["pack_cost", "pack_qty", "cost_price", "supplier_id"].some((k) => k in patch)) {
      if (!priceBefore.current.has(p.id)) priceBefore.current.set(p.id, { supplier_id: p.supplier_id, cost: p.cost_price });
      priceTouched.current.add(p.id);
    }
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
      const touched = priceTouched.current.delete(p.id);
      if (ok && touched && next.supplier_id && next.cost_price > 0) {
        schedulePriceLog({ product_id: p.id, supplier_id: next.supplier_id, price: next.cost_price, memo: setMemo(next.pack_cost, next.pack_qty) });
      } else if (!priceTimers.current.has(p.id)) priceBefore.current.delete(p.id);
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
        groups.flatMap((g) =>
          g.items.map(({ p }) => {
            const s = supById.get(p.supplier_id ?? "");
            return {
              name: p.name,
              category: p.category,
              supplier: s?.name ?? "",
              kind: s ? KIND_LABEL[s.kind] : "",
              packCost: p.pack_cost ?? null,
              packQty: p.pack_qty ?? null,
              unitCost: calc(p, {}).unit,
              salePrice: p.sale_price,
            };
          }),
        ),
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
    const s = supById.get(view.supplier_id ?? "");
    return {
      p: view,
      i,
      groups: supplierGroups,
      state: state[p.id],
      sub: [grouped ? null : view.category, s ? KIND_LABEL[s.kind] : null].filter(Boolean).join(" · "),
      logs: logsBy.get(p.id),
      onSupplier: (id) => save(view, { supplier_id: id }),
      onNewSupplier: () => setAskSupplier({ done: (s) => save(view, { supplier_id: s.id }) }),
      onHistory: () => setHistory(view),
      onCommit: commit,
    };
  };
  const tableCls = view === "cards" ? "hidden" : view === "table" ? "hidden md:block" : "hidden md:pointer-fine:block";
  const cardsCls = view === "cards" ? "" : view === "table" ? "md:hidden" : "md:pointer-fine:hidden";
  const groupTitle = (g: { name: string; list: Product[]; avg: number | null }) => (
    <>
      {g.name} <span className="font-normal text-ink-soft">· {g.list.length}개{g.avg !== null && ` · 평균 마진율 ${g.avg}%`}</span>
    </>
  );

  return (
    <div>
      <PageHeader
        back
        title="원가표"
        sub="세트 원가 ÷ 개수 = 1개당 원가 · 마진까지 자동"
        right={
          <div className="flex gap-1.5">
            <button type="button" className="btn-primary btn-sm" onClick={() => setAdding(true)}>
              <Plus size={16} /> <span className="hidden sm:inline">상품</span> 추가
            </button>
            <button type="button" className="btn-soft btn-sm" disabled={exporting || !rows.length} onClick={() => void exportExcel()} aria-label="엑셀 내려받기">
              <Download size={16} /> <span className="hidden sm:inline">엑셀</span>
            </button>
          </div>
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

        {/* 찾기 · 분류 · 구매처 · 정렬 */}
        <section className="space-y-2">
          <div className="grid grid-cols-2 gap-2 md:flex md:items-center">
            <div className="relative col-span-2 md:w-72">
              <Search size={18} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-ink-faint" />
              <input className="input pl-10" type="search" placeholder="상품 이름, 바코드, 구매처로 찾기" value={q} onChange={(e) => setQ(e.target.value)} />
            </div>
            <select className="input min-w-0 py-1.5 text-sm md:w-44" value={cat} onChange={(e) => setCat(e.target.value)} aria-label="분류">
              <option value="all">분류 전체</option>
              {categories.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
            <select className="input min-w-0 py-1.5 text-sm md:w-48" value={sup} onChange={(e) => setSup(e.target.value)} aria-label="구매처">
              <option value="all">구매처 전체</option>
              <option value="none">구매처 없음</option>
              {supplierGroups.map((g) => (
                <optgroup key={g.kind} label={KIND_LABEL[g.kind]}>
                  <option value={`kind:${g.kind}`}>{KIND_LABEL[g.kind]} 전체</option>
                  {g.list.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </optgroup>
              ))}
            </select>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <button type="button" className="chip px-2.5 py-1 text-xs" data-on={grouped} onClick={() => setGrouped((v) => !v)}>
              분류별로 묶기
            </button>
            <span className="mx-0.5 h-4 w-px bg-line" />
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
          </div>
        </section>

        {/* PC: 표 (엔터 = 아래 칸) — ‘자동’이면 마우스 화면에서. 창 폭이 좁아도(윈도우 배율 125·150%) 표로 보여요 */}
        <section className={`card p-0 ${tableCls}`}>
          <table className="w-full border-collapse text-sm">
            <thead>
              <tr className="text-xs text-ink-soft">
                {["상품명", "구매처", "세트 원가", "개수", "1개당 원가", "1개당 판매가", "마진", "마진율", ""].map((h, i) => (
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
              {groups.map((g) => [
                grouped && (
                  <tr key={`g-${g.name}`} className="bg-cream/60">
                    <td colSpan={9} className="px-4 py-1.5 text-xs font-semibold">
                      {groupTitle(g)}
                    </td>
                  </tr>
                ),
                ...g.items.map(({ p, i }) => <DeskRow key={p.id} {...rowProps(p, i)} />),
              ])}
            </tbody>
          </table>
          {!rows.length && <p className="py-8 text-center text-ink-soft">찾는 상품이 없어요</p>}
        </section>

        {/* 폰·태블릿: 상품마다 카드 (‘다음’ = 다음 칸) — 넓으면 두세 줄 */}
        <div className={`space-y-3 ${cardsCls}`}>
          {groups.map((g) => (
            <section key={`c-${g.name}`} className="space-y-2">
              {grouped && <h3 className="px-1 pt-1 text-sm font-semibold">{groupTitle(g)}</h3>}
              <div className="space-y-2 md:grid md:grid-cols-2 md:gap-2 md:space-y-0 xl:grid-cols-3">
                {g.items.map(({ p, i }) => (
                  <MobileCard key={p.id} {...rowProps(p, i)} />
                ))}
              </div>
            </section>
          ))}
          {!rows.length && <p className="card py-8 text-center text-ink-soft">찾는 상품이 없어요</p>}
        </div>

        <section className="space-y-1 px-1 text-xs leading-relaxed text-ink-soft">
          <p>· 세트로 샀으면 <b>세트 원가</b>와 <b>개수</b>만 넣어요 → 치는 동안 1개당 원가·마진이 바로 계산돼요. 낱개로 샀으면 1개당 원가에 바로 넣어요.</p>
          <p>· 칸을 누르면 비워지고 지금 값이 회색으로 보여요. 새 숫자를 넣고 엔터(폰은 ‘다음’)를 누르면 저장하고 다음 칸으로 가요. 지우려면 0.</p>
          <p>
            · <b>살 때마다 값이 다르면</b> 새로 산 값으로 바꿔 넣기만 하면 돼요. 마진은 최근 값으로 계산하고, 예전 값은 구매처가 있으면 <b>가격 기록</b>에
            날짜와 함께 남아요(1개당 원가 밑 ▲▼ 표시를 누르면 보여요).
          </p>
          <p>· 마진율이 30% 아래면 노랑, 손해면 빨강이에요. ‘엑셀’로 내려받으면 계산이 엑셀 수식으로 들어가요.</p>
          <p>
            · 판매가·원가를 바꾸거나 여기서 상품을 추가하면 ‘반영 필요’로 남아요. <Link href="/excel" className="underline">엑셀 · 빅솔론</Link>의 ‘빅솔론에 바로
            올리기’로 한꺼번에 올리면 키오스크에도 바뀌어요.
          </p>
        </section>
      </div>

      <AddProductSheet
        open={adding}
        onClose={() => setAdding(false)}
        categories={categories}
        defaultCategory={cat === "all" ? "" : cat}
        supplierGroups={supplierGroups}
        products={products}
        onAskSupplier={(done) => setAskSupplier({ done })}
      />
      <SupplierSheet open={!!askSupplier} onClose={() => setAskSupplier(null)} onSaved={(s) => askSupplier?.done(s)} />
      <Sheet open={!!history} onClose={() => setHistory(null)} title="가격 기록">
        {history && <PriceHistory product={history} logs={logsBy.get(history.id) ?? []} supById={supById} />}
      </Sheet>
    </div>
  );
}

interface RowProps {
  p: Product;
  i: number;
  groups: SupplierGroup[];
  state?: RowState;
  /** 이름 밑 작은 글씨 (분류 · 구매처 구분) */
  sub: string;
  logs?: PriceLog[];
  onSupplier: (id: string | null) => void;
  onNewSupplier: () => void;
  onHistory: () => void;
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

function SupplierSelect({
  value,
  label,
  groups,
  onChange,
  onNew,
  className,
}: {
  value: string | null;
  label: string;
  groups: SupplierGroup[];
  onChange: (id: string | null) => void;
  onNew: () => void;
  className: string;
}) {
  return (
    <select
      className={className}
      value={value ?? ""}
      onChange={(e) => (e.target.value === NEW_SUPPLIER ? onNew() : onChange(e.target.value || null))}
      aria-label={label}
    >
      <option value="">구매처 —</option>
      {groups.map((g) => (
        <optgroup key={g.kind} label={KIND_LABEL[g.kind]}>
          {g.list.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </optgroup>
      ))}
      <option value={NEW_SUPPLIER}>＋ 새 구매처 만들기</option>
    </select>
  );
}

/** 1개당 원가 밑: 전에 산 값보다 ▲올랐는지 ▼내렸는지 — 누르면 가격 기록 */
function PriceTrend({ trend, onOpen }: { trend: Trend; onOpen: () => void }) {
  if (!trend) return null;
  if (!trend.diff || !trend.prev)
    return (
      <button type="button" onClick={onOpen} className="mt-0.5 inline-flex items-center gap-0.5 text-[10px] leading-none text-ink-faint hover:underline">
        <History size={10} /> 기록
      </button>
    );
  const up = trend.diff > 0;
  return (
    <button
      type="button"
      onClick={onOpen}
      title={`전에 ${won(trend.prev.price)} (${shortDate(trend.prev.noted_at)}) — 눌러서 가격 기록 보기`}
      className={`mt-0.5 whitespace-nowrap text-[10px] font-semibold leading-none hover:underline ${up ? "text-danger" : "text-matcha-600"}`}
    >
      {up ? "▲" : "▼"}
      {num(Math.abs(trend.diff))} <span className="font-normal text-ink-faint">전 {num(trend.prev.price)}</span>
    </button>
  );
}

/** 표 칸 — 좁은 PC 창(1280 미만)에선 조금 촘촘히 */
const TD = "px-1.5 py-1.5 text-right xl:px-2";

/** PC 표 한 줄 */
function DeskRow({ p, i, groups, state, sub, logs, onSupplier, onNewSupplier, onHistory, onCommit }: RowProps) {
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
        <Link href={productHref(p.id)} className="line-clamp-1 font-semibold leading-tight hover:underline">
          {p.name}
        </Link>
        {sub && <p className="mt-0.5 truncate text-[11px] text-ink-faint">{sub}</p>}
      </td>
      <td className="px-1.5 py-1.5 xl:px-2">
        <SupplierSelect
          value={p.supplier_id}
          label={`${p.name} 구매처`}
          groups={groups}
          onChange={onSupplier}
          onNew={onNewSupplier}
          className="w-28 rounded-lg border border-line bg-white px-1.5 py-1.5 text-sm lg:w-36 xl:w-44"
        />
      </td>
      <td className={TD}>{cell("pack_cost", { placeholder: "세트일 때" })}</td>
      <td className={TD}>{cell("pack_qty", { placeholder: "1", min: 1, max: 100000, width: "w-14 xl:w-16" })}</td>
      <td className={TD}>
        <div className="inline-flex flex-col items-end">
          {c.hasPack ? (
            <span className="inline-block w-20 rounded-lg bg-cream px-2 py-1.5 text-right tabular-nums xl:w-24" title="세트 원가 ÷ 개수 (자동)">
              {num(c.unit)}
            </span>
          ) : (
            cell("cost_price")
          )}
          <PriceTrend trend={trendOf(c.unit, logs)} onOpen={onHistory} />
        </div>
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
function MobileCard({ p, i, groups, state, sub, logs, onSupplier, onNewSupplier, onHistory, onCommit }: RowProps) {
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
        <div className="min-w-0 flex-1">
          <Link href={productHref(p.id)} className="line-clamp-2 font-semibold leading-tight">
            {p.name}
          </Link>
          {sub && <p className="mt-0.5 truncate text-[11px] text-ink-faint">{sub}</p>}
        </div>
        <StateIcon state={state} />
        <span className={`shrink-0 rounded-full bg-cream px-2 py-0.5 text-xs font-semibold tabular-nums ${rateTone(c.rate)}`}>
          {c.rate === null ? "마진 -" : `${c.rate}%`}
        </span>
      </div>
      <SupplierSelect
        value={p.supplier_id}
        label={`${p.name} 구매처`}
        groups={groups}
        onChange={onSupplier}
        onNew={onNewSupplier}
        className="w-full rounded-xl border border-line bg-white px-2 py-2 text-sm"
      />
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
      <div className="-mt-1.5 flex justify-end empty:hidden">
        <PriceTrend trend={trendOf(c.unit, logs)} onOpen={onHistory} />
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

/** 가격 기록 — 새것부터. 전보다 오른 값은 빨강, 내린 값은 초록 */
function PriceHistory({ product, logs, supById }: { product: Product; logs: PriceLog[]; supById: Map<string, Supplier> }) {
  return (
    <div className="space-y-3">
      <p className="font-semibold">{product.name}</p>
      {logs.length === 0 ? (
        <p className="rounded-2xl bg-cream p-3 text-sm text-ink-soft">아직 기록이 없어요. 구매처를 고르고 원가를 넣으면 여기 쌓여요.</p>
      ) : (
        <ul className="divide-y divide-line rounded-2xl border-2 border-line bg-white">
          {logs.map((l, idx) => {
            const older = logs[idx + 1];
            const diff = older ? l.price - older.price : 0;
            return (
              <li key={l.id} className="flex items-center gap-3 px-3 py-2 text-sm">
                <span className="w-16 shrink-0 text-xs text-ink-soft">{shortDate(l.noted_at)}</span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate">{supById.get(l.supplier_id)?.name ?? "지운 구매처"}</span>
                  {l.memo && <span className="block truncate text-[11px] text-ink-faint">{l.memo}</span>}
                </span>
                <span className="text-right tabular-nums">
                  <span className="block font-semibold">{won(l.price)}</span>
                  {diff !== 0 && <span className={`block text-[11px] ${diff > 0 ? "text-danger" : "text-matcha-600"}`}>{diff > 0 ? `▲${num(diff)}` : `▼${num(-diff)}`}</span>}
                </span>
              </li>
            );
          })}
        </ul>
      )}
      <p className="text-xs leading-relaxed text-ink-soft">
        원가표에서 1개당 원가를 바꾸거나(구매처가 있을 때) 입고할 때 개당 값을 적으면 자동으로 쌓여요. 구매처마다 최근 값은{" "}
        <Link href={productHref(product.id)} className="underline">
          상품 화면 ‘거래처별 가격’
        </Link>
        에서 볼 수 있어요.
      </p>
    </div>
  );
}

/** 여기서 바로 상품 추가 — 이름·분류·구매처·원가·판매가만. 바코드·사진은 상품을 열어서 */
function AddProductSheet({
  open,
  onClose,
  ...rest
}: {
  open: boolean;
  onClose: () => void;
  categories: string[];
  defaultCategory: string;
  supplierGroups: SupplierGroup[];
  products: Product[];
  onAskSupplier: (done: (s: Supplier) => void) => void;
}) {
  return (
    <Sheet open={open} onClose={onClose} title="상품 추가">
      {open && <AddProductForm {...rest} onDone={onClose} />}
    </Sheet>
  );
}

const NEW_CATEGORY = "__new";

function AddProductForm({
  categories,
  defaultCategory,
  supplierGroups,
  products,
  onAskSupplier,
  onDone,
}: {
  categories: string[];
  defaultCategory: string;
  supplierGroups: SupplierGroup[];
  products: Product[];
  onAskSupplier: (done: (s: Supplier) => void) => void;
  onDone: () => void;
}) {
  const toast = useToast();
  const refresh = useRefresh();
  const nameRef = useRef<HTMLInputElement>(null);
  const [name, setName] = useState("");
  const [category, setCategory] = useState(defaultCategory);
  const [newCat, setNewCat] = useState(false);
  const [supplierId, setSupplierId] = useState<string | null>(null);
  const [pack, setPack] = useState("");
  const [qty, setQty] = useState("");
  const [cost, setCost] = useState("");
  const [sale, setSale] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const n = (s: string) => (s ? Number(s) : 0);
  const packCost = n(pack) || null;
  const packQty = packCost ? Math.min(100000, n(qty) || 1) : null;
  const unit = unitCostOf(packCost, packQty) ?? n(cost);
  const margin = marginOf({ cost_price: unit, sale_price: n(sale) });
  const rate = marginRateOf({ cost_price: unit, sale_price: n(sale) });
  const dup = name.trim() ? products.find((p) => p.name.trim() === name.trim()) : undefined;

  async function submit(more: boolean) {
    setError("");
    if (!name.trim()) {
      setError("상품명을 적어 주세요.");
      nameRef.current?.focus();
      return;
    }
    if (dup) {
      setError(`${j(`‘${dup.name}’`, "은")} 이미 있어요. 표에서 찾아 고쳐 주세요.`);
      return;
    }
    setBusy(true);
    try {
      const saved = await store().saveProduct(
        emptyProduct({
          name: name.trim(),
          category: category.trim() || "기타",
          supplier_id: supplierId,
          pack_cost: packCost,
          pack_qty: packQty,
          cost_price: unit,
          sale_price: n(sale),
        }),
      );
      if (supplierId && unit > 0) {
        await store()
          .recordPrice({ product_id: saved.id, supplier_id: supplierId, price: unit, memo: setMemo(packCost, packQty) })
          .catch(() => {});
      }
      await refresh("products", "sources");
      toast(`${j(`‘${saved.name}’`, "을")} 추가했어요!`, "wow");
      if (more) {
        // 분류·구매처는 그대로 두고 다음 상품
        setName("");
        setPack("");
        setQty("");
        setCost("");
        setSale("");
        nameRef.current?.focus();
      } else onDone();
    } catch (e) {
      setError(e instanceof Error ? e.message : "추가하지 못했어요");
    } finally {
      setBusy(false);
    }
  }

  const digits = (label: string, value: string, set: (v: string) => void, placeholder = "", max = 9) => (
    <label className="block min-w-0">
      <span className="mb-0.5 block text-xs text-ink-soft">{label}</span>
      <input
        inputMode="numeric"
        enterKeyHint="next"
        className="input text-right tabular-nums"
        placeholder={placeholder}
        value={value ? num(Number(value)) : ""}
        onChange={(e) => set(e.target.value.replace(/[^\d]/g, "").slice(0, max))}
      />
    </label>
  );

  return (
    <form
      className="space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        void submit(false);
      }}
    >
      <label className="block">
        <span className="mb-0.5 block text-xs text-ink-soft">상품명 *</span>
        <input ref={nameRef} className="input" placeholder="예: 곰돌이 털 키링" value={name} onChange={(e) => setName(e.target.value)} autoFocus enterKeyHint="next" />
        {dup && <span className="mt-1 block text-xs text-danger">이미 있는 이름이에요 — 표에서 찾아 고쳐 주세요</span>}
      </label>
      <div className="grid grid-cols-2 gap-2">
        <label className="block min-w-0">
          <span className="mb-0.5 block text-xs text-ink-soft">분류</span>
          {newCat ? (
            <input className="input" placeholder="새 분류 이름" value={category} onChange={(e) => setCategory(e.target.value)} autoFocus />
          ) : (
            <select
              className="input"
              value={category}
              onChange={(e) => {
                if (e.target.value === NEW_CATEGORY) {
                  setNewCat(true);
                  setCategory("");
                } else setCategory(e.target.value);
              }}
            >
              <option value="">기타</option>
              {categories
                .filter((c) => c !== "기타")
                .map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              <option value={NEW_CATEGORY}>＋ 새 분류</option>
            </select>
          )}
        </label>
        <label className="block min-w-0">
          <span className="mb-0.5 block text-xs text-ink-soft">구매처</span>
          <SupplierSelect
            value={supplierId}
            label="구매처"
            groups={supplierGroups}
            onChange={setSupplierId}
            onNew={() => onAskSupplier((s) => setSupplierId(s.id))}
            className="input"
          />
        </label>
      </div>
      <div className="grid grid-cols-[1fr_4.5rem_1fr] items-end gap-2">
        {digits("세트 원가", pack, setPack, "세트로 샀으면")}
        {digits("개수", qty, setQty, "1", 6)}
        {packCost ? (
          <div className="min-w-0">
            <span className="mb-0.5 block text-xs text-ink-soft">1개당 원가 (자동)</span>
            <span className="block rounded-2xl bg-white/60 px-3 py-2.5 text-right font-semibold tabular-nums">{num(unit)}</span>
          </div>
        ) : (
          digits("1개당 원가", cost, setCost)
        )}
      </div>
      <div className="grid grid-cols-2 items-end gap-2">
        {digits("1개당 판매가", sale, setSale)}
        <div className="pb-2.5 text-right text-sm">
          <span className="block text-xs text-ink-soft">마진 (1개)</span>
          <b className={margin !== null && margin < 0 ? "text-danger" : ""}>{margin === null ? "-" : won(margin)}</b>
          {rate !== null && <span className={`ml-1 text-xs font-semibold ${rateTone(rate)}`}>{rate}%</span>}
        </div>
      </div>
      <p className="rounded-2xl bg-soda-100 px-3 py-2 text-xs leading-relaxed text-soda-700">
        💡 여기서 추가한 상품은 상품 목록 위 <b>‘빅솔론에 아직 안 올린 상품’</b>(또는 ‘엑셀 · 빅솔론’)에서 미리 보고 한꺼번에 올리면 키오스크에서 팔려요. 바코드·사진은 상품을 열어서 넣어요.
      </p>
      {error && (
        <p className="rounded-2xl bg-danger/10 px-3 py-2 text-sm text-danger" role="alert">
          {error}
        </p>
      )}
      <div className="grid grid-cols-2 gap-2">
        <button type="button" className="btn-soft" disabled={busy} onClick={() => void submit(true)}>
          추가하고 하나 더
        </button>
        <button type="submit" className="btn-primary" disabled={busy}>
          {busy ? <Loader2 size={18} className="animate-spin" /> : <Plus size={18} />} 추가
        </button>
      </div>
    </form>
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
