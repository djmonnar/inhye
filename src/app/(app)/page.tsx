"use client";

import {
  BarChart3,
  ChevronRight,
  FileSpreadsheet,
  Flower2,
  MessageCircle,
  Package,
  PackagePlus,
  Plus,
  Printer,
  Sparkles,
  TriangleAlert,
} from "lucide-react";
import Link from "next/link";
import { useMemo, useState } from "react";
import { CctvPreview } from "@/components/CctvPreview";
import { Mascot } from "@/components/Mascot";
import { useAuth } from "@/components/providers";
import { OrderChat } from "@/components/OrderChat";
import { Loading, NewBadge, ProductThumb, Sheet } from "@/components/ui";
import { productHref } from "@/lib/links";
import { SHOP_NAME } from "@/lib/config";
import { needsKioskSync, num, relTime, stockLevel, won } from "@/lib/format";
import { actDay, kstToday } from "@/lib/day";
import { decodePrinters, needsCare, printerLine } from "@/lib/kioskPrinter";
import { useCctvStatus, useLastPrinterCheck, useMoves, useOrders, usePosSales, usePrintJobs, useProducts } from "@/lib/queries";

function greeting() {
  const h = new Date().getHours();
  if (h < 11) return "좋은 아침이에요";
  if (h < 17) return "오늘도 화이팅";
  return "오늘도 수고했어요";
}

export default function HomePage() {
  const { user } = useAuth();
  const { data: products, isLoading } = useProducts();
  const { data: moves = [] } = useMoves(undefined, 300);
  const { data: printJobs = [] } = usePrintJobs("pending");
  const printWaiting = printJobs.reduce((n, j) => n + j.copies, 0);
  const [todayIso] = useState(() => {
    const d = new Date();
    return new Date(d.getFullYear(), d.getMonth(), d.getDate()).toISOString();
  });
  const { data: todaySales = [] } = usePosSales(todayIso);
  const { data: orders = [] } = useOrders();
  // 매장 CCTV는 관리자만 (손님이 찍힌 화면) — 노트북이 켜져 있는지 같이 보여 줘요
  const { data: cctv } = useCctvStatus(user?.role === "admin");
  // 키오스크 프린터 (빅솔론 — 매일 아침 한 번 읽은 것). 이틀 넘은 기록은 믿지 않아요
  const { data: printerRun } = useLastPrinterCheck();
  const [openedAt] = useState(() => Date.now());
  const printerCare = useMemo(() => {
    if (!printerRun?.ok || openedAt - Date.parse(printerRun.started_at) > 36 * 3600_000) return [];
    return (decodePrinters(printerRun.error) ?? []).filter((p) => needsCare(p.status));
  }, [printerRun, openedAt]);
  const [chatOpen, setChatOpen] = useState(false);
  const [kstDay] = useState(kstToday);
  const orderAlert = useMemo(() => {
    const until = (day: string) => Math.round((Date.parse(`${day}T00:00:00Z`) - Date.parse(`${kstDay}T00:00:00Z`)) / 86400000);
    const open = orders.filter((o) => o.status === "open");
    return {
      ship: open.filter((o) => o.method === "delivery" && until(actDay(o)) <= 7).length,
      pick: open.filter((o) => o.method === "pickup" && until(o.due_date) <= 1).length,
    };
  }, [orders, kstDay]);
  const todayAmount = todaySales.reduce((n, s) => n + s.amount, 0);
  const todayQty = todaySales.reduce((n, s) => n + s.qty, 0);

  const stats = useMemo(() => {
    const list = products ?? [];
    const active = list.filter((p) => p.is_active);
    const stockCost = active.reduce((n, p) => n + Math.max(p.stock_qty, 0) * p.cost_price, 0);
    const stockValue = active.reduce((n, p) => n + Math.max(p.stock_qty, 0) * p.sale_price, 0);
    const priced = active.filter((p) => p.sale_price > 0 && p.cost_price > 0);
    const avgMargin = priced.length
      ? priced.reduce((n, p) => n + (p.sale_price - p.cost_price) / p.sale_price, 0) / priced.length
      : 0;
    const out = active.filter((p) => stockLevel(p) === "out").length;
    const low = active.filter((p) => stockLevel(p) === "low").length;
    const kiosk = list.filter(needsKioskSync).length;

    const cats = new Map<string, number>();
    for (const p of active) cats.set(p.category, (cats.get(p.category) ?? 0) + 1);
    const catList = [...cats.entries()].sort((a, b) => b[1] - a[1]);
    const top = catList.slice(0, 6);
    const rest = catList.slice(6).reduce((n, [, c]) => n + c, 0);
    if (rest) top.push(["기타 묶음", rest]);

    const monthStart = new Date();
    monthStart.setDate(1);
    monthStart.setHours(0, 0, 0, 0);
    const monthIn = moves.filter((m) => m.kind === "in" && m.qty > 0 && new Date(m.created_at) >= monthStart);
    const monthInAmount = monthIn.reduce((n, m) => n + (m.unit_cost ?? 0) * m.qty, 0);
    const monthInQty = monthIn.reduce((n, m) => n + m.qty, 0);

    return { total: list.length, active: active.length, stockCost, stockValue, avgMargin, out, low, kiosk, cats: top, monthInAmount, monthInQty };
  }, [products, moves]);

  const recent = (products ?? []).slice(0, 10);
  const names = useMemo(() => new Map((products ?? []).map((p) => [p.id, p.name])), [products]);

  const maxCat = Math.max(1, ...stats.cats.map(([, c]) => c));

  return (
    <div className="space-y-4" style={{ paddingTop: "calc(env(safe-area-inset-top) + 0.75rem)" }}>
      {/* 인사 */}
      <section className="flex items-center gap-3 pt-1">
        <Mascot mood={stats.out > 0 ? "wow" : "happy"} size={72} className="animate-float" />
        <div className="min-w-0">
          <p className="text-sm text-ink-soft">{SHOP_NAME}</p>
          <h1 className="font-cute text-2xl leading-tight">
            {greeting()}, <span className="text-berry-600">{user?.display_name}</span>님!
          </h1>
        </div>
      </section>

      {/* 빠른 실행 */}
      <section className="grid grid-cols-4 gap-2">
        {[
          { href: "/products/new", label: "상품 등록", icon: Plus, tone: "bg-berry-100 text-berry-600" },
          { href: "/products", label: "상품", icon: Package, tone: "bg-soda-100 text-soda-700" },
          { href: "/reorder", label: "발주", icon: PackagePlus, tone: "bg-butter-100 text-butter-700" },
          { href: "/excel", label: "빅솔론", icon: FileSpreadsheet, tone: "bg-matcha-100 text-matcha-700" },
        ].map((a) => (
          <Link key={a.href} href={a.href} className="card flex flex-col items-center gap-1 py-3 active:scale-95">
            <span className={`flex h-11 w-11 items-center justify-center rounded-2xl ${a.tone}`}>
              <a.icon size={22} />
            </span>
            <span className="font-cute text-[13px]">{a.label}</span>
          </Link>
        ))}
      </section>

      {/* 인사·빠른 실행은 데이터 없이도 바로 — 숫자·알림만 상품을 다 받은 뒤에 */}
      {isLoading ? (
        <Loading />
      ) : (
        <>
      {/* 매장 CCTV 작은 화면 (관리자, 노트북 연결한 뒤) — 누르면 크게 보기 */}
      {user?.role === "admin" && cctv?.ready && cctv.paired && <CctvPreview st={cctv} />}

      {/* 알림 */}
      {(stats.out > 0 || stats.low > 0) && (
        <Link href="/reorder" className="card flex items-center gap-3 border-butter-300 bg-butter-100 p-4">
          <TriangleAlert className="shrink-0 text-butter-700" />
          <div className="flex-1">
            <p className="font-cute text-lg">채워야 할 상품이 있어요</p>
            <p className="text-sm text-ink-soft">
              품절 {stats.out}개 · 품절 임박 {stats.low}개
            </p>
          </div>
          <ChevronRight className="text-ink-soft" />
        </Link>
      )}
      {todaySales.length > 0 && (
        <Link href="/sales" className="card flex items-center gap-3 border-matcha-300 bg-matcha-100 p-4">
          <BarChart3 className="shrink-0 text-matcha-700" />
          <div className="flex-1">
            <p className="font-cute text-lg">오늘 매출 {won(todayAmount)}</p>
            <p className="text-sm text-ink-soft">키오스크에서 {num(todayQty)}개 팔렸어요 · 재고 자동 반영</p>
          </div>
          <ChevronRight className="text-ink-soft" />
        </Link>
      )}
      {(orderAlert.ship > 0 || orderAlert.pick > 0) && (
        <Link href="/orders" className="card flex items-center gap-3 border-butter-300 bg-butter-100 p-4">
          <Flower2 className="shrink-0 text-butter-700" />
          <div className="flex-1">
            <p className="font-cute text-lg">챙길 주문 {orderAlert.ship + orderAlert.pick}건</p>
            <p className="text-sm text-ink-soft">
              {[orderAlert.ship ? `7일 안에 보낼 택배 ${orderAlert.ship}건` : "", orderAlert.pick ? `오늘·내일 픽업 ${orderAlert.pick}건` : ""]
                .filter(Boolean)
                .join(" · ")}
            </p>
          </div>
          <ChevronRight className="text-ink-soft" />
        </Link>
      )}
      {printerCare.length > 0 && printerRun && (
        <Link href="/excel" className="card flex items-center gap-3 border-danger/40 bg-danger/10 p-4" role="alert">
          <Printer className="shrink-0 text-danger" />
          <div className="min-w-0 flex-1">
            <p className="font-cute text-lg">키오스크 프린터를 확인해 주세요</p>
            <p className="text-sm text-ink-soft">
              {printerLine(printerCare)} · {relTime(printerRun.started_at)} 확인
            </p>
          </div>
          <ChevronRight className="text-ink-soft" />
        </Link>
      )}
      {printWaiting > 0 && (
        <Link href="/print-station" className="card flex items-center gap-3 border-berry-200 bg-berry-50 p-4">
          <Printer className="shrink-0 text-berry-600" />
          <div className="flex-1">
            <p className="font-cute text-lg">라벨 인쇄 대기 {printWaiting}장</p>
            <p className="text-sm text-ink-soft">노트북 인쇄 스테이션에서 뽑아요</p>
          </div>
          <ChevronRight className="text-ink-soft" />
        </Link>
      )}
      {stats.kiosk > 0 && (
        <Link href="/excel" className="card flex items-center gap-3 border-soda-300 bg-soda-100 p-4">
          <FileSpreadsheet className="shrink-0 text-soda-700" />
          <div className="flex-1">
            <p className="font-cute text-lg">빅솔론에 반영할 상품 {stats.kiosk}개</p>
            <p className="text-sm text-ink-soft">새로 등록·수정한 상품을 빅솔론에 바로 올리거나 엑셀로 내보내세요</p>
          </div>
          <ChevronRight className="text-ink-soft" />
        </Link>
      )}

      {stats.total > 0 && (
        <Link href="/report" className="card flex items-center gap-3 border-berry-200 bg-berry-50 p-4">
          <Sparkles className="shrink-0 text-berry-600" />
          <div className="flex-1">
            <p className="font-cute text-lg">AI 가게 리포트</p>
            <p className="text-sm text-ink-soft">이번 주 정리 · 발주 추천 · 신상 소개 글</p>
          </div>
          <ChevronRight className="text-ink-soft" />
        </Link>
      )}

      {/* 숫자 */}
      <section className="grid grid-cols-2 gap-2.5">
        <Stat label="판매 중인 상품" value={`${num(stats.active)}개`} sub={`전체 ${num(stats.total)}개`} />
        <Stat label="평균 마진율" value={`${(stats.avgMargin * 100).toFixed(0)}%`} sub="원가·판매가 입력된 상품" />
        <Stat label="재고 원가 합계" value={won(stats.stockCost)} sub="지금 매장에 깔린 돈" />
        <Stat label="다 팔면 매출" value={won(stats.stockValue)} sub={`예상 이익 ${won(stats.stockValue - stats.stockCost)}`} />
        <Stat
          label="이번 달 입고"
          value={won(stats.monthInAmount)}
          sub={`${num(stats.monthInQty)}개 들어옴`}
          className="col-span-2"
        />
      </section>

      {/* 카테고리 */}
      {stats.cats.length > 0 && (
        <section className="card p-4">
          <p className="mb-3 font-cute text-lg">카테고리별 상품 수</p>
          <ul className="space-y-2.5">
            {stats.cats.map(([cat, count]) => (
              <li key={cat}>
                <Link
                  href={cat === "기타 묶음" ? "/products" : `/products?cat=${encodeURIComponent(cat)}`}
                  className="grid grid-cols-[5.5rem_1fr_2.5rem] items-center gap-2 text-sm"
                  title={`${cat}: ${count}개`}
                >
                  <span className="truncate text-ink-soft">{cat}</span>
                  <span className="h-3 rounded-full bg-cream-deep">
                    <span
                      className="block h-3 rounded-full bg-berry-300"
                      style={{ width: `${Math.max(4, (count / maxCat) * 100)}%` }}
                    />
                  </span>
                  <span className="text-right font-semibold tabular-nums">{count}</span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}

      {/* 최근 등록 */}
      {recent.length > 0 && (
        <section>
          <div className="mb-2 flex items-center justify-between">
            <p className="font-cute text-lg">최근 등록한 상품</p>
            <Link href="/products" className="text-sm text-berry-600">
              전체 보기
            </Link>
          </div>
          <div className="no-scrollbar -mx-4 flex gap-2.5 overflow-x-auto px-4 pb-1">
            {recent.map((p) => (
              <Link key={p.id} href={productHref(p.id)} className="card relative w-28 shrink-0 overflow-hidden">
                <ProductThumb product={p} className="aspect-square w-full" frame="border-b-2" />
                <NewBadge product={p} className="absolute left-1.5 top-1.5 shadow" />
                <div className="p-2">
                  <p className="truncate text-xs font-semibold">{p.name}</p>
                  <p className="font-cute text-sm tabular-nums">{won(p.sale_price)}</p>
                </div>
              </Link>
            ))}
          </div>
        </section>
      )}

      {/* 최근 기록 */}
      {moves.length > 0 && (
        <section className="card p-4">
          <div className="mb-1 flex items-center justify-between">
            <p className="font-cute text-lg">최근 입고·출고</p>
            <Link href="/history" className="text-sm text-berry-600">
              전체 기록
            </Link>
          </div>
          <ul className="divide-y-2 divide-dashed divide-line">
            {moves.slice(0, 5).map((m) => (
              <li key={m.id} className="flex items-center gap-2 py-2 text-sm">
                <span className="min-w-0 flex-1 truncate">{names.get(m.product_id) ?? "삭제된 상품"}</span>
                <span className={`font-cute tabular-nums ${m.qty > 0 ? "text-matcha-700" : "text-berry-600"}`}>
                  {m.qty > 0 ? "+" : ""}
                  {num(m.qty)}
                </span>
                <span className="w-14 text-right text-xs text-ink-faint">{relTime(m.created_at)}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {stats.total === 0 && (
        <Link href="/products/new" className="card flex items-center gap-3 bg-berry-50 p-4">
          <Mascot mood="wink" size={56} />
          <div className="flex-1">
            <p className="font-cute text-lg">첫 상품을 등록해 볼까요?</p>
            <p className="text-sm text-ink-soft">빅솔론 엑셀이 있다면 ‘더보기 → 엑셀’에서 한 번에 가져올 수 있어요</p>
          </div>
        </Link>
      )}

        </>
      )}

      {/* 주문 비서: 떠 있는 버튼 → 시트에서 바로 등록·수정 (하단 메뉴 위, 오른쪽) */}
      <div
        className="pointer-events-none fixed inset-x-0 z-30 mx-auto flex max-w-3xl justify-end px-4"
        style={{ bottom: "calc(env(safe-area-inset-bottom) + 6.75rem)" }}
      >
        <button
          type="button"
          onClick={() => setChatOpen(true)}
          className="pointer-events-auto flex h-12 items-center gap-1.5 rounded-full border-2 border-berry-600 bg-berry-500 px-4 font-cute text-white shadow-pop active:translate-y-0.5"
          aria-label="주문 비서 열기"
        >
          <MessageCircle size={20} /> 주문 비서
        </button>
      </div>
      <Sheet open={chatOpen} onClose={() => setChatOpen(false)} title="주문 비서">
        <OrderChat bare />
        <Link href="/orders" className="btn-ghost btn-sm mt-3 w-full" onClick={() => setChatOpen(false)}>
          주문 목록 보기 <ChevronRight size={16} />
        </Link>
      </Sheet>
    </div>
  );
}

function Stat({ label, value, sub, className = "" }: { label: string; value: string; sub?: string; className?: string }) {
  return (
    <div className={`card p-3.5 ${className}`}>
      <p className="text-xs text-ink-soft">{label}</p>
      <p className="mt-0.5 font-cute text-[22px] leading-tight tabular-nums">{value}</p>
      {sub && <p className="mt-0.5 truncate text-[11px] text-ink-faint">{sub}</p>}
    </div>
  );
}
