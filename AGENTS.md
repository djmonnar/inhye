# AGENTS.md — 포포하우스 프로젝트 안내 (Codex · Claude 공통)

이 파일은 코딩 에이전트(Codex, Claude Code 등)가 이 저장소에서 일을 시작할 때 먼저 읽는 안내서예요.
자세한 내용은 [`docs/wiki/`](docs/wiki/README.md)에 있어요. 새로 알게 된 사실·결정은 **반드시 위키에 적고** 이 파일도 갱신해 주세요.

## 1. 무엇을 만드나

- **포포하우스**: 무인 소품샵(사장님 1명 + 직원 가능)의 상품·구매처·재고·라벨·매출 관리 웹앱 (PWA, 폰 우선).
- 사장님이 가장 힘들어하는 것: *“이 소품 어디서 샀더라?”* → 상품마다 구매처·재구매 링크를 붙이고, 바코드만 찍으면 다시 주문할 수 있게.
- 매장 장비: **빅솔론 키오스크/매장솔루션(ASP)** — 상품 등록은 빅솔론 대량작업 엑셀, **히엘페이** 카드 결제, **Xprinter XP-T4501B** 바코드 라벨 프린터(USB 전용), 노트북 1대.
- 화면 문구는 **한국어 해요체**, 귀엽고 짧게. 마스코트 **‘포포’**는 이 앱용으로 새로 그린 캐릭터(`src/components/Mascot.tsx`). **치이카와 등 저작권 캐릭터 이미지는 절대 쓰지 않아요.**

## 2. 기술 스택 · 명령어

Next.js 16 (App Router, Turbopack) · React 19 · TypeScript 6 · Tailwind CSS 4 · Supabase (Auth, Postgres RLS, Storage) · TanStack Query · ZXing · JsBarcode · ExcelJS · OpenAI(서버 전용)

```bash
npm install
npm run dev          # 환경변수 없으면 '체험 모드'(IndexedDB, 이 기기만)
npm run typecheck    # tsc --noEmit
npm run lint         # eslint (Next 16엔 next lint 없음)
npm run build
```

커밋 전에 `typecheck`, `lint`, `build`를 꼭 통과시키세요.

## 3. 코드 지도

```
src/app/(app)/        로그인 후 화면: 홈, products(+view·edit — 상세·고치기는 `?id=`), costs(원가표), alerts(매출 알림), scan, reorder, suppliers, excel, labels,
                      print-station, sales(+receipts, settle=A/B 정산), orders, report, members, guide, history, more, kakao-bot(챗봇 연결), cctv(매장 CCTV, 관리자)
src/app/login, setup  로그인(자동 로그인) / 처음 설정(SQL 안내, 관리자 계정)
src/app/api/          alerts(+subscribe, test — 매출 알림, closing — 하루 마감 요약 ‘지금 보내 보기’), cron/sales(pg_cron이 10분마다 — 새 결제·취소 알림 + 재고 자동 차감 + 하루 마감 요약), setup/admin, setup/schema(DB에 schema.sql 바로 적용), members, pos/status, pos/sync, pos/live(빅솔론 하루치 바로 보기, 저장 없음), pos/receipts(영수증별, 저장 없음), pos/settle(기간 상품별+분류명, 정산의 A/B 쪽, 최대 31일 — 꽃다발 주문은 store.settleOrders), pos/sold(상품마다 팔린 개수 — 오늘·7일·30일, 저장 없음, 10분에 한 번), orders/chat(주문 비서), pos/goods(빅솔론 상품 맞추기 ‘지금 맞추기’, 관리자), pos/upload(빅솔론에 바로 올리기 — 미리 확인·올리기·사진·상품 하나 바로(`mode: one`), 관리자가 누를 때만), pos/auto(재고 자동 차감 켜기·끄기, 관리자), cron/goods(빅솔론 상품 매일 자동 맞추기 — Vercel 예약, cron/sales도 하루 한 번 같이 부름), logen/{status,register,slips,check}(로젠택배 — 궁중수라간 서버 logenRelay 경유), kakao/{status,connect,callback,test}, kakao/skill(카카오 챗봇 스킬 서버), kakao/bot(챗봇 연결 코드·연결 관리), cron/orders(매일 알림), ai/{product,link,promo,report}
src/components/       ui.tsx(공용 UI), OrderChat(주문 비서 — 주문 화면·홈 떠 있는 버튼 공용), WhenPicker(날짜·시간 버튼), DayNav, ProductForm, BarcodeScanner, StockSheet, SupplierSheet,
                      SourcePrices(상품 화면 ‘거래처별 가격’ + 가격 기록 시트), labels.tsx(라벨 공용), LabelDesigner(라벨 글꼴·글자 크기 편집 + 미리보기), BarcodeMaker(상품 없이 바코드만 만들기 + 만든 바코드 찾기 — 라벨 화면), PrintStations(인쇄 노트북 고르기·켜져 있는지), KioskUpload(‘빅솔론에 바로 올리기’ — 엑셀 화면 카드 `KioskUpload` + 상품 탭 창 `KioskUploadSheet`(열자마자 미리 확인 → 고른 것만 올리기), 둘 다 `KioskUploadFlow`), KioskPush(상품 화면 ‘빅솔론에 올리기’ — 상품을 저장하면 스스로 올리고 결과·까닭을 보여 줌), CctvPreview(홈 작은 CCTV — 2초 한 장·1분 멈춤), Sold(상품마다 팔린 개수 — `useSold`·기간 줄·상품 화면 카드), SendLabelSheet, AiFillSheet, PromoSheet, Mascot
src/lib/store/        데이터 계층 인터페이스(types.ts) + supabase-store.ts + demo-store.ts
src/lib/server/       서버 전용: admin.ts(서비스 키, 권한), schema.ts(pg로 schema.sql 적용), orders.ts(주문 비서·알림 글), kakao.ts(나에게 보내기), logen.ts(로젠 Open API — 주문등록·송장번호, 중계/직접·시험 모드), pos.ts, bixolon.ts(매출 외부 API), bixolon-admin.ts(관리자 사이트 로그인 → 상품 엑셀·목록·사진), goods-sync.ts(상품 엑셀 → 앱에 맞추기, 하루 한 번), goods-photos.ts(빅솔론 상품 사진 하루 100장 — 같은 로그인), kiosk-printer.ts(프린터 상태 읽기 — 같은 로그인에 한 번), sold.ts(팔린 개수 받기 — 빅솔론 10분에 한 번·많아야 3번), kiosk-upload.ts(빅솔론에 올리기 — 엑셀 읽기→저장→다시 받아 확인, 사진 올리기), openai.ts, ai-*.ts, fetch-page.ts
                      kakao-bot/: bot.ts(챗봇 말 해석·대화 흐름·주문 — DB 없이 시험 가능), ai.ts(AI 해석기·주문 비서 연결), howto.ts(“발주 어떻게 해?” 사용법 답), kakao.ts(오픈빌더 응답·길이 제한·콜백), types.ts(BotDb·BotAi), supabase-db.ts
src/lib/              links.ts(상품·구매처 상세 주소 — `?id=`), queryPersist.ts(받은 데이터를 기기에 저장해 먼저 보여 주기)·userCache.ts(마지막 사용자 기억 — 로딩 줄이기), excel.ts(빅솔론 양식), tspl.ts / labelCanvas.ts / usbPrinter.ts(라벨 직접 인쇄),
                      format.ts, queries.ts, report.ts, sources.ts(거래처별 가격 정렬·최저가 — 앱·챗봇 공용), josa.ts(을/를·이/가 조사),
                      orderParse.ts(주문 한 줄을 AI 없이 바로 읽기 — 주문 비서 앞단), settle.ts(정산 묶기 — A·B 분류명 + 💐 꽃다발 주문 settleOrders, 챗봇 기간·사람·날짜 읽기), priceList.ts(주문 가격표 — 챗봇·주문 비서·주문 화면, 가격 바뀌면 여기만), shipNotice.ts(손님께 보낼 송장 안내문 — 챗봇·주문 비서, 문구 바뀌면 여기만), carriers.ts(택배사 이름·송장번호 읽기·배송 조회 링크), paid.ts(입금 확인 — 챗봇·주문 비서의 입금 처리·묻기 말 읽기와 답), supplierKind.ts(구매처 구분 5가지 — 이름·순서·말 읽기, 앱·챗봇·엑셀 공용), costSheet.ts(원가표 계산), salesAlert.ts(새 결제·취소·재고 임박 고르기와 알림 글 — 계산만, 시험 쉬움), closing.ts(하루 마감 요약 — 보낼 때인지·글 만들기, 계산만), sold.ts(상품마다 팔린 개수 — 기간·묶기·찾기, 계산만), kioskUpload.ts(빅솔론에 올릴 줄 만들기·읽은 값 확인·올린 뒤 확인 — 계산만), kioskPrinter.ts(프린터 상태 이름·알릴 것 고르기 — 계산만), cctv.ts(CCTV 연결 코드·설치 명령)
public/schema.sql     Supabase 스키마 전체 (멱등 — 여러 번 실행해도 안전해야 함)
public/cctv-agent/    매장 노트북 CCTV 중계 프로그램 (Windows PowerShell 5.1 + ffmpeg): install.ps1(붙여 넣기 설치), popo-cctv.ps1(늘 켜 둠 — 고치면 $Version 꼭 올리기, 노트북이 6시간마다 스스로 바꿔요)
```

## 4. 꼭 지킬 규칙

- **비밀값 금지**: API 키·토큰·비밀번호를 코드, 커밋, 문서, 채팅에 넣지 않아요. 서버 키는 Vercel 환경변수에만.
  `NEXT_PUBLIC_`이 붙은 값은 브라우저에 공개돼요 — 비밀은 절대 붙이지 마세요.
- **데이터 계층은 두 구현을 같이**: `DataStore`(src/lib/store/types.ts)에 메서드를 추가하면 `supabase-store.ts`와 `demo-store.ts` 둘 다 구현해요.
- **스키마 변경은 `public/schema.sql`에서 멱등하게** (`create ... if not exists`, `drop policy if exists` 후 `create policy`, `add column if not exists`).
  사용자는 `/setup`의 **‘앱에서 바로 실행’**(서버가 `POSTGRES_URL`로 이 파일만 실행) 또는 Supabase SQL 편집기로 적용해요. 마이그레이션 폴더는 없어요.
  스키마를 바꾸면 `app_status()`의 `'version'`과 `src/app/setup/page.tsx`의 `SCHEMA_VERSION`을 **같이 올려요** → 설정 화면이 ‘DB 업데이트 필요’를 알려줘요.
- **권한(RLS)**: 역할은 `admin` / `staff` / `pending`. 첫 계정 = 관리자, 이후 직접 가입은 `pending`(아무것도 못 봄).
  삭제는 관리자만. `pos_sales`는 서버(서비스 키)만 쓰고, `apply_pos_sales()`는 `service_role`만 실행.
- **재고는 이동 기록으로만 바꿔요**: `adjust_stock()` RPC(앱) / `apply_pos_sales()`(빅솔론 매출). `stock_qty`를 직접 덮어쓰지 않기.
- **UI 문구**: 해요체, 짧게, 오류는 무엇을 하면 되는지까지. 숫자는 `won()`/`num()` 사용.
- **로딩 줄이기 규칙 (2026-12-06, [performance.md](docs/wiki/performance.md))**: `[id]` 같은 동적 화면을 새로 만들지 않기(누를 때마다 서버 왕복) — `?id=` + `useSearchParams()`(`<Suspense>` 안)로, 빌드 결과에서 화면은 전부 `○`. 상품·구매처 링크는 `src/lib/links.ts`(`productHref` 등)로만. 새 조회를 기기에 저장하려면 `queryPersist.ts`의 `PERSIST_KEYS`에(실시간·직원 목록은 넣지 않기), 저장 모양이 바뀌면 `CACHE_VERSION` 올리기. 빅솔론을 부르는 조회는 `refetchOnWindowFocus: false`. `store().getUser()`는 확인을 못 하면 던져요(null = 로그아웃).
- Tailwind v4 주의: 기본 요소 스타일은 `@layer base` 안에(밖에 두면 유틸리티를 이겨버려요). `@apply`로 쓸 클래스는 `@utility`로.
- TypeScript 6은 `@types/*`를 자동 포함하지 않아요 → 필요한 파일에 `/// <reference types="..."/>`.

## 5. 배포 · 환경 (2026-11-10 기준)

- GitHub `djmonnar/inhye`, 브랜치 **`ccr-3f5271b3-xj7bqa`** (유일한 브랜치 = 기본/프로덕션). 푸시하면 Vercel이 자동 배포.
- Vercel 프로젝트 `inhye` → **https://inhye.vercel.app** · 서버 기능은 **서울(`icn1`)**에서(`vercel.json` `regions`, 2026-12-06 — DB·빅솔론이 한국이라. 옮기지 않기)
- **Supabase (2026-11-10 새 프로젝트로 옮김)**: supabase.com에서 직접 만든 프로젝트 `popohouse`(ref `ifuuiubraqbxwliyzowq`, 서울, 사용자 개인 조직 Free). Vercel 환경변수는 **직접 입력**: `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SECRET_KEY`(Secret), `POSTGRES_URL_NON_POOLING`(Session pooler, `[YOUR-PASSWORD]` 그대로), `SUPABASE_DB_PASSWORD`(Secret, 새 DB 비밀번호).
  - 예전 Vercel 연동 프로젝트 `supabase-erin-mountain`(ref `umbhdjklakksjthzyiqz`, Vercel Marketplace 조직)은 `postgres` 로그인이 PAM 28000으로 막혀 **일시정지**·연결 해제. 지우지 말 것(90일 보관). 상품은 엑셀 전체 백업으로 옮김, 사진은 없었음.
  - 같은 개인 조직의 `djmonnar's Project`는 **다른 앱(센터노트) 전용** — 포포하우스 표를 넣지 않기(로그인·`on_auth_user_created`·`is_admin` 이름이 겹쳐요).
- `BIXOLON_API_KEY`(Secret, Production) 2026-11-10 저장.
- 스키마는 `/setup` ‘앱에서 바로 실행’ 또는 새 프로젝트 SQL 편집기로 적용(둘 다 동작해야 함).
- 환경변수 전체 목록·설명: [`docs/wiki/setup-deploy.md`](docs/wiki/setup-deploy.md), `.env.example`

## 6. 연동 현황 요약

| 대상 | 상태 | 자세히 |
| --- | --- | --- |
| 빅솔론 대량작업 엑셀 (상품 등록) | ✅ 양식 그대로 내보내기/가져오기 | [bixolon.md](docs/wiki/bixolon.md) |
| 빅솔론 매출 API | ✅ 공식 외부 매출 API(`/api/external/v2/...`, `Authorization: {매장키}`) — 키만 Vercel에 넣으면 동작 | [bixolon.md](docs/wiki/bixolon.md) |
| 빅솔론 상품 목록 | ✅ 관리자 사이트 로그인으로 상품정보 엑셀 → **매일 아침 자동 맞추기** + **상품 사진 하루 100장**(같은 로그인, 스키마 v20) — 첫 자동 실행 확인(2026-12-06 아침, 서울 서버: 401개 읽음·새 상품 5·사진 50장, 오류 없음) | [bixolon.md](docs/wiki/bixolon.md) |
| 빅솔론에 바로 올리기 · 프린터 상태 | ✅ 상품·사진 올리기: 사장님이 상품 등록에서 새 상품 1개(바코드·사진)를 올려 확인(2026-12-06 — 기록: 새로 생김 1·확인 1·사진 1). 프린터 상태 첫 읽기도 됨(2026-12-06 아침: 1대 `NORMAL`) — 🟡 용지 부족 등으로 **바뀔 때 알림**은 아직 못 봄. 올리기는 **관리자가 누를 때만**(상품 저장, 또는 미리 확인 → 올리기 → 다시 받아 확인), 스키마 변경 없음 | [bixolon.md](docs/wiki/bixolon.md) |
| 히엘페이 (결제) | ❌ 공개 API 없음, 승인내역엔 상품 정보 없음 | [hielpay.md](docs/wiki/hielpay.md) |
| Xprinter 라벨 | ✅ PC 드라이버 인쇄 · 안드로이드 USB 직접(TSPL) · 노트북 인쇄 스테이션 | [printing.md](docs/wiki/printing.md) |
| OpenAI | ✅ 사진→상품정보, 링크→상품정보, 홍보글, 가게 리포트, 주문 비서 (`OPENAI_API_KEY`) | [features.md](docs/wiki/features.md) |
| 카카오톡 ‘나에게 보내기’ | ✅ 연결·테스트 발송 확인(2026-11-10). 보내는 시간은 주문 화면에서 선택(스키마 v4 `app_settings`) | [orders-kakao.md](docs/wiki/orders-kakao.md) |
| 로젠택배 API | 🟡 미리 만들어 둠(2026-11-16): 계약 코드·키 대기. 궁중수라간 Firebase 고정 IP(34.50.34.252)의 별도 함수 `logenRelay`를 거쳐요 — `djmonnar/gjsuragan` 브랜치 `logen-relay-popohouse`에 올림(2026-11-16, 유닛 627·lint·smoke 통과). 머지·Secret·배포는 사용자 | [logen.md](docs/wiki/logen.md) |
| 매장 CCTV (Tapo) | 🟡 만들어 둠(2026-12-05, 스키마 v18): 매장 노트북 중계 프로그램이 볼 때만 1초에 한 장. 실제 노트북·카메라 첫 설치 확인 필요 | [cctv.md](docs/wiki/cctv.md) |
| 매출 알림 (웹 푸시) | ✅ 사장님 아이폰(홈 화면 앱)에서 테스트 알림 도착 확인(2026-12-04). 진짜 결제 알림은 pg_cron 10분 확인으로. **취소·반품 알림 + 재고 자동 차감·임박 알림**(스키마 v21, 2026-12-05)은 🟡 실제 빅솔론 취소 건으로 첫 확인 필요. **하루 마감 요약**(스키마 v22, 2026-12-06 — 고른 시각에 카톡 한 통 + 폰 알림 같이, 카톡이 없으면 폰 알림만)은 ‘지금 보내 보기’ 카톡 도착 확인(2026-12-06, 카카오톡 ‘다시 연결’ 뒤). 첫 자정 요약(12-07)은 서버가 카톡으로 보냈지만 사장님은 “안 왔어” — 카톡 ‘나에게 보내기’는 알림이 안 떠서 → 폰 알림을 같이 보내게 고침 — 🟡 폰 알림이 같이 울리는 건 다음 자정에 확인 | [sales-alerts.md](docs/wiki/sales-alerts.md) |
| 카카오 챗봇 (오픈빌더 스킬) | ✅ 카톡에서 주문 등록 동작 확인(2026-11-13) + **AI 해석·주문 비서**(정해진 모양 주문은 AI 없이 바로 `orderParse.ts`, AI가 5초 넘으면 ‘결과 보기’). **폴백 블록 콜백 켬(2026-11-14)** → 콜백 블록은 매번 `useCallback:true`가 먼저여야 해서 route가 대기 문구 없이 `{useCallback:true}` 후 콜백으로 답 |  [suppliers-kakao-bot.md](docs/wiki/suppliers-kakao-bot.md) |

## 7. 다음에 할 일 (열린 문제)

1. ✅ 2026-11-10 새 Supabase 프로젝트에 스키마 v3 적용·관리자 생성·엑셀 백업 복원(사용자). 남은 것: `/sales` 첫 가져오기(재고 센 날 선택), 카카오톡 연결 확인.
2. 빅솔론 매출은 **문서로 받은 외부 API만** 써요(관리자 화면용 `/api/v2/...`는 쓰지 않기). **예외 하나**: 상품 목록은 API가 없어서 사장님 결정(2026-12-05)으로 관리자 사이트 로그인 → 상품정보 엑셀 + 상품 목록(1번) + 상품 사진(하루 100장까지, 사장님 결정 같은 날), **하루 한 번 자동 + ‘지금 맞추기’**(`bixolon-admin.ts`, `goods-sync.ts`, `goods-photos.ts`). 2026-12-06 사장님 결정으로 두 가지 더: **프린터 상태 읽기**(그 로그인에 요청 한 번) + **상품 값·사진 올리기**(쓰기 — 예약·자동 금지, 관리자가 누를 때만: 상품 저장 때 그 상품 하나, 또는 엑셀 화면 ‘미리 확인’ 뒤 여러 개 — 26번). 그 밖엔 더 잦게·다른 관리자 API로 넓히지 않기. 과도한 호출은 WAF 차단 → 자동 가져오기를 만들면 10분 이상 간격으로.
3. (선택) 건별 매출 `GET /api/external/v2/sales`로 영수증 단위·즉시 반영·취소/반품 상태 받기 — 실제 응답의 `salesGoods` 필드 이름을 확인한 뒤에.
4. `src/lib/report.ts`는 아직 판매를 출고 기록으로 계산해요 → `pos_sales`가 들어오면 그걸 쓰도록.
5. ✅ 카카오톡 연결·테스트 발송 확인. 스키마 v5(알림 시간 설정 + 주문 픽업 시간) 적용은 `/setup` ‘앱에서 바로 실행’으로.
6. **거래처별 가격 + 카카오 챗봇 (스키마 v6, 2026-11-13)**: `/setup`에서 v6 적용 → Vercel `KAKAO_SKILL_SECRET` → 오픈빌더 설정([suppliers-kakao-bot.md](docs/wiki/suppliers-kakao-bot.md) ‘처음 설정’). 다음 후보: 발주 화면에도 ‘더 싼 거래처’ 표시, 엑셀 백업에 거래처별 가격 포함.
7. **택배 출고일 (스키마 v7, 2026-11-14)**: `orders.ship_date` — `/setup`에서 v7 적용(‘앱에서 바로 실행’). D-day·알림 기준은 `actDay()`(택배는 출고일, 없으면 받는 날).
8. **빅솔론이 상품 원본 (2026-11-14)**: 상품 등록은 빅솔론에서, 또는 2026-12-06부터 **앱 상품 등록 화면에서 — 저장하면 빅솔론에도 바로 올라가요**(26번, 2026-12-06 사장님이 첫 등록 확인). 앱은 판매에 나온 새 상품을 자동 등록(`registerUnknownGoods`, 태그 `빅솔론 자동 등록`, 바코드 없음 → 스캔 화면 ‘이미 있는 상품에 붙이기’). 판매에 나온 상품의 **판매가·이름이 빅솔론에서 바뀌면 앱도 따라가요**(`followBixolonChanges` — 반영 필요 상품 제외, 분류는 안 바꿈). 상품 목록은 빅솔론이 API가 없다고 해서 **매일 아침 자동 맞추기**(관리자 사이트 로그인, `BIXOLON_LOGIN_ID`·`BIXOLON_LOGIN_PASSWORD`, 엑셀 화면 카드·‘지금 맞추기’) — 원가·재고·구매처는 안 건드리고, 반영 필요 상품은 값이 다르면 건너뛰어요.
9. **(열림) 택배 ‘받는 날 미정’ 표시 (2026-11-14 발견)**: 출고일만 적힌 택배 주문은 `due_date`(받는 날)에도 출고일이 그대로 들어가요 — `src/lib/orderParse.ts`(`else if (ship) due = ship`)와 `src/lib/server/orders.ts` AI 지시(“출고일만 있으면 due_date도 같게”). 확인한 도착일처럼 보일 수 있음. 운영에 배포돼 있음(커밋 18d1786부터). 고칠 때: 받는 날을 모른다는 표시(예: `orders.due_unknown boolean`, 다음 스키마 버전)를 두고 목록·챗봇·알림에서 ‘받는 날 미정’으로, AI 지시와 빠른 읽기도 그 표시를 쓰게. 출고 알림·D-day는 이미 출고일(`actDay`) 기준이라 그대로.
10. **(문의 중) 히엘페이 결제 연동 모듈 (2026-11-15)**: 빅솔론 없이 앱이 키오스크 판매 화면을 맡을 수 있는지 — 히엘페이가 외부 프로그램용 결제 연동(SDK/에이전트)을 주는지가 관건. 문의 문구는 앱 ‘연동 안내’ 화면, 자세히는 [hielpay.md](docs/wiki/hielpay.md).
12. **택배사·송장번호 + 로젠 API (스키마 v8, 2026-11-16)**: `/setup`에서 v8 적용. 로젠은 궁중수라간 저장소의 `functions/logenRelay.js`(별도 함수, `api`와 무관)를 거쳐요 — 배포는 Deploy Functions → `functions:logenRelay`만(전체·`api` 배포 금지), Secret Manager `LOGEN_RELAY_TOKEN` 먼저. 로젠에 IP 34.50.34.252 등록 요청. 처음 설정·환경변수: [logen.md](docs/wiki/logen.md).
13. **입금 확인 (스키마 v9, 2026-11-16)**: `orders.paid`(null = v9 전 주문)·`paid_at` — `/setup`에서 v9 적용. 주문 고치기 💰 체크, 챗봇 “김포포 입금 완료”·“김포포 입금했어?”·“입금 안 한 사람”. 입금 ≠ 주문 완료. 자세히 [orders-kakao.md](docs/wiki/orders-kakao.md).
14. **상품 없이 바코드만 만들기 (스키마 v10, 2026-11-17)**: `barcode_issues` — `/setup`에서 v10 적용. 매장용 바코드(200…)를 새로 만들 땐 **꼭 `nextStoreBarcode(products, issued)`에 만든 번호(`listBarcodeIssues`)도 넘기기**(안 그러면 번호가 겹쳐요). 만든 번호는 완전히 지우지 않기 — ‘지우기’는 목록에서 숨기기만(v13 `hidden_at`), 번호 정할 땐 숨긴 것도 포함. 자세히 [printing.md](docs/wiki/printing.md).
15. **인쇄 노트북 등록 + 실시간 (스키마 v11, 2026-11-17)**: `print_stations`, `print_jobs.station_id`, `claim_print_jobs(p_limit, p_station)`(예전 1인자 함수는 지우고 새로), `print_jobs` 실시간 발행 — `/setup`에서 v11 적용. 라벨 인쇄가 작게·밀려 나오면 윈도우 드라이버 용지 = 라벨 크기부터([printing.md](docs/wiki/printing.md)).
16. **상품 없이 만든 바코드도 노트북으로 (스키마 v12, 2026-11-28)**: `print_jobs.product_id` null 허용 + `issue_id`(→ `barcode_issues`) + 둘 중 하나는 꼭(`print_jobs_target_check`) — `/setup`에서 v12 적용. 대기열 한 줄 = 상품 또는 만든 바코드(`PrintRequest`에 `product_id` 또는 `issue_id`). 매장 라벨은 40×20, 노트북 드라이버 ‘페이지 설정’에 다이컷 라벨 40×20 용지([printing.md](docs/wiki/printing.md)).
17. **만든 바코드 지우기 (스키마 v13, 2026-11-28)**: `barcode_issues.hidden_at` — 목록에서 숨기기만, 번호는 계속 ‘쓴 번호’. 관리자만(트리거 `barcode_issue_guard`가 DB에서도 막음). `/setup`에서 v13 적용. 화면 목록·라벨 고르기에선 숨긴 것 빼고, 번호 정하기·노트북 대기열·스캔 안내에선 전부.
18. **라벨 글꼴·글자 크기 (스키마 v14, 2026-12-02)**: `app_settings.label_design` jsonb = 가게 공통 디자인(관리자만 저장) — 모양(바코드 라벨 / 이름+가격만)마다 이름·가격 글꼴과 크기(pt, null=자동), 바코드 번호 크기. 글꼴 목록·불러오기는 `src/lib/labelDesign.ts`(무료 OFL 12종, 프리텐다드·주아는 앱에 있고 나머지는 구글 폰트를 고를 때만), 그리기는 `renderLabelCanvas(..., design)`. 편집기 `src/components/LabelDesigner.tsx`(인쇄 탭, 프린터 점 미리보기). 노트북 스테이션은 뽑을 때마다 디자인을 새로 읽어요. `/setup`에서 v14 적용. **그림 넣기**(같은 날): 이름+가격만 라벨에만, `label_design.price.image`(data URL 400px 이하·60만 자 이하, 자리 왼쪽/오른쪽/그림만, 선만/점 무늬, 진하기, 칸 너비) — 그릴 때 `toPrinterDots`로 흑백 점. 스키마 변경 없음.
19. **매출 알림 (스키마 v15, 2026-12-04)**: 새 결제 → 웹 푸시(아이폰은 iOS 16.4+ 홈 화면 앱) + 카톡 선택. Supabase **pg_cron**이 10분마다 `/api/cron/sales`(열쇠는 `sales_alert_state.token`) → `pollSales`가 빅솔론 영수증에서 처음 보는 결제를 알려요. VAPID·열쇠는 서버가 만들어 서버 전용 표에. 화면 `/alerts`, 서비스 워커 `public/sw.js`(캐시 없음). `/setup`에서 v15 적용. 자세히 [sales-alerts.md](docs/wiki/sales-alerts.md).
20. **원가표 (스키마 v16, 2026-12-05)**: `products.pack_cost`(세트로 산 값)·`pack_qty`(개수) — 세트 원가가 있으면 저장할 때 `cost_price` = 세트 ÷ 개수(반올림). 화면 `/costs`(상품 머리말·더보기): 거래처·세트 원가·개수·1개당 원가·1개당 판매가·마진·마진율 — PC(마우스 화면 `pointer-fine`, 폭이 아니라 — 윈도우 배율 때문)는 넓은 표(엔터 = 아래 칸), 폰·태블릿은 카드(‘다음’ = 다음 칸), 자동·표·카드 고르기는 기기에 기억, 치는 동안 바로 계산. 칸은 누르면 비고(지금 값은 회색) 엔터로 저장(폰에서 숫자가 뒤에 붙지 않게), 0 = 지우기. 저장은 상품마다 한 줄로(빨리 연달아 고쳐도 앞 값을 덮지 않게). 계산 `src/lib/costSheet.ts`, 엑셀 `exportCostSheet`(수식). 판매가·원가 변경은 kiosk_changed_at → 빅솔론 엑셀 ‘바뀐 상품’. `/setup`에서 v16 적용.
21. **구매처 구분 · 원가표 분류/가격 기록/바로 추가 (스키마 v17, 2026-12-05)**: `suppliers.kind` = `online`·`band`(네이버밴드)·`namdo`(남도마켓)·`offline`·`etc` + 예전 `wholesale`(도매, 새로는 안 고름). 이름·순서·말 읽기는 `src/lib/supplierKind.ts` 하나(앱·챗봇·엑셀 공용). 새 구매처 창에서 이름은 안 적어도 돼요(2026-12-06) — 비우면 구분 이름(‘남도마켓’ 등)으로 저장, 같은 이름이 있으면 그걸 연결(`SupplierSheet`). 원가표: 분류별 묶기, 구매처 구분 거르기·‘새 구매처’, 원가가 바뀌면 2.5초 뒤 `recordPrice`로 가격 기록(▲▼ 표시·기록 창), 머리말 ‘＋ 상품 추가’(반영 필요 → 빅솔론 대량등록). `/setup`에서 v17 적용.
22. **매장 CCTV (스키마 v18, 2026-12-05)**: `cctv_state`(열쇠 해시·신호·보는 중·이번 달 사용량)·`cctv_frames`(카메라별 최신 사진 한 장) — 표는 직접 권한 없음, 관리자 RPC(`cctv_status`·`cctv_watch`·`cctv_new_token`·`cctv_stop`·`cctv_forget`)와 노트북 RPC(`cctv_agent_poll`·`cctv_agent_frame`, 열쇠 확인)로만. 녹화 없음·소리 없음·관리자만. Supabase egress 보호: 한 달 `cctv_cap()` 1.5GB + 화면 3분 자동 멈춤. 노트북 프로그램은 `public/cctv-agent/`(Windows에서 직접 돌려 본 적 없음 — 첫 설치 때 확인). `/setup`에서 v19 적용(v19 = 같은 날 고침: **Supabase는 함수 안에서도 WHERE 없는 DELETE·UPDATE를 막아요**(safeupdate) — 표를 비울 땐 `where 키 is not null`처럼 조건을 붙이기). 자세히 [cctv.md](docs/wiki/cctv.md).
23. **빅솔론 상품 사진 (스키마 v20, 2026-12-05)**: `products.kiosk_image_id`(받은·받아 본 빅솔론 사진 번호) — `/setup`에서 v20 적용. 매일 아침 상품 맞추기와 **같은 로그인**으로 `GET /v2/master/goods`(1번) → 사진 없는 상품만 `GET /v2/master/goods/{id}/image` 한 장씩(0.6초 쉼, 하루 100장 `BIXOLON_PHOTOS_PER_DAY`, 403·429면 그날 멈춤). 1200px JPEG(흰 바탕, `sharp`)로 `product-images/bixolon/{상품}-{사진 번호}.jpg`. 사장님이 앱에서 넣은 사진(경로가 `bixolon/`이 아님)은 절대 안 덮고, 앱에서 지운 사진은 같은 번호면 다시 안 넣어요. 기록 `pos_sync_runs` `source='bixolon-images'`(fetched=받을 사진, inserted=받음, unmatched=못 받음, applied=남음). 그래서 `/api/cron/goods`·`/api/cron/sales` `maxDuration` 300(사진은 200초 안에서만), ‘지금 맞추기’는 사진 25초만. 자세히 [bixolon.md](docs/wiki/bixolon.md).
24. **재고 자동 차감 + 취소·반품 알림 (스키마 v21, 2026-12-05)**: `sales_alert_state`에 `auto_stock`·`stock_pending`·`stock_days`·`cancel_seen`·`sweep_day`·`last_stock_at`·`last_stock_error` — `/setup`에서 v21 적용. **새 cron 없이 매출 알림의 10분 확인(`pollSales`)에 얹었어요**: 영수증에서 취소·반품(VOID·RETURNED)을 한 번씩 알리고(지난 7일은 하루 한 번), 자동 차감이 켜져 있으면 새 결제·취소 뒤 **다음 확인 두 번**에만 그날 합계를 받아 `apply_pos_sales()`로 반영(합계가 10분 늦어서 — 재고는 팔리고 10~20분 뒤). 재고를 센 날(`stockStartDay` = 첫 가져오기 때 고른 날) 앞은 다시 안 받기, 합계에서 사라진 줄은 0으로(`zeroMissing`), 통째로 빈 응답은 영수증으로 결제 0건을 확인했을 때만. 임박·품절로 넘어간 상품은 푸시 → `/reorder`. 켜기: 매출 화면 ‘자동으로 재고 빼기’(관리자, 먼저 ‘이 날부터 가져오기’ 한 번). 빅솔론을 더 자주 부르게 고치지 않기(조용할 땐 영수증 1번). 계산은 `src/lib/salesAlert.ts`(DB 없이 시험), 자세히 [sales-alerts.md](docs/wiki/sales-alerts.md).
25. **(조사만) 관리자 사이트 로그인으로 가능해 보이는 것 (2026-12-05)**: 프린터 상태(용지 알림)·카드 승인 내역(히엘페이 맞추기)·품절 걸기 등 후보를 [bixolon.md](docs/wiki/bixolon.md)에 정리 — 공개 화면 파일만 읽은 것이라 우리 계정에서 되는지는 미확인. **사장님이 하나를 고르기 전에는 만들지 않기**(지금 범위 = 상품 엑셀·목록·사진 하루 한 번 + 12-06에 고른 프린터 상태·올리기, 26번). 쓰기(키오스크가 바뀌는 것)는 특히 — 카드 승인 내역·품절 걸기·키오스크 다시 켜기 등은 아직 안 고름.
26. **빅솔론에 바로 올리기 · 사진 올리기 · 프린터 상태 (2026-12-06, 스키마 변경 없음)**: 사장님이 25번 목록에서 고름. **프린터 상태**: 매일 아침 상품 맞추기 로그인에 `GET v2/extra/mdm/printer/status` 한 번(+‘지금 맞추기’) → `pos_sync_runs` `source='bixolon-printer'`(목록은 error 칸에 JSON — `kioskPrinter.ts`), 용지 부족·없음·덮개·오류로 **바뀌면** 푸시, 엑셀 화면 줄·홈 카드. 더 자주 읽게 고치지 않기(로그인이 늘어요 — 사장님 결정 필요). **올리기**(`/api/pos/upload`, 엑셀 화면 ‘빅솔론에 바로 올리기’): 관리자 사이트 ‘상품 일괄 등록’과 같은 길 — 미리 확인(엑셀 받기 + 분류 + `POST v2/master/goods/excel` 읽기만) → 올리기(`/excel/data` 저장 → 다시 받아 확인된 상품만 반영 완료). **지킬 것**: 예약·자동으로 올리지 않기(관리자가 누를 때만 — 상품 ‘저장’도 누른 것), 처음엔 1개(확인된 기록이 생기면 100개까지), 앱의 빈 칸은 빅솔론 값 넣어 보내기(지우지 않기), 빅솔론이 다르게 읽은 줄은 안 올리기(`checkParsed`), `POST /v2/master/goods`(행 전체 덮기)는 쓰지 않기. **상품 등록에서 바로(같은 날 사장님: “애초에 상품등록에서 바로 되게”)**: 상품 폼 맨 위 ‘저장하면 빅솔론에도 바로 올리기’(관리자 + 빅솔론 로그인, 기본 켬, 끈 기기만 기억) → 저장하면 상품 화면의 `KioskPush`가 그 상품 하나를 올려요(`mode: one` = `applyUpload(..., { direct: true })` — 미리 확인 표시 없이, 대신 ‘반영 필요’인 상품 하나만·읽은 값 확인·다시 받아 확인은 그대로). 올리는 중·됐어요·안 된 까닭(없는 분류 등)과 ‘다시 올리기’는 상품 화면에. ‘미리 보고 올리기’는 2026-12-08부터 그 화면에서 창(`KioskUploadSheet`, 그 상품만 골라 둠 — 예전 `/excel?up=상품`도 됨). **상품 탭에서 바로(2026-12-08 사장님: “엑셀 화면까지 안 가고도, 미리보기 보여 주게”)**: 상품 목록 위 파란 줄 ‘빅솔론에 아직 안 올린 상품 N개’(관리자 + 빅솔론 로그인) → 창을 열면 바로 미리 확인(저장 안 함, 사진·바뀌는 값·바코드) → 고른 것만 ‘올리기’(확인 창). 엑셀 화면 카드와 같은 `KioskUploadFlow`라 규칙·서버 확인이 같아요 — 창을 여는 것 말고 빅솔론을 더 부르지 않기, 올리기를 자동으로 하지 않기. **사진도 같이**: 상품이 확인되면 같은 로그인으로 앱 사진을 올려요(`pushOnePhoto` — 빅솔론에 사진이 없을 때만, 못 올려도 상품은 그대로, 결과는 `KioskUploadResult.photo`). 바코드는 폼의 ‘바코드 새로 만들기’(매장용 200…, 미리보기)로 만들어 같이 올라가요. 원가표 ‘＋ 상품 추가’는 연달아 넣는 화면이라 바로 올리지 않고 엑셀 화면에서 한꺼번에. **사진**: 빅솔론에 사진이 없는 상품에만 앱 사진을 920×660 흰 바탕으로, 처음 1장 뒤 20장씩. 기록 source: `bixolon-upload`·`bixolon-upload-check`·`bixolon-photo-up`. **첫 확인(2026-12-06)**: 사장님이 상품 등록에서 새 상품 1개(바코드·사진)를 저장 → `bixolon-upload` 보낸 1·새로 생김 1·확인 1(12초), `bixolon-photo-up` 올림 1 — 엑셀 읽기·저장·다시 받기·사진 올리기가 진짜 빅솔론에서 됐어요(그래서 ‘처음엔 1개·1장’ 제한도 풀림). **첫 아침 자동 맞추기(2026-12-06, 운영 DB v21)**: 상품 401개·사진 50장·프린터 1대(`NORMAL`) 오류 없이 읽음. **아직 안 본 것**: 프린터 상태가 바뀔 때 알림, 엑셀 화면에서 여러 개 한꺼번에, 없는 분류 같은 거절 응답 — 기록을 보고 모양이 다르면 `bixolon-admin.ts`·`kioskUpload.ts`를 맞추기. 운영 DB가 v20 전이면 올린 사진 번호(`kiosk_image_id`)는 못 적고 넘어가요(올리기는 그대로). 자세히 [bixolon.md](docs/wiki/bixolon.md).
27. **하루 마감 요약 (스키마 v22, 2026-12-06)**: `sales_alert_state`에 `closing_on`·`closing_hour`·`closing_day`·`closing_at`·`closing_error` — `/setup`에서 v22 적용. 고른 시각(기본 밤 10시, 화면에선 오후 5시~밤 11시 + 자정 = 하루 전체)에 그날 매출·지난주 같은 요일 대비·취소·많이 팔린 것 3개·품절/임박·다음 날 주문을 **한 통**으로: 카톡 ‘나에게 보내기’가 연결돼 있으면 **카톡 + 폰 알림 같이**(2026-12-07 — ‘나에게 보내기’는 메모용이라 알림이 안 떠요, 조용히 ‘나와의 채팅’에 쌓여서 첫 자정 요약을 사장님이 “안 왔어”라고 함. 카톡만 보내게 되돌리지 않기), 없거나 안 되면 폰 알림만. 누르면 그날 매출 화면(`/sales?day=`). **새 cron 없이 10분 확인(`pollSales`)에 얹었어요** — 그 확인이 받은 영수증을 그대로 쓰고 빅솔론은 지난주 같은 요일 하루만 한 번 더(마감 요약만 켠 가게는 그 시각 전엔 빅솔론 0번). 하루에 한 번만(`closing_day`), 그날 영수증을 못 받았을 때만 다음 확인에서 다시. 재고 줄은 자동 차감이 켜져 있을 때만. 글은 200자 안(`src/lib/closing.ts` — 계산만, 문구·줄이는 순서 바꾸면 여기만). 켜기: 더보기 → 매출 알림 → ‘하루 마감 요약’(관리자), ‘지금 보내 보기’ = `/api/alerts/closing`. **확인(2026-12-06)**: ‘지금 보내 보기’ 카톡 도착 — 처음엔 안 와서 사장님이 주문 화면에서 카카오톡 ‘다시 연결’ 뒤 됨(카톡이 안 오면 먼저 다시 연결; 보낸 결과·까닭은 화면에 남아요). **첫 자정 요약(2026-12-07)**: 서버 기록으론 00:00:02에 카톡으로 보냄(카카오 성공 답, 오류 없음) — 갔는지 볼 땐 `closing_day`·`closing_at`·`closing_error`와 pg_net `net._http_response`의 `closing: { sent, via, pushed }`. **아직 안 본 것**: 고친 뒤 폰 알림이 같이 울리는 것. 아침 주문 알림(`/api/cron/orders`)은 아직 카톡만(같은 ‘알림 없음’ — 사장님이 원하면 같이). 자세히 [sales-alerts.md](docs/wiki/sales-alerts.md).
28. **상품마다 팔린 개수 (2026-12-06, 스키마 변경 없음)**: 사장님 — “재고 관리가 잘 안 되니까 대신 팔린 개수를”. **운영은 재고를 사실상 안 써요**(2026-12-06: 판매 중 397개 가운데 396개 재고 0, `pos_sales` 0줄, ‘이 날부터 가져오기’ 한 적 없음) → 재고 숫자·품절 표시에 기대는 기능을 새로 만들기 전에 이 점부터. 빅솔론 상품별 합계(`sales/analysis/goods`)를 **오늘·7일·30일**로 받아(`GET /api/pos/sold`, 저장 없음) 상품 목록(줄마다 “N개 팔림”, 목록 위 ‘순서’ 버튼 **‘많이 팔린순’ · ‘판매 금액순’**(2026-12-07 — 사장님 “판매순·판매가격순도”, 금액순 = 그 기간 판매 금액 합계가 큰 것부터, `?sort=sold`·`?sort=amount`, 계산 `compareSold`), ‘💤 안 팔린 상품’, 보이는 상품 합계)·상품 상세(카드)·발주(30일, 재고가 같으면 많이 팔린 것부터)에. 빅솔론 상품 코드(`kiosk_code`)로 맞춰요. **빅솔론 호출 규칙**(`src/lib/server/sold.ts`): 10분에 한 번·많아야 3번(‘새로고침’ 1분에 한 번, 실패 뒤 2분 쉼) — `SOLD_SPANS`에 기간을 더하거나 홈처럼 늘 여는 화면에 붙이면 호출이 늘어요(사장님 결정 필요). 화면 조회는 `["pos-sold", 오늘]`(기기 저장, `refetchOnWindowFocus: false`). **아직 안 본 것**: 진짜 빅솔론 숫자로 뜨는 것. 다음 후보: 품절 표시 숨기기(재고를 안 쓰는 동안), ‘지금까지 전부’(날짜별 판매를 DB에 쌓기 — 스키마 변경). 자세히 [features.md](docs/wiki/features.md) ‘상품마다 팔린 개수’.
11. **(준비 중) 로젠택배 · 네이버 스마트스토어 (2026-11-16)**: 사용자가 로젠 계약 코드 발급을 기다리는 중. 송장은 스마트스토어 굿스플로(윈도우 노트북)로 시작. 앱 연동(커머스API 주문 가져오기·발송처리)은 사용자가 원할 때 — 호출 IP 등록 요건부터 확인. 정산 귀속(A·B·따로)과 재고 겹침은 사용자 결정 필요.

결정·발견 기록은 [`docs/wiki/decisions.md`](docs/wiki/decisions.md)에 날짜순으로 있어요.

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
