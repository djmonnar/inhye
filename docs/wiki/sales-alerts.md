# 매출 알림 (스키마 v15, 2026-12-04)

사용자: “매출 생기면 알람 뜨게 — 아이폰에서 특히”.

## 흐름

1. **Supabase pg_cron**이 10분마다 `GET /api/cron/sales`를 불러요 (`schema.sql`의 `popo-sales-alert`, `pg_net`).
   - 열쇠·앱 주소는 `sales_alert_state.token`/`app_url`에서 읽어서 schema.sql에 비밀이 없어요.
   - Vercel Cron(Hobby)은 하루 1번짜리라 10분 확인이 안 돼서 pg_cron으로. 빅솔론은 10분보다 자주 부르면 WAF로 막아요 → 서버도 8분 안엔 다시 안 불러요.
2. 서버(`src/lib/server/alerts.ts` `pollSales`)가 빅솔론 **오늘 영수증**(`fetchBixolonReceipts`)에서 처음 보는 결제를 골라요(`src/lib/salesAlert.ts` `pickNewSales`).
   - 처음 켤 때(또는 껐다 켤 때)는 지금까지 결제를 ‘본 것’으로만 — 알림이 쏟아지지 않게.
   - 날이 바뀌면 어제 영수증도 한 번 더 봐서 자정 직전 결제를 놓치지 않아요.
   - 취소·반품(VOID/RETURNED, cancelledAt/returnedAt)은 알리지 않아요.
3. 알림: **웹 푸시**(`web-push`, VAPID) → 알림 받는 기기 전부 + (선택) **카톡 ‘나에게 보내기’**.
   - 한 건: `💰 13,000원 결제됐어요` / `소프비 피규어 2개 외 1개 · 카드 · 오후 3:12 · 오늘 152,000원`
   - 여러 건: `💰 새 결제 3건 · 6,000원` / `상품 몇 개 · 오늘 합계`
   - 알림을 누르면 `/sales/receipts`.

## 표 (v15, 둘 다 서버만 — anon/authenticated 권한 없음)

- `push_subscriptions` — 기기 구독(endpoint·p256dh·auth, user_id). 404/410 나면 지워요.
- `sales_alert_state` (한 줄) — enabled, kakao, token(cron 열쇠), app_url, vapid_public/private(처음 켤 때 서버가 만듦 — Vercel 환경변수 없음), day·seen(오늘 본 영수증), baseline_done, last_check_at/last_alert_at/last_error.

## 화면 `/alerts` (더보기 → 매출 알림)

- **아이폰**: iOS 16.4 이상 + 사파리 ‘홈 화면에 추가’한 앱으로 열어야 웹 푸시가 돼요. 화면이 상황을 알아봐요:
  카톡 안 브라우저 → ‘다른 브라우저로 열기’ / 사파리(홈 화면 앱 아님) → 공유 → 홈 화면에 추가 순서 / 알림 거절됨 → 설정 → 알림 / 준비됨 → ‘이 폰에서 알림 받기’.
- 허락 묻기(`Notification.requestPermission`)는 버튼을 누른 그 순간 맨 먼저 — 아이폰은 그래야 물어봐요.
- 관리자: 가게 매출 알림 켜기·끄기, 카톡으로도. 관리자가 ‘이 폰에서 알림 받기’를 누르면 가게 알림도 같이 켜요.
- 테스트 알림, 마지막 확인·알림·오류, 25분 넘게 확인이 없으면 ‘자동 확인이 안 돌았어요’ 안내.
- 서비스 워커 `public/sw.js`: 푸시·알림 누르기만 (캐시 없음 — 배포하면 늘 새 화면).

## 처음 켜기 (사용자)

1. `/setup` → ‘앱에서 바로 실행’ (v15 — pg_cron·pg_net도 이때 켜져요. 2026-12-04 확인: 이 Supabase 프로젝트에 pg_cron 1.6.4 · pg_net 0.20.4 있음, 아직 안 켜짐).
2. 아이폰 사파리로 inhye.vercel.app → 공유 → 홈 화면에 추가 → 홈 화면 아이콘으로 열기 → 더보기 → 매출 알림 → ‘이 폰에서 알림 받기’ → 허용 → 테스트 알림.

## 확인한 것 (2026-12-04)

- `pickNewSales`/`salesAlertText` 시험: 처음 켬(알림 없음), 새 결제 1건, 취소 무시, 여러 건, 날 바뀜(어제 밤 결제).
- PGlite: v14 위에 v15 두 번(pg_cron 없는 DB에선 안내만 내고 통과), 두 표에 anon/authenticated 권한 없음.
- `web-push` 요청 만들기(애플 푸시 주소, VAPID 헤더). 실제 아이폰 도착은 사용자 확인 필요.
- 화면: 아이폰 사파리 → 홈 화면 안내, 카톡 UA → 다른 브라우저 안내, 데스크톱 → 버튼. `/api/cron/sales` 열쇠 없으면 401.

## 궁중수라간 알림과 비교 (2026-12-04, 사용자 요청으로 확인)

- `djmonnar/gjsuragan`은 **Firebase 클라우드 메시징(FCM) 웹 푸시**(`firebase-messaging-compat`, `sw.js`의 `onBackgroundMessage`, 서버 `sendEachForMulticast`, 무효 토큰 끄기). 아이폰은 FCM도 같은 애플 웹 푸시라 **홈 화면 앱 + 허용** 조건이 똑같아요(그쪽 README ‘iPhone 테스트’).
- 포포하우스는 FCM 없이 표준 웹 푸시(VAPID, `web-push`)로 직접 — Firebase 프로젝트를 섞지 않아도 되고 하는 일은 같아요.
- 그쪽의 **‘푸시 토큰 초기화’**(토큰 삭제·서비스 워커 해제·캐시 삭제 → 새로고침 후 다시 켜기)를 따라 `/alerts`에 **‘이 폰 알림 초기화’**(`resetPush`: 구독 끊기·서비스 워커 해제·서버 구독 지우기)를 넣었어요. 포포하우스는 캐시를 안 써서 캐시 삭제는 없어요.

## ✅ 아이폰 확인 (2026-12-04)

사용자: v15 적용 → 홈 화면 앱 → 알림 받기 → **테스트 알림 도착**.

## 포포하우스 vs 궁중수라간 — 차이 요약

| | 포포하우스 | 궁중수라간 |
| --- | --- | --- |
| 보내는 길 | 표준 웹 푸시(VAPID, `web-push`) — 우리 서버(Vercel) → 애플·구글 푸시 | Firebase 클라우드 메시징(FCM) — Functions → FCM → 애플·구글 푸시 |
| 언제 아나 | 빅솔론이 알려 주지 않아서 **10분마다 물어봄**(Supabase pg_cron) → 결제 후 10분 안쪽 | 자기 DB(Firestore)에 생기는 일이라 **생기는 즉시**(허용 시간 밖이면 15분마다 묶어서) |
| 준비 | 열쇠를 서버가 만들어 표에 — 콘솔 설정 없음, SDK 없음 | Firebase 프로젝트·콘솔 웹 푸시 인증서·Firebase SDK |
| 아이폰 | iOS 16.4+ 홈 화면 앱 (같음) | 같음 |

빠르기 차이는 FCM/웹 푸시 차이가 아니라 **결제 소식이 어디서 오느냐** 차이 — 빅솔론이 웹훅(결제 즉시 알려 주기)을 주면 포포하우스도 즉시 보낼 수 있어요.

