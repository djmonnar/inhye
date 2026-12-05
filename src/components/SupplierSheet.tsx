"use client";

import { useState } from "react";
import { siteNameFromUrl } from "@/lib/format";
import { useRefresh, useSuppliers } from "@/lib/queries";
import { store } from "@/lib/store";
import { KIND_LABEL, kindChoices } from "@/lib/supplierKind";
import type { Supplier, SupplierInput, SupplierKind } from "@/lib/types";
import { useToast } from "./providers";
import { Field, Segmented, Sheet, Toggle } from "./ui";

export { KIND_LABEL };

export const KIND_STYLE: Record<SupplierKind, string> = {
  online: "bg-soda-100 text-soda-700",
  band: "bg-matcha-100 text-matcha-700",
  namdo: "bg-berry-100 text-berry-700",
  offline: "bg-butter-100 text-butter-700",
  etc: "bg-cream text-ink-soft",
  wholesale: "bg-cream text-ink-soft",
};

export function emptySupplier(partial: Partial<SupplierInput> = {}): SupplierInput {
  return {
    name: "",
    kind: "online",
    website: null,
    contact: null,
    phone: null,
    order_note: null,
    memo: null,
    favorite: false,
    ...partial,
  };
}

export function SupplierSheet({
  open,
  onClose,
  supplier,
  initial,
  onSaved,
}: {
  open: boolean;
  onClose: () => void;
  supplier?: Supplier;
  initial?: Partial<SupplierInput>;
  onSaved?: (s: Supplier) => void;
}) {
  return (
    <Sheet open={open} onClose={onClose} title={supplier ? "구매처 수정" : "새 구매처"}>
      {open && (
        <SupplierForm
          supplier={supplier}
          initial={initial}
          onSaved={(s) => {
            onSaved?.(s);
            onClose();
          }}
        />
      )}
    </Sheet>
  );
}

function SupplierForm({
  supplier,
  initial,
  onSaved,
}: {
  supplier?: Supplier;
  initial?: Partial<SupplierInput>;
  onSaved: (s: Supplier) => void;
}) {
  const toast = useToast();
  const refresh = useRefresh();
  const [f, setF] = useState<SupplierInput>(() => {
    if (!supplier) return emptySupplier(initial);
    const { id: _id, created_at: _c, updated_at: _u, ...rest } = supplier;
    return rest;
  });
  const [busy, setBusy] = useState(false);
  const { data: suppliers = [] } = useSuppliers();
  const set = <K extends keyof SupplierInput>(k: K, v: SupplierInput[K]) => setF((p) => ({ ...p, [k]: v }));
  const text = (v: string) => (v.trim() ? v.trim() : null);
  // 이름을 안 적으면 구분 이름 그대로 (남도마켓처럼 따로 적을 게 없는 곳 — 2026-12-06)
  const autoName = f.kind === "wholesale" ? "도매" : KIND_LABEL[f.kind];

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const name = f.name.trim() || autoName;
    // 이름 없이 넘겼는데 같은 이름 구매처가 이미 있으면 새로 만들지 않고 그걸 써요
    const same = !supplier && !f.name.trim() ? suppliers.find((s) => s.name.trim() === name) : undefined;
    if (same) {
      toast(`‘${same.name}’ 구매처로 연결했어요`, "wink");
      onSaved(same);
      return;
    }
    setBusy(true);
    try {
      const saved = await store().saveSupplier({ ...f, name }, supplier?.id);
      await refresh("suppliers");
      toast(supplier ? "수정했어요" : "구매처를 추가했어요", "wow");
      onSaved(saved);
    } catch (err) {
      toast(err instanceof Error ? err.message : "저장하지 못했어요", "sad");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="space-y-4">
      <Segmented<SupplierKind>
        value={f.kind}
        onChange={(v) => set("kind", v)}
        options={kindChoices(supplier?.kind).map((k) => ({ value: k, label: KIND_LABEL[k] }))}
      />
      {!supplier && !f.name.trim() && (
        <button type="submit" className="btn-soft w-full" disabled={busy}>
          더 안 적고 ‘{autoName}’로 바로 저장
        </button>
      )}
      <Field label="이름" hint={`안 적어도 돼요 — 비워 두면 ‘${autoName}’로 저장해요`}>
        {(id) => (
          <input
            id={id}
            className="input"
            placeholder={f.kind === "namdo" || f.kind === "band" ? `비워 두면 ‘${autoName}’` : "예: 도매꾹, 남대문 OO상가"}
            value={f.name}
            onChange={(e) => set("name", e.target.value)}
          />
        )}
      </Field>
      <Field label="사이트 주소" hint="주소를 붙여넣으면 이름을 자동으로 채워드려요">
        {(id) => (
          <input
            id={id}
            className="input"
            inputMode="url"
            placeholder="https://"
            value={f.website ?? ""}
            onChange={(e) => {
              const v = e.target.value;
              set("website", text(v));
              if (!f.name.trim()) {
                const guess = siteNameFromUrl(v);
                if (guess) set("name", guess);
              }
            }}
          />
        )}
      </Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label="담당자 / 카톡ID">
          {(id) => (
            <input id={id} className="input" value={f.contact ?? ""} onChange={(e) => set("contact", text(e.target.value))} />
          )}
        </Field>
        <Field label="전화번호">
          {(id) => (
            <input
              id={id}
              className="input"
              inputMode="tel"
              value={f.phone ?? ""}
              onChange={(e) => set("phone", text(e.target.value))}
            />
          )}
        </Field>
      </div>
      <Field label="주문 조건" hint="최소 주문금액, 배송비, 배송 기간 등">
        {(id) => (
          <input
            id={id}
            className="input"
            placeholder="예: 3만원 이상 무료배송 · 2일 소요"
            value={f.order_note ?? ""}
            onChange={(e) => set("order_note", text(e.target.value))}
          />
        )}
      </Field>
      <Field label="메모">
        {(id) => (
          <textarea
            id={id}
            className="input min-h-20"
            placeholder="예: 매장 위치, 영업시간, 결제 방법"
            value={f.memo ?? ""}
            onChange={(e) => set("memo", text(e.target.value))}
          />
        )}
      </Field>
      <Toggle checked={f.favorite} onChange={(v) => set("favorite", v)} label="⭐ 자주 쓰는 곳" />
      <button type="submit" className="btn-primary w-full" disabled={busy}>
        {busy ? "저장 중..." : "저장하기"}
      </button>
    </form>
  );
}
