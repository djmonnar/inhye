"use client";

import { Check, CloudUpload, RefreshCw } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { IS_DEMO } from "@/lib/config";
import { needsKioskSync } from "@/lib/format";
import { usePosStatus, useRefresh } from "@/lib/queries";
import { store } from "@/lib/store";
import type { Product } from "@/lib/types";
import { KioskUploadSheet } from "./KioskUpload";
import { useAuth } from "./providers";

/** 상품을 저장하면서 “이 상품을 빅솔론에 올려 줘”라고 남기는 표시 (이 탭에서만) */
const KEY = "popo.kioskPush";

export function askKioskPush(productId: string) {
  try {
    sessionStorage.setItem(KEY, productId);
  } catch {
    /* 저장소를 못 쓰면 상품 화면의 ‘빅솔론에 올리기’를 누르면 돼요 */
  }
}

function takeKioskPush(productId: string): boolean {
  try {
    if (sessionStorage.getItem(KEY) !== productId) return false;
    sessionStorage.removeItem(KEY);
    return true;
  } catch {
    return false;
  }
}

type Phase = { kind: "idle" } | { kind: "busy" } | { kind: "done"; text: string; notes: string[] } | { kind: "fail"; why: string };

/**
 * 상품 화면의 ‘빅솔론에 올리기’ (2026-12-06 사장님 결정: “상품 등록에서 바로 되게”).
 * 상품을 저장하면서 넘어오면 스스로 올리기 시작하고, 올리는 중·됐어요·안 된 까닭을 여기 그대로 보여 줘요.
 * 서버가 하는 확인(빅솔론이 읽은 값 · 올린 뒤 다시 받기)은 엑셀 화면에서 올릴 때와 같아요.
 */
export function KioskPush({ product }: { product: Product }) {
  const { user } = useAuth();
  const { data: pos } = usePosStatus();
  const refresh = useRefresh();
  const [phase, setPhase] = useState<Phase>({ kind: "idle" });
  // ‘미리 확인하고 올리기’ — 엑셀 화면으로 가지 않고 이 화면에서 창으로 (2026-12-08)
  const [previewOpen, setPreviewOpen] = useState(false);
  const id = product.id;
  const sheet = (
    <KioskUploadSheet
      open={previewOpen}
      onClose={() => {
        setPreviewOpen(false);
        setPhase({ kind: "idle" });
      }}
      focus={{ id, name: product.name }}
    />
  );

  const push = useCallback(async () => {
    setPhase({ kind: "busy" });
    try {
      const r = await store().kioskUploadOne(id);
      await refresh("products", "pos");
      if (r.failed.length) setPhase({ kind: "fail", why: r.failed[0].why });
      else if (r.verified || r.same) {
        const text = r.created ? "빅솔론에 새 상품으로 등록했어요" : r.same ? "빅솔론 값과 같아서 반영 완료로 바꿨어요" : "빅솔론에 반영했어요";
        const photo = !r.photo
          ? []
          : r.photo.ok
            ? ["사진도 같이 올렸어요."]
            : [`사진은 못 올렸어요 (${r.photo.why ?? "까닭을 몰라요"}). ‘엑셀 · 빅솔론’의 ‘앱 사진을 빅솔론에 올리기’로 다시 할 수 있어요.`];
        setPhase({ kind: "done", text: r.demo ? `${text} (체험 모드 — 예시예요)` : text, notes: [...photo, ...r.warnings] });
      } else setPhase({ kind: "fail", why: r.warnings[0] ?? "빅솔론에서 확인하지 못했어요." });
    } catch (e) {
      await refresh("products", "pos");
      setPhase({ kind: "fail", why: e instanceof Error ? e.message : "빅솔론에 올리지 못했어요." });
    }
  }, [id, refresh]);

  // 저장하면서 넘어왔으면 바로 올려요 (표시는 한 번만 읽고 지워요)
  useEffect(() => {
    if (!takeKioskPush(id)) return;
    const t = setTimeout(() => void push(), 0);
    return () => clearTimeout(t);
  }, [id, push]);

  const dirty = needsKioskSync(product);
  // 창(미리 보기)은 늘 같은 자리에 — 창에서 올려 ‘반영 완료’가 돼도 창과 결과가 그대로 있게
  const card = (() => {
    if (phase.kind === "idle" && !dirty) return null;

    if (phase.kind === "busy")
      return (
        <div className="flex items-center gap-2 rounded-2xl bg-soda-100 p-3 text-sm text-soda-700" role="status">
          <RefreshCw size={16} className="shrink-0 animate-spin" />
          <span>
            <b>빅솔론에 올리는 중이에요</b> — 10초쯤 걸려요. 다른 화면으로 가도 돼요.
          </span>
        </div>
      );

    if (phase.kind === "done")
      return (
        <div className="rounded-2xl bg-matcha-100 p-3 text-sm text-matcha-700" role="status">
          <p className="flex items-center gap-1.5 font-semibold">
            <Check size={16} className="shrink-0" /> {phase.text}
          </p>
          <p className="mt-0.5 text-xs">키오스크에서 바로 팔 수 있어요.</p>
          {phase.notes.map((n) => (
            <p key={n} className="mt-1 text-xs">
              · {n}
            </p>
          ))}
        </div>
      );

    const canPush = user?.role === "admin" && (IS_DEMO || Boolean(pos?.goodsLogin));

    if (phase.kind === "fail")
      return (
        <div className="rounded-2xl bg-danger/10 p-3 text-sm text-danger" role="alert">
          <p className="font-semibold">빅솔론에는 아직 못 올렸어요 (앱에는 저장됐어요)</p>
          <p className="mt-0.5 text-xs">{phase.why}</p>
          <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-2">
            <button type="button" className="btn-soft btn-sm" onClick={() => void push()}>
              <CloudUpload size={16} /> 다시 올리기
            </button>
            <button type="button" className="text-xs font-semibold underline" onClick={() => setPreviewOpen(true)}>
              미리 보고 올리기
            </button>
          </div>
        </div>
      );

    // 아직 빅솔론에 안 올라간 상품
    return (
      <div className="rounded-2xl bg-soda-100 p-3 text-sm text-soda-700">
        <p className="font-semibold">빅솔론에 아직 안 올라갔어요</p>
        {canPush ? (
          <>
            <p className="mt-0.5 text-xs">올려야 키오스크에서 이 값으로 팔려요.</p>
            <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-2">
              <button type="button" className="btn-primary btn-sm" onClick={() => void push()}>
                <CloudUpload size={16} /> 빅솔론에 올리기
              </button>
              <button type="button" className="text-xs font-semibold underline" onClick={() => setPreviewOpen(true)}>
                미리 보고 올리기
              </button>
            </div>
            </>
        ) : (
          <p className="mt-0.5 text-xs">
            {user?.role === "admin" ? (
              <>
                <Link href="/excel" className="font-semibold underline">
                  엑셀 · 빅솔론
                </Link>
                에서 대량등록 엑셀로 올려 주세요.
              </>
            ) : (
              "관리자가 올리면 키오스크에서 팔려요."
            )}
          </p>
        )}
      </div>
    );
  })();

  return (
    <>
      {card}
      {sheet}
    </>
  );
}
