"use client";

import { BellRing, MoonStar, Share, SquarePlus } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { useAuth, useToast } from "@/components/providers";
import { Loading, PageHeader, Toggle } from "@/components/ui";
import { CLOSING_HOURS, closingHourLabel } from "@/lib/closing";
import { dayLabel, kstTime, timeLabel } from "@/lib/day";
import { relTime } from "@/lib/format";
import { currentSubscription, deviceName, isIOS, pushSupport, resetPush, subscribePush, unsubscribePush, type PushSupport } from "@/lib/push";
import { useAlertStatus, useRefresh } from "@/lib/queries";
import { store } from "@/lib/store";
import type { ClosingSent } from "@/lib/types";

/** pg_cron은 10분마다 — 25분 넘게 확인이 없으면 멈춘 걸로 봐요 */
const STALE_MS = 25 * 60_000;

/** 카톡은 ‘카카오톡 연결’을 누른 그 카카오 계정의 나와의 채팅으로만 가요 — 다른 폰이면 안 보여요 */
function KakaoHint() {
  return (
    <>
      카톡에 안 보이면 다른 카카오 계정으로 연결돼 있는 거예요. 이 폰에서 받으려면{" "}
      <Link href="/orders" className="font-semibold underline">
        주문 화면
      </Link>{" "}
      → 카카오톡 알림 → ‘다시 연결’을 눌러 주세요.
    </>
  );
}

export default function AlertsPage() {
  const toast = useToast();
  const refresh = useRefresh();
  const { user } = useAuth();
  const isAdmin = user?.role === "admin";
  const { data: st, isLoading, error, dataUpdatedAt } = useAlertStatus();
  const [support, setSupport] = useState<PushSupport | null>(null);
  const [subscribed, setSubscribed] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  /** ‘지금 보내 보기’ 결과 — 어디로 갔는지와 보낸 글 (토스트는 금방 사라져서 화면에 남겨요) */
  const [sent, setSent] = useState<ClosingSent | null>(null);
  /** 테스트 알림의 카톡 결과 — ok면 보냄, 아니면 못 보낸 까닭 */
  const [kakaoTest, setKakaoTest] = useState<{ ok: boolean; note?: string } | null>(null);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- 기기 기능은 화면이 뜬 뒤에만 알 수 있어요
    setSupport(pushSupport());
    void currentSubscription()
      .then((s) => setSubscribed(Boolean(s)))
      .catch(() => setSubscribed(false));
  }, []);

  if (isLoading || support === null) return <Loading />;

  async function turnOn() {
    if (!st?.vapidPublicKey) return;
    setBusy(true);
    try {
      // 아이폰은 누른 그 순간 바로 허락을 물어야 해서 맨 먼저 불러요
      const sub = await subscribePush(st.vapidPublicKey);
      await store().savePushSubscription(sub, deviceName());
      if (isAdmin && !st.enabled) await store().setSalesAlerts({ enabled: true });
      setSubscribed(true);
      await refresh("alerts");
      toast("이 폰으로 매출 알림을 받아요! ‘테스트 알림’으로 확인해 보세요", "wow");
    } catch (e) {
      setSupport(pushSupport());
      toast(e instanceof Error ? e.message : "알림을 켜지 못했어요", "sad");
    } finally {
      setBusy(false);
    }
  }

  async function turnOff() {
    setBusy(true);
    try {
      const endpoint = await unsubscribePush();
      if (endpoint) await store().removePushSubscription(endpoint);
      setSubscribed(false);
      await refresh("alerts");
      toast("이 폰 알림을 껐어요", "wink");
    } finally {
      setBusy(false);
    }
  }

  async function reset() {
    setBusy(true);
    try {
      const endpoint = await resetPush();
      if (endpoint) await store().removePushSubscription(endpoint).catch(() => {});
      setSubscribed(false);
      await refresh("alerts");
      toast("초기화했어요. 앱을 완전히 닫았다 다시 열고 ‘이 폰에서 알림 받기’를 눌러 주세요", "wink");
    } finally {
      setBusy(false);
    }
  }

  async function test() {
    setBusy(true);
    try {
      const r = await store().testPush();
      setKakaoTest(r.kakao === undefined ? null : { ok: r.kakao, note: r.kakaoError });
      if (r.sent) toast(`테스트 알림을 ${r.sent}대에 보냈어요${r.kakao ? " (카톡도)" : ""}`, "wow");
      else if (r.kakao) toast("카톡으로 테스트 알림을 보냈어요", "wow");
      else toast("보낼 기기가 없어요. 먼저 ‘이 폰에서 알림 받기’를 눌러 주세요", "sad");
    } catch (e) {
      toast(e instanceof Error ? e.message : "테스트 알림을 보내지 못했어요", "sad");
    } finally {
      setBusy(false);
    }
  }

  async function setShop(patch: { enabled?: boolean; kakao?: boolean; closing?: boolean; closingHour?: number }) {
    try {
      await store().setSalesAlerts(patch);
      await refresh("alerts");
    } catch (e) {
      toast(e instanceof Error ? e.message : "바꾸지 못했어요", "sad");
    }
  }

  async function closingNow() {
    setBusy(true);
    try {
      const r = await store().sendClosingNow();
      setSent(r);
      toast(r.via !== "kakao" ? "카톡 대신 이 폰 알림으로 보냈어요" : r.pushed > 0 ? "카톡과 폰 알림으로 보냈어요!" : "카톡 ‘나와의 채팅’으로 보냈어요!", r.via === "kakao" ? "wow" : "wink");
      await refresh("alerts");
    } catch (e) {
      toast(e instanceof Error ? e.message : "마감 요약을 보내지 못했어요", "sad");
    } finally {
      setBusy(false);
    }
  }

  const notReady = error instanceof Error ? error.message : st && !st.ready ? (st.message ?? "아직 쓸 수 없어요") : null;
  // 상태를 받아 온 시각 기준으로 (1분마다 새로 받아요)
  const stale = st?.enabled && (!st.lastCheckAt || dataUpdatedAt - new Date(st.lastCheckAt).getTime() > STALE_MS);

  return (
    <div>
      <PageHeader back title="매출 알림" sub="결제가 생기면 폰으로 알려 드려요" />
      <div className="space-y-4">
        {notReady && <p className="rounded-2xl bg-butter-100 p-3 text-sm text-butter-700">{notReady}</p>}

        {/* 이 기기 */}
        <section className="card space-y-3 p-4">
          <p className="flex items-center gap-1.5 font-cute text-lg">
            <BellRing size={18} className="text-berry-500" /> 이 폰에서 알림 받기
          </p>
          {support === "in-app" ? (
            <p className="rounded-2xl bg-butter-100 p-3 text-sm text-butter-700">
              지금 <b>카톡 안 화면</b>이라 알림을 못 받아요. 오른쪽 아래(또는 위) <b>⋯ → ‘다른 브라우저로 열기’</b>로 사파리에서 열어 주세요.
            </p>
          ) : support === "ios-browser" ? (
            <div className="space-y-2 rounded-2xl bg-cream p-3 text-sm">
              <p className="font-semibold">아이폰은 ‘홈 화면 앱’으로 열어야 알림이 와요 (한 번만)</p>
              <ol className="list-decimal space-y-1.5 pl-5 text-ink-soft">
                <li>
                  사파리 아래쪽 <Share size={14} className="inline -mt-0.5" /> <b>공유</b> 버튼
                </li>
                <li>
                  <SquarePlus size={14} className="inline -mt-0.5" /> <b>홈 화면에 추가</b> → 추가
                </li>
                <li>
                  홈 화면의 <b>포포하우스</b> 아이콘으로 열고 → 더보기 → <b>매출 알림</b> → ‘이 폰에서 알림 받기’
                </li>
              </ol>
              <p className="text-xs text-ink-faint">iOS 16.4 이상이 필요해요 (설정 → 일반 → 정보 → iOS 버전).</p>
            </div>
          ) : support === "unsupported" ? (
            <p className="rounded-2xl bg-butter-100 p-3 text-sm text-butter-700">
              이 브라우저는 알림을 못 받아요. {isIOS() ? "iOS를 16.4 이상으로 업데이트해 주세요." : "안드로이드는 크롬, PC는 크롬·엣지에서 돼요."}
            </p>
          ) : support === "denied" ? (
            <p className="rounded-2xl bg-butter-100 p-3 text-sm text-butter-700">
              알림이 꺼져 있어요. {isIOS() ? "아이폰 설정 → 알림 → 포포하우스 → ‘알림 허용’을 켜 주세요." : "주소창 왼쪽 자물쇠 → 알림 → 허용으로 바꿔 주세요."}
            </p>
          ) : subscribed ? (
            <>
              <p className="rounded-2xl bg-matcha-100 p-3 text-sm text-matcha-700">✓ 이 폰은 매출 알림을 받아요</p>
              <div className="grid grid-cols-2 gap-2">
                <button type="button" className="btn-soft" disabled={busy} onClick={() => void test()}>
                  테스트 알림
                </button>
                <button type="button" className="btn-ghost" disabled={busy} onClick={() => void turnOff()}>
                  이 폰 알림 끄기
                </button>
              </div>
            </>
          ) : (
            <button type="button" className="btn-primary w-full text-lg" disabled={busy || !st?.vapidPublicKey} onClick={() => void turnOn()}>
              <BellRing size={20} /> 이 폰에서 알림 받기
            </button>
          )}
          {st?.ready && (
            <p className="text-xs text-ink-soft">
              알림 받는 기기: 내 {st.myDevices}대 · 가게 전체 {st.allDevices}대
            </p>
          )}
          {support === "ok" && (
            <button type="button" className="btn-ghost btn-sm w-full text-xs text-ink-faint" disabled={busy} onClick={() => void reset()}>
              테스트 알림이 안 오면: 이 폰 알림 초기화
            </button>
          )}
        </section>

        {/* 가게 전체 */}
        {st?.ready && (
          <section className="card space-y-2 p-4">
            <p className="font-cute text-lg">가게 매출 알림</p>
            {isAdmin ? (
              <div className="divide-y-2 divide-dashed divide-line rounded-2xl bg-white">
                <Toggle checked={st.enabled} onChange={(v) => void setShop({ enabled: v })} label="매출 알림 켜기" desc="10분마다 빅솔론을 확인해서 새 결제를 알려요" />
                <Toggle
                  checked={st.kakao}
                  onChange={(v) => void setShop({ kakao: v })}
                  label="카톡 ‘나에게 보내기’로도"
                  desc={st.kakaoConnected ? "홈 화면 앱이 없어도 카톡으로 받아요" : "주문 화면에서 카카오톡을 먼저 연결해 주세요"}
                />
              </div>
            ) : (
              <p className="text-sm text-ink-soft">{st.enabled ? "켜져 있어요" : "꺼져 있어요 — 관리자가 켤 수 있어요"}</p>
            )}
            <ul className="space-y-1 text-xs text-ink-soft">
              <li>마지막 확인: {st.lastCheckAt ? relTime(st.lastCheckAt) : "아직 없어요"}</li>
              <li>마지막 알림: {st.lastAlertAt ? relTime(st.lastAlertAt) : "아직 없어요"}</li>
              {!st.bixolon && <li className="text-danger">빅솔론 매장키(BIXOLON_API_KEY)가 없어서 매출을 확인할 수 없어요.</li>}
              {st.lastError && <li className="text-danger">최근 오류: {st.lastError}</li>}
              {kakaoTest &&
                (kakaoTest.ok ? (
                  <li className="text-matcha-700">
                    ✓ 테스트 카톡을 ‘나와의 채팅’으로 보냈어요. <KakaoHint />
                  </li>
                ) : (
                  <li className="text-danger">테스트 카톡은 못 보냈어요 — {kakaoTest.note ?? "카카오톡 연결을 확인해 주세요."}</li>
                ))}
              {stale && st.bixolon && (
                <li className="text-danger">
                  자동 확인이 아직 안 돌았어요. 켠 직후라면 10분만 기다려 주세요. 계속 그러면 설정 화면(/setup)에서 ‘앱에서 바로 실행’을 한 번 더 눌러 주세요.
                </li>
              )}
            </ul>
          </section>
        )}

        {/* 하루 마감 요약 */}
        {st?.ready && st.closing !== undefined && (
          <section className="card space-y-2 p-4">
            <p className="flex items-center gap-1.5 font-cute text-lg">
              <MoonStar size={18} className="text-berry-500" /> 하루 마감 요약
            </p>
            {!st.closing ? (
              <p className="rounded-2xl bg-butter-100 p-3 text-sm text-butter-700">
                DB 업데이트가 필요해요. 설정 화면(/setup)에서 <b>‘앱에서 바로 실행’</b>을 한 번 눌러 주세요.
              </p>
            ) : isAdmin ? (
              <>
                <div className="divide-y-2 divide-dashed divide-line rounded-2xl bg-white">
                  <Toggle
                    checked={st.closing.on}
                    onChange={(v) => void setShop({ closing: v })}
                    label="마감 요약 받기"
                    desc={st.kakaoConnected ? "하루 매출 · 많이 팔린 것 · 내일 주문을 카톡 한 통 + 폰 알림으로" : "하루 매출 · 많이 팔린 것 · 내일 주문을 폰 알림 한 번으로"}
                  />
                </div>
                <label className="flex items-center justify-between gap-2 rounded-2xl bg-cream px-3 py-2 text-sm">
                  <span className="font-semibold">보내는 시각</span>
                  <select
                    className="rounded-xl border-2 border-line bg-white px-2 py-1 font-semibold"
                    value={st.closing.hour}
                    onChange={(e) => void setShop({ closingHour: Number(e.target.value) })}
                  >
                    {(CLOSING_HOURS as readonly number[]).includes(st.closing.hour) ? null : <option value={st.closing.hour}>{closingHourLabel(st.closing.hour)}</option>}
                    {CLOSING_HOURS.map((h) => (
                      <option key={h} value={h}>
                        {closingHourLabel(h)}
                      </option>
                    ))}
                  </select>
                </label>
                <button type="button" className="btn-soft w-full" disabled={busy || !st.bixolon} onClick={() => void closingNow()}>
                  지금 보내 보기
                </button>
                {sent && (
                  <div className="space-y-1.5 rounded-2xl bg-cream p-3 text-sm">
                    {sent.via === "kakao" ? (
                      <p className="font-semibold text-matcha-700">✓ 카톡 ‘나와의 채팅’{sent.pushed > 0 ? " + 폰 알림" : ""}으로 보냈어요</p>
                    ) : (
                      <p className="font-semibold text-butter-700">{sent.note ?? "카카오톡이 연결돼 있지 않아서 이 폰 알림으로 보냈어요"}</p>
                    )}
                    <p className="whitespace-pre-line">{sent.text}</p>
                    {sent.via === "kakao" && (
                      <p className="text-xs text-ink-soft">
                        {sent.pushed > 0
                          ? "카톡은 알림 없이 ‘나와의 채팅’에 쌓여서, 폰 알림을 같이 울려요. "
                          : "카톡 ‘나에게 보내기’는 알림이 안 떠요. 위에서 ‘이 폰에서 알림 받기’를 켜 두면 폰도 같이 울려요. "}
                        <KakaoHint />
                      </p>
                    )}
                  </div>
                )}
              </>
            ) : (
              <p className="text-sm text-ink-soft">
                {st.closing.on ? `매일 ${closingHourLabel(st.closing.hour).replace(/ \(.*\)$/, "")}에 사장님께 보내요` : "꺼져 있어요 — 관리자가 켤 수 있어요"}
              </p>
            )}
            {st.closing && (
              <ul className="space-y-1 text-xs text-ink-soft">
                {st.closing.lastAt && st.closing.lastDay && (
                  <li>
                    마지막으로 보낸 요약: {dayLabel(st.closing.lastDay)} 마감 · {timeLabel(kstTime(st.closing.lastAt))}에 보냄 ({relTime(st.closing.lastAt)})
                  </li>
                )}
                {st.closing.lastError && <li className="text-danger">{st.closing.lastError}</li>}
                {isAdmin && !st.kakaoConnected && <li>주문 화면에서 카카오톡을 연결하면 카톡으로도 와요.</li>}
                {isAdmin && st.kakaoConnected && (
                  <li>
                    카톡은 알림 없이 ‘나와의 채팅’에 조용히 쌓여요. 그래서 폰 알림도 같이 울려요
                    {st.allDevices > 0 ? " — 글 전체는 카톡에 있어요." : " — 지금은 알림 받는 폰이 없으니 위에서 ‘이 폰에서 알림 받기’를 켜 주세요."}
                  </li>
                )}
              </ul>
            )}
          </section>
        )}

        <section className="card space-y-1.5 p-4 text-sm text-ink-soft">
          <p className="font-cute text-[15px] text-ink">알아 두기</p>
          <p>· 빅솔론은 10분보다 자주 물어보면 막아서, 결제 후 <b>10분 안쪽</b>에 알림이 와요.</p>
          <p>· 처음 켠 그때까지의 결제는 알리지 않고, 그 뒤 새 결제부터 알려요.</p>
          <p>· <b>결제 취소·반품</b>도 알려요 (최근 7일 결제분까지, 하루 한 번은 지난 날도 살펴봐요).</p>
          <p>
            · 매출 화면에서 <b>자동으로 재고 빼기</b>를 켜 두면, 팔려서 재고가 <b>임박·품절</b>로 넘어간 상품도 알려요. 누르면 발주 목록이 열려요.
          </p>
          <p>· 결제·취소 알림을 누르면 매출 영수증 화면이 열려요.</p>
          <p>
            · <b>하루 마감 요약</b>은 매출 알림을 꺼 둬도 받을 수 있어요. 품절·임박 줄은 <b>자동으로 재고 빼기</b>를 켰을 때만 나와요.
          </p>
        </section>
      </div>
    </div>
  );
}
