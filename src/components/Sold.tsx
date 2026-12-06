"use client";

import { RefreshCw } from "lucide-react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { useToast } from "@/components/providers";
import { kstToday } from "@/lib/day";
import { num, relTime, won } from "@/lib/format";
import {
  DEFAULT_SOLD_SPAN,
  isSoldSpan,
  SOLD_SORTS,
  SOLD_SPANS,
  soldOf,
  soldPace,
  soldSpanLabel,
  soldSpanShort,
  type SoldCount,
  type SoldSort,
  type SoldSpan,
} from "@/lib/sold";
import { store } from "@/lib/store";
import type { Product } from "@/lib/types";

/**
 * 상품별 팔린 개수 (오늘·7일·30일) — 상품 목록·상품 화면·발주 화면이 같이 써요.
 * 빅솔론을 부르는 조회라 10분에 한 번만 새로 받고, 화면에 돌아왔다고 다시 받지 않아요. 날짜가 바뀌면 새로 받아요.
 */
export function useSold() {
  const qc = useQueryClient();
  const toast = useToast();
  const [today] = useState(kstToday);
  const [reloading, setReloading] = useState(false);
  const query = useQuery({
    queryKey: ["pos-sold", today],
    queryFn: () => store().posSold(),
    staleTime: 10 * 60_000,
    refetchOnWindowFocus: false,
    retry: false,
  });
  /** 사람이 ‘새로고침’을 눌렀을 때 (서버는 1분에 한 번만 빅솔론을 불러요) */
  const reload = useCallback(async () => {
    setReloading(true);
    try {
      qc.setQueryData(["pos-sold", today], await store().posSold(true));
    } catch (e) {
      toast(e instanceof Error ? e.message : "팔린 개수를 받아오지 못했어요", "sad");
    } finally {
      setReloading(false);
    }
  }, [qc, today, toast]);
  return {
    sold: query.data,
    /** 한 번도 못 받았을 때만 (지난 결과가 있으면 그걸 계속 보여 줘요) */
    error: !query.data && query.error ? (query.error instanceof Error ? query.error.message : "팔린 개수를 받아오지 못했어요.") : "",
    busy: reloading || query.isFetching,
    reload,
  };
}

/** 목록에서 볼 기간 — 기기에 기억해요 */
export function useSoldSpan(): [SoldSpan, (s: SoldSpan) => void] {
  const [span, setSpan] = useState<SoldSpan>(DEFAULT_SOLD_SPAN);
  useEffect(() => {
    try {
      const saved = Number(localStorage.getItem("popo.soldSpan"));
      // eslint-disable-next-line react-hooks/set-state-in-effect -- 기기에 기억한 값은 화면이 뜬 뒤에만 읽을 수 있어요
      if (isSoldSpan(saved)) setSpan(saved);
    } catch {
      /* ignore */
    }
  }, []);
  const pick = useCallback((s: SoldSpan) => {
    setSpan(s);
    try {
      localStorage.setItem("popo.soldSpan", String(s));
    } catch {
      /* ignore */
    }
  }, []);
  return [span, pick];
}

/** 목록 한 줄에 붙는 "12개 팔림" · "안 팔림" (모르면 아무것도 안 그려요). amount = 판매 금액순으로 볼 때 "12개 · 36,000원" */
export function SoldText({ count, amount = false, className = "" }: { count: SoldCount | null; amount?: boolean; className?: string }) {
  if (!count) return null;
  if (count.qty > 0) {
    return (
      <p className={`text-xs font-semibold tabular-nums text-berry-600 ${className}`}>
        {amount ? `${num(count.qty)}개 · ${won(count.amount)}` : `${num(count.qty)}개 팔림`}
      </p>
    );
  }
  if (count.qty < 0) return <p className={`text-xs tabular-nums text-ink-soft ${className}`}>반품 {num(-count.qty)}개</p>;
  return <p className={`text-xs text-ink-faint ${className}`}>안 팔림</p>;
}

/** 기간 고르기 + 팔린 순서로 보기(개수·금액) + 받아 온 때 + 새로고침 (상품 목록 위) */
export function SoldSpanBar({
  span,
  onChange,
  sort = null,
  onSort,
  fetchedAt,
  error,
  busy,
  onReload,
  children,
}: {
  span: SoldSpan;
  onChange: (s: SoldSpan) => void;
  /** 지금 팔린 순서로 보는 중이면 그 기준 (아니면 null) */
  sort?: SoldSort | null;
  /** 주면 ‘많이 팔린순 · 판매 금액순’ 버튼이 나와요. 켜진 걸 또 누르면 null(원래 순서로) */
  onSort?: (s: SoldSort | null) => void;
  fetchedAt?: string;
  error?: string;
  busy?: boolean;
  onReload: () => void;
  children?: ReactNode;
}) {
  return (
    <div className="mt-2 rounded-2xl bg-white/70 px-3 py-2">
      <div className="flex items-center gap-1.5">
        <span className="shrink-0 font-cute text-sm">팔린 개수</span>
        {SOLD_SPANS.map((s) => (
          <button type="button" key={s} className="chip px-2.5 py-0.5 text-xs" data-on={span === s} onClick={() => onChange(s)}>
            {soldSpanShort(s)}
          </button>
        ))}
        <button type="button" className="ml-auto p-1 text-ink-faint" aria-label="팔린 개수 새로 받기" disabled={busy} onClick={onReload}>
          <RefreshCw size={16} className={busy ? "animate-spin" : ""} />
        </button>
      </div>
      {onSort && (
        <div className="mt-1.5 flex items-center gap-1.5">
          <span className="shrink-0 text-xs text-ink-soft">순서</span>
          {SOLD_SORTS.map((s) => (
            <button type="button" key={s.by} className="chip px-2.5 py-0.5 text-xs" data-on={sort === s.by} aria-pressed={sort === s.by} onClick={() => onSort(sort === s.by ? null : s.by)}>
              {s.label}
            </button>
          ))}
        </div>
      )}
      {error ? (
        <p className="mt-1 text-xs text-danger" role="alert">
          {error}
        </p>
      ) : (
        <p className="mt-1 text-xs text-ink-soft">
          {children}
          {fetchedAt ? `${children ? " · " : ""}${relTime(fetchedAt)} 받아옴` : busy ? "빅솔론에서 받아오는 중..." : ""}
        </p>
      )}
    </div>
  );
}

/** 상품 화면 카드 — 오늘 · 최근 7일 · 최근 30일 */
export function SoldCard({ product }: { product: Pick<Product, "id" | "kiosk_code"> }) {
  const { sold, error, busy, reload } = useSold();
  const month = soldOf(sold, product, 30);
  const pace = month ? soldPace(month.qty, 30) : "";
  return (
    <section className="card p-4">
      <div className="mb-2 flex items-center justify-between gap-2">
        <p className="font-cute text-lg">팔린 개수</p>
        <button type="button" className="btn-ghost btn-sm" onClick={reload} disabled={busy}>
          <RefreshCw size={16} className={busy ? "animate-spin" : ""} /> 새로고침
        </button>
      </div>
      {error ? (
        <p className="rounded-2xl bg-danger/10 px-3 py-2 text-sm text-danger" role="alert">
          {error}
        </p>
      ) : !sold ? (
        <p className="py-3 text-center text-sm text-ink-soft">빅솔론에서 받아오는 중...</p>
      ) : !month ? (
        <p className="rounded-2xl bg-cream p-3 text-sm text-ink-soft">
          빅솔론 상품 코드가 없어서 팔린 개수를 찾을 수 없어요. 빅솔론에 올리면 다음부터 보여요.
        </p>
      ) : (
        <>
          {sold.sample && <p className="mb-2 rounded-xl bg-butter-100 px-3 py-1.5 text-xs">체험 모드 샘플이에요</p>}
          <div className="grid grid-cols-3 gap-2 text-center">
            {SOLD_SPANS.map((s) => {
              const c = soldOf(sold, product, s) ?? { qty: 0, amount: 0 };
              return (
                <div key={s} className={`rounded-2xl p-3 ${c.qty > 0 ? "bg-berry-50" : "bg-cream"}`}>
                  <p className="text-xs text-ink-soft">{soldSpanLabel(s)}</p>
                  <p className={`font-cute text-2xl tabular-nums ${c.qty > 0 ? "" : "text-ink-faint"}`}>
                    {num(c.qty)}
                    <span className="ml-0.5 text-sm text-ink-soft">개</span>
                  </p>
                  <p className="text-[11px] tabular-nums text-ink-soft">{won(c.amount)}</p>
                </div>
              );
            })}
          </div>
          <p className="mt-2 text-xs text-ink-soft">
            {pace ? `${pace} · ` : month.qty === 0 ? "최근 30일 동안 안 팔렸어요 · " : ""}
            빅솔론 판매 기준 · {relTime(sold.fetchedAt)} 받아왔어요
          </p>
        </>
      )}
    </section>
  );
}
