"use client";

import { ChevronRight, CloudUpload, LayoutGrid, List, Plus, ScanBarcode, Search, Table2, X } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useMemo, useState } from "react";
import { KioskUploadSheet, useKioskUploadReady } from "@/components/KioskUpload";
import { SoldSpanBar, SoldText, useSold, useSoldSpan } from "@/components/Sold";
import { EmptyState, Loading, NewBadge, PageHeader, ProductThumb, StockBadge } from "@/components/ui";
import { productHref } from "@/lib/links";
import { AUTO_TAG, isNewProduct, isWebBarcode, margin, NEW_DAYS, needsKioskSync, num, searchText, stockLevel, won } from "@/lib/format";
import { useCategories, useProducts, useSupplierMap } from "@/lib/queries";
import { compareSold, soldOf, soldSpanShort } from "@/lib/sold";
import type { Product } from "@/lib/types";

type Status = "all" | "fresh" | "unsold" | "low" | "kiosk" | "inactive" | "nosupplier" | "nophoto" | "webcode" | "auto";
type Sort = "new" | "sold" | "amount" | "name" | "stock" | "margin" | "price";

const STATUS: { value: Status; label: string }[] = [
  { value: "all", label: "전체" },
  { value: "low", label: "⚠️ 품절·임박" },
  { value: "kiosk", label: "🖥️ 빅솔론 미반영" },
  { value: "nosupplier", label: "구매처 없음" },
  { value: "nophoto", label: "사진 없음" },
  { value: "inactive", label: "판매 중지" },
];

function ProductsList() {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const { data: products, isLoading } = useProducts();
  const suppliers = useSupplierMap();
  const categories = useCategories();

  const [q, setQ] = useState(params.get("q") ?? "");
  const status = (params.get("status") as Status) || "all";
  const category = params.get("cat") ?? "";
  const supplierId = params.get("sup") ?? "";
  const sort = (params.get("sort") as Sort) || "new";
  const [view, setView] = useState<"list" | "grid">("list");
  const [now] = useState(() => Date.now());
  // 상품마다 팔린 개수 (빅솔론 상품별 합계 — 오늘·7일·30일 중 고른 기간)
  const { sold, error: soldError, busy: soldBusy, reload: reloadSold } = useSold();
  const [span, setSpan] = useSoldSpan();
  // 빅솔론에 바로 올리기 (관리자 — 엑셀 화면까지 안 가고 여기서 미리 보고 올려요)
  const uploadReady = useKioskUploadReady();
  const [uploadOpen, setUploadOpen] = useState(false);

  useEffect(() => {
    try {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- restore per-device preference after mount
      if (localStorage.getItem("popo.view") === "grid") setView("grid");
    } catch {
      /* ignore */
    }
  }, []);

  function setParam(key: string, value: string) {
    const next = new URLSearchParams(params.toString());
    if (value) next.set(key, value);
    else next.delete(key);
    router.replace(`${pathname}?${next.toString()}`, { scroll: false });
  }

  useEffect(() => {
    const t = setTimeout(() => {
      if ((params.get("q") ?? "") !== q) setParam("q", q);
    }, 250);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q]);

  const webCount = useMemo(() => (products ?? []).filter((p) => isWebBarcode(p.barcode)).length, [products]);
  const autoCount = useMemo(() => (products ?? []).filter((p) => p.tags.includes(AUTO_TAG)).length, [products]);
  const newCount = useMemo(() => (products ?? []).filter((p) => isNewProduct(p, now)).length, [products, now]);
  const kioskCount = useMemo(() => (products ?? []).filter(needsKioskSync).length, [products]);

  const filtered = useMemo(() => {
    const needle = searchText(q);
    let list = (products ?? []).filter((p) => {
      if (category && p.category !== category) return false;
      if (supplierId && p.supplier_id !== supplierId) return false;
      if (status === "low" && (!p.is_active || stockLevel(p) === "ok")) return false;
      if (status === "kiosk" && !needsKioskSync(p)) return false;
      if (status === "inactive" && p.is_active) return false;
      if (status === "nosupplier" && p.supplier_id) return false;
      if (status === "nophoto" && p.image_path) return false;
      if (status === "webcode" && !isWebBarcode(p.barcode)) return false;
      if (status === "auto" && !p.tags.includes(AUTO_TAG)) return false;
      if (status === "fresh" && !isNewProduct(p, now)) return false;
      // 판매 중인데 그 기간에 하나도 안 팔린 상품 (팔린 개수를 모르는 상품은 빼요)
      if (status === "unsold" && (!p.is_active || soldOf(sold, p, span)?.qty !== 0)) return false;
      if (!needle) return true;
      const sup = p.supplier_id ? suppliers.get(p.supplier_id)?.name : "";
      return searchText(
        p.name, p.barcode, p.category, sup, p.supplier_sku, p.memo, p.tags.join(" "), p.name_en, p.kiosk_code,
      ).includes(needle);
    });
    const by: Record<Sort, (a: Product, b: Product) => number> = {
      new: (a, b) => b.created_at.localeCompare(a.created_at),
      // 많이 팔린 것부터(개수) — 같으면 금액, 이름 순. 팔린 개수를 모르는 상품은 맨 아래
      sold: (a, b) => compareSold(soldOf(sold, a, span), soldOf(sold, b, span), "qty") || a.name.localeCompare(b.name, "ko"),
      // 판매 금액(개수 × 판 값)이 큰 것부터 — 같으면 개수, 이름 순
      amount: (a, b) => compareSold(soldOf(sold, a, span), soldOf(sold, b, span), "amount") || a.name.localeCompare(b.name, "ko"),
      name: (a, b) => a.name.localeCompare(b.name, "ko"),
      stock: (a, b) => a.stock_qty - b.stock_qty,
      margin: (a, b) => margin(b.cost_price, b.sale_price).rate - margin(a.cost_price, a.sale_price).rate,
      price: (a, b) => b.sale_price - a.sale_price,
    };
    list = [...list].sort(by[sort] ?? by.new);
    return list;
  }, [products, q, category, supplierId, status, sort, suppliers, now, sold, span]);

  /** 지금 보이는 상품이 그 기간에 팔린 합계 (카테고리·구매처로 거르면 그것만) */
  const soldTotal = useMemo(() => {
    let qty = 0;
    let amount = 0;
    for (const p of filtered) {
      const c = soldOf(sold, p, span);
      if (c) {
        qty += c.qty;
        amount += c.amount;
      }
    }
    return { qty, amount };
  }, [filtered, sold, span]);

  const supplierList = useMemo(() => [...suppliers.values()].sort((a, b) => a.name.localeCompare(b.name, "ko")), [suppliers]);

  return (
    <div>
      <PageHeader
        back
        title="상품"
        sub={products ? `${filtered.length} / ${products.length}개` : undefined}
        right={
          <div className="flex gap-1.5">
          <Link href="/costs" className="btn-soft btn-sm px-2.5" aria-label="원가표">
            <Table2 size={18} />
          </Link>
          <button
            type="button"
            className="btn-soft btn-sm px-2.5"
            aria-label={view === "list" ? "사진으로 보기" : "목록으로 보기"}
            onClick={() => {
              const next = view === "list" ? "grid" : "list";
              setView(next);
              try {
                localStorage.setItem("popo.view", next);
              } catch {
                /* ignore */
              }
            }}
          >
            {view === "list" ? <LayoutGrid size={18} /> : <List size={18} />}
          </button>
          </div>
        }
      />

      <div className="sticky z-20 -mx-4 space-y-2 bg-cream/95 px-4 pb-2 backdrop-blur-md" style={{ top: "calc(env(safe-area-inset-top) + 3.6rem)" }}>
        <div className="relative">
          <Search size={18} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-ink-faint" />
          <input
            className="input pl-10 pr-20"
            type="search"
            placeholder="이름, 바코드, 구매처, 태그로 찾기"
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
          <div className="absolute right-1.5 top-1/2 flex -translate-y-1/2 items-center">
            {q && (
              <button type="button" className="p-2 text-ink-faint" aria-label="검색어 지우기" onClick={() => setQ("")}>
                <X size={18} />
              </button>
            )}
            <Link href="/scan" className="p-2 text-berry-500" aria-label="바코드로 찾기">
              <ScanBarcode size={22} />
            </Link>
          </div>
        </div>
        <div className="no-scrollbar -mx-4 flex gap-1.5 overflow-x-auto px-4">
          {/* 바코드에 웹 주소(QR)가 들어간 상품이 있을 때만 보여요 */}
          {[
            STATUS[0],
            ...(newCount ? [{ value: "fresh" as Status, label: `✨ NEW ${newCount} (${NEW_DAYS}일)` }] : []),
            ...(sold ? [{ value: "unsold" as Status, label: `💤 ${soldSpanShort(span)} 안 팔린 상품` }] : []),
            ...STATUS.slice(1),
            ...(autoCount ? [{ value: "auto" as Status, label: `🆕 빅솔론에서 온 상품 ${autoCount}` }] : []),
            ...(webCount ? [{ value: "webcode" as Status, label: `🔗 바코드 확인 ${webCount}` }] : []),
          ].map((s) => (
            <button
              type="button"
              key={s.value}
              className="chip"
              data-on={status === s.value}
              onClick={() => setParam("status", s.value === "all" ? "" : s.value)}
            >
              {s.label}
            </button>
          ))}
        </div>
        <div className="flex gap-2">
          <select className="input py-1.5 text-sm" value={category} onChange={(e) => setParam("cat", e.target.value)} aria-label="카테고리">
            <option value="">모든 카테고리</option>
            {categories.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
          <select className="input py-1.5 text-sm" value={supplierId} onChange={(e) => setParam("sup", e.target.value)} aria-label="구매처">
            <option value="">모든 구매처</option>
            {supplierList.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
          <select className="input py-1.5 text-sm" value={sort} onChange={(e) => setParam("sort", e.target.value)} aria-label="정렬">
            <option value="new">최신순</option>
            <option value="sold">많이 팔린순</option>
            <option value="amount">판매 금액순</option>
            <option value="name">이름순</option>
            <option value="stock">재고 적은순</option>
            <option value="margin">마진 높은순</option>
            <option value="price">가격 높은순</option>
          </select>
        </div>
      </div>

      <SoldSpanBar
        span={span}
        onChange={setSpan}
        sort={sort === "sold" ? "qty" : sort === "amount" ? "amount" : null}
        onSort={(s) => setParam("sort", s === "qty" ? "sold" : (s ?? ""))}
        fetchedAt={sold?.fetchedAt}
        error={soldError}
        busy={soldBusy}
        onReload={reloadSold}
      >
        {sold ? `보이는 상품 합계 ${num(soldTotal.qty)}개 팔림 · ${won(soldTotal.amount)}${sold.sample ? " (체험 샘플)" : ""}` : ""}
      </SoldSpanBar>

      {uploadReady && kioskCount > 0 && (
        <button
          type="button"
          className="mt-2 flex w-full items-center gap-2.5 rounded-2xl border-2 border-soda-300 bg-soda-100 px-3 py-2.5 text-left text-sm text-soda-700 transition active:scale-[0.99]"
          onClick={() => setUploadOpen(true)}
        >
          <CloudUpload size={20} className="shrink-0" />
          <span className="min-w-0 flex-1">
            <b>빅솔론에 아직 안 올린 상품 {kioskCount}개</b>
            <span className="block text-xs">미리 보고 고른 것만 올려요 — 엑셀 화면 안 가도 돼요</span>
          </span>
          <ChevronRight size={18} className="shrink-0" />
        </button>
      )}
      <KioskUploadSheet open={uploadOpen} onClose={() => setUploadOpen(false)} />

      {isLoading ? (
        <Loading />
      ) : filtered.length === 0 ? (
        products?.length ? (
          <EmptyState mood="sad" title="찾는 상품이 없어요" desc="검색어나 필터를 바꿔 보세요" />
        ) : (
          <EmptyState
            mood="wow"
            title="첫 상품을 등록해 볼까요?"
            desc="사진 찍고, 가격 넣고, 산 곳만 고르면 끝!"
            action={
              <Link href="/products/new" className="btn-primary">
                <Plus size={18} /> 상품 등록
              </Link>
            }
          />
        )
      ) : view === "list" ? (
        <ul className="mt-2 space-y-2">
          {filtered.map((p) => (
            // 화면 밖 줄은 그리기를 미뤄요 (상품이 수백 개라 목록이 바로 뜨게)
            <li key={p.id} className="[contain-intrinsic-size:auto_5.5rem] [content-visibility:auto]">
              <Link href={productHref(p.id)} className="card flex items-center gap-3 p-2.5 pr-3 transition active:scale-[0.99]">
                <ProductThumb product={p} />
                <div className="min-w-0 flex-1">
                  <p className={`truncate font-semibold ${p.is_active ? "" : "text-ink-faint line-through"}`}>{p.name}</p>
                  <p className="truncate text-xs text-ink-soft">
                    {p.category}
                    {p.supplier_id && suppliers.get(p.supplier_id) ? ` · ${suppliers.get(p.supplier_id)?.name}` : ""}
                  </p>
                  <div className="mt-1 flex items-center gap-1">
                    <NewBadge product={p} />
                    <StockBadge product={p} />
                    {needsKioskSync(p) && <span className="badge bg-soda-100 text-soda-700">빅솔론</span>}
                  </div>
                </div>
                <div className="text-right">
                  <p className="font-cute text-lg tabular-nums">{won(p.sale_price)}</p>
                  {p.cost_price > 0 && (
                    <p className="text-xs text-matcha-700 tabular-nums">
                      마진 {margin(p.cost_price, p.sale_price).rate.toFixed(0)}%
                    </p>
                  )}
                  <SoldText count={soldOf(sold, p, span)} amount={sort === "amount"} />
                </div>
              </Link>
            </li>
          ))}
        </ul>
      ) : (
        <ul className="mt-2 grid grid-cols-2 gap-2.5 sm:grid-cols-3">
          {filtered.map((p) => (
            <li key={p.id} className="[contain-intrinsic-size:auto_16rem] [content-visibility:auto]">
              <Link href={productHref(p.id)} className="card relative block overflow-hidden transition active:scale-[0.98]">
                <ProductThumb product={p} className="aspect-square w-full" frame="border-b-2" />
                <NewBadge product={p} className="absolute left-2 top-2 shadow" />
                <div className="p-2.5">
                  <p className="truncate text-sm font-semibold">{p.name}</p>
                  <div className="mt-1 flex items-center justify-between gap-1">
                    <span className="font-cute tabular-nums">{won(p.sale_price)}</span>
                    <StockBadge product={p} />
                  </div>
                  <SoldText count={soldOf(sold, p, span)} amount={sort === "amount"} className="mt-0.5" />
                </div>
              </Link>
            </li>
          ))}
        </ul>
      )}

      <Link
        href="/products/new"
        className="btn-primary fixed z-30 h-14 rounded-full px-5 text-base"
        style={{ bottom: "calc(env(safe-area-inset-bottom) + 6.5rem)", right: "max(1rem, calc(50vw - 24rem + 1rem))" }}
      >
        <Plus size={22} /> 상품 등록
      </Link>
    </div>
  );
}

export default function ProductsPage() {
  return (
    <Suspense fallback={<Loading />}>
      <ProductsList />
    </Suspense>
  );
}
