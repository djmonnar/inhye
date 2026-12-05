# 빅솔론 (키오스크 · 매장솔루션 ASP)

포포하우스는 빅솔론 키오스크를 쓰고, 상품·매출은 빅솔론 매장솔루션 관리자 사이트(ASP)에서 관리해요.

- 관리자 사이트: `https://www.bixolon-pos.com` (매장 계정으로 로그인)
- 관리자 사이트가 부르는 API: `https://api.bixolon-pos.com`
- 공식 매뉴얼(노션): https://asp-manual.notion.site/ — 메뉴별 설명. **외부 연결 관리·API 설명은 없음.** 모든 목록 화면에 ‘엑셀 다운로드’가 있다고 안내.
- 매장솔루션 지원센터: **1877-1125** (평일 09–22시, 주말 09–21시)
- 서면 문의 창구 (2026-11-09 조사, 개발 담당 전화는 연결이 잘 안 됨):
  - 지원센터(1877-1125)에 개발 담당 메일 주소를 묻거나 문의 전달을 요청하기
  - 빅솔론 홈페이지 제품 상담 양식: https://kr.bixolon.com/contact.php (본사 대표 031-218-5500)
  - 구글플레이 ‘빅솔론 매장관리자-II’ 앱 페이지의 개발자 연락처 이메일 (같은 ASP 서버를 쓰는 앱 — 매장솔루션 전용 창구인지는 미확인)
  - → 2026-11-10 메일로 개발 담당 답변과 API 문서를 받았어요 (아래 3-1).
- 포포하우스 매장 식별값 (비밀 아님): `shop-id` **434**, `brand-id` 124, `hq-id` 111, `agency-id` 67 — 관리자 화면용 값이고, 외부 API는 매장키만 있으면 돼요.

## 1. 상품 대량작업 엑셀 (✅ 연동 중)

사용자가 준 양식 기준. 앱의 **엑셀 화면**이 이 양식과 칸·색·서식까지 똑같이 내보내고(`src/lib/excel.ts`의 `KIOSK_COLUMNS`), 가져오기도 해요.

| 열 | 머리글 | 필수 | 앱 항목 |
| --- | --- | --- | --- |
| A | `상품 코드\n(상품 수정시에만 입력)` | | `kiosk_code` (예: S000005) |
| B | 상품명 | ✔ | name |
| C | 상품 분류명 | ✔ | category |
| D | 판매가 | ✔ | sale_price |
| E | 사용(Y/N) | ✔ | is_active |
| F | 재고 사용(Y/N) | | kiosk_track_stock |
| G | 재고 수량 | | stock_qty (재고 사용 N이면 0) |
| H | 바코드 | | barcode |
| I | 상품단가 | | 원가/판매가/비우기 중 선택 — **의미 미확인** |
| J–L | 상품명(영어/중국어/일본어) | | name_en / name_zh / name_ja |
| M–P | 상품 설명, 상품 설명(영어/중국어/일본어) | | description* |

- 필수 머리글 배경 노랑 `FFFFFF00`, 선택 주황 `FFFFC000`. 모든 셀 텍스트 서식(`@`), 맑은 고딕 9pt, 가운데, 얇은 테두리. 빈칸은 진짜 빈 셀.
- 원본 파일은 확장자가 `.xls`지만 내용은 xlsx. 앱은 `.xlsx`로 저장해요.
- 이미 빅솔론에 있는 상품은 **상품 코드**가 있어야 새로 생기지 않고 수정돼요. 빅솔론 상품 목록 엑셀을 앱에서 ‘가져오기’ 하면 코드가 채워져요.
- 앱에서 바꾼 상품은 ‘빅솔론 반영 필요’ 표시(`kiosk_changed_at > kiosk_synced_at`). 재고 수량만 바뀐 건 표시 안 함(DB 트리거 `touch_product`).

## 2. ASP ‘외부 연결 관리’ 메뉴 (공지사항/기타 아래)

- **외부 연결 정보 등록**: 업체 드롭다운에 **‘생협’만** 있고 API 키(8자 이상, 영문·숫자·특수문자)를 입력 → 빅솔론과 계약한 연동 업체 전용으로 보임. 우리 앱은 목록에 없음.
- **연동 키 발급**: “새로운 연동 키가 생성되었습니다” 창에 **매장 ID(434)** 와 **생성된 API 키**가 나옴(창을 닫으면 다시 못 봄).
  - 이 키는 채팅에 일부 노출된 적이 있어 **재발급 권장**. 값은 Vercel `BIXOLON_API_KEY`에만 저장.

## 3. 매출 API 조사 (HAR, 2026-11-08) — 관리자 화면용, 연동에는 쓰지 않기

사용자가 관리자 화면에서 HAR을 떠서 줬어요(쿠키·인증 값은 브라우저가 지운 상태).

| 화면 | 요청 |
| --- | --- |
| 상품별 매출 분석 | `GET /api/v2/sales/analysis/goods?startDate=YYYY-MM-DD&endDate=YYYY-MM-DD` |
| 결제수단별 매출 분석 | `GET /api/v2/sales/summary/payment?startDate&endDate` |
| 카드사별 매출 분석 | `GET /api/v2/sales/summary/payment/card?startDate&endDate&cardType=ACQUIRER` |

- 요청 헤더: `shop-id`, `brand-id`, `hq-id`, `agency-id`, `authorization` (CORS 허용 헤더도 정확히 이 5개).
- 관리자 화면의 `authorization`은 **로그인 세션 토큰**으로 보임(HAR에서 값 삭제됨).
- `sales/analysis/goods` 응답: 배열, 상품별 합계
  `shopName, categoryId, categoryName, goodsId, goodsCode, goodsName, sellingPrice, unitCost, salesQty, salesAmount, paymentAmount, goodsAmount, optionAmount, discountAmount`
  — `goodsCode`가 대량작업 엑셀의 ‘상품 코드’(S000171 등)와 같아요.
- `sales/summary/payment` 응답: `shopId, shopName, paymentType, paymentAmount, paymentCount, returnAmount, returnCount`
- `sales/summary/payment/card` 응답: `shopName, code, name, paymentAmount, paymentCount, returnAmount, returnCount`

### 연동 키로 관리자 API 호출 → 401 (2026-11-08)

`GET /api/v2/sales/analysis/goods` + `shop-id: 434` + `Authorization: Bearer <연동 키>` → `401 UNAUTHORIZED`.
→ 관리자 화면용 API는 연동 키로 쓸 수 없는 게 맞았어요(아래 공식 답변).

## 3-1. ✅ 공식 외부 매출 API (2026-11-10, 빅솔론 개발 담당 메일 답변)

빅솔론 개발 담당이 메일로 답하면서 **‘외부 매출 API 연동 안내’ PDF**(2쪽)를 보내 줬어요.

**답변 요약**
- 관리자 화면(ASP)이 쓰는 API(`/api/v2/...`)는 쓰면 안 되고, **문서로 준 API만** 쓸 수 있어요.
- 상품별 판매 수량을 상품 코드와 함께 받을 수 있고, 영수증별(건별) 조회도 돼요.
- 건별 조회는 **즉시**, 합계 조회는 **최대 10분 뒤**부터 반영돼요.
- 키 유효기간·비용은 없어요. 다만 **너무 자주 부르면 WAF(방화벽)에 막힐 수 있어요.**
- 매출 엑셀을 메일로 보내주는 기능은 없어요.

**공통**
- 기본 주소 `https://api.bixolon-pos.com`
- 인증: `Authorization: {매장키}` — 키를 **그대로**(Bearer 없이). 매장은 키로 구분해서 `shop-id` 같은 헤더는 필요 없어요.
- 필수 파라미터 `startDate`, `endDate` (YYYY-MM-DD, 시작일 ≤ 종료일). 응답은 HTTP 200 + JSON 배열, 없으면 `[]`.

| API | 내용 |
| --- | --- |
| `GET /api/external/v2/sales` | **매출 상세(건별)**. 영업일 기준, 기간 최대 31일. 항목: `id`, `billNo`(영수증 번호), `deviceName`, `deviceType`, `status`(`PAID`/`VOID`/`RETURNED`), `salesAmount`, `paymentAmount`, `discountAmount`, `orderedAt`, `paidAt`, `cancelledAt`, `returnedAt`, `salesGoods`(상품명·판매수량·금액·옵션금액 등 배열), `salesPayments`(결제수단·결제금액·승인번호 등 배열). `salesGoods`의 정확한 필드 이름은 문서에 없어서 실제 응답으로 확인 필요. |
| `GET /api/external/v2/sales/analysis/goods` | **상품별 매출 분석(합계)**. 선택 파라미터 `categoryId`(정수), `goodsName`(부분 일치). 응답 필드: `shopName, categoryId, categoryName, goodsId, goodsCode, goodsName, sellingPrice, unitCost, salesQty, salesAmount, paymentAmount, goodsAmount, optionAmount, discountAmount` (관리자 화면 API와 같은 모양). |

### 영수증별(건별) 매출 사용 (2026-11-10)

- `GET /api/pos/receipts?day=` → `fetchBixolonReceipts()`가 `/api/external/v2/sales`를 하루 단위로 불러 `normalizeReceipt()`로 정리.
- 문서에 `salesGoods`·`salesPayments` 안쪽 칸 이름이 없어서 후보 이름을 차례로 찾아요(상품: `goodsCode/goodsName/salesQty/...`, 결제: `paymentType/paymentMethod/...`, 금액: `paymentAmount/amount/...`). 결제 종류 코드(CARD, KAKAO_PAY 등)는 한국어로 바꿔요.
- 시간대 표시 없는 시각(`2026-11-10 14:02:33`)은 한국 시각으로 봐요.
- 카드 번호·승인 번호 등은 화면에 필요 없어서 넘기지 않아요.
- **실제 칸 이름 확인 필요**: 영수증 화면 맨 아래 ‘빅솔론 칸 이름 보기(개발용, 관리자)’에 응답의 칸 이름(값 없이)이 나와요. 후보와 다르면 `normalizeReceipt()`의 후보 목록에 추가.

## 4. 앱의 매출 연동 구현 (`src/lib/server/bixolon.ts`, `pos.ts`, `public/schema.sql` 5-2)

- **하루씩** `sales/analysis/goods?startDate=D&endDate=D` 호출 → `pos_sales`에 (날짜, 상품) 한 행.
  `external_id = goods:YYYY-MM-DD:<goodsId>` (엑셀 가져오기를 만들면 API와 같은 키 형식으로 맞출 것), `sold_at = D 00:00 +09:00`.
- 같은 날 수량이 늘면 행을 갱신하고, `apply_pos_sales()`가 `qty - applied_qty` **차이만** 재고에서 빼요. 줄면(반품) 다시 더해요. 멱등.
  PostgreSQL에서 검증: 20 → 17(3개) → 15(5개로 증가) → 16(반품 1).
- 상품 연결: `goodsCode` = 상품의 `kiosk_code`, 없으면 바코드. **이름 자동 연결**(`linkCodesByName`, 판매 바로 보기·가져오기 때): 앱에 없는 코드인데 이름이 똑같은(공백·대소문자 무시) 코드 없는 앱 상품이 딱 하나면 그 상품에 코드를 붙여요. 앱 쪽 같은 이름이 여럿이거나 빅솔론에 같은 이름이 여러 코드면 건너뜀. ‘빅솔론 반영 필요’ 표시는 붙기 전 상태 유지. 연결 안 된 상품은 매출 화면 ‘앱에 없는 상품’에 나오고 원터치 등록.
- 첫 가져오기는 관리자가 **시작 날짜를 골라요**(기본 오늘, 최대 30일 전 = 재고를 센 날). 이후엔 마지막 성공일 전날부터 오늘까지(최대 31일). 하루씩 300ms 간격으로 불러 WAF를 피해요. `POST /api/pos/sync {from}`.
- 호출: `GET /api/external/v2/sales/analysis/goods`, 헤더 `Authorization: {매장키}`만. 401이면 키 확인, 403/429면 WAF로 보고 잠시 뒤 다시.
- 키는 서버 환경변수에만: `BIXOLON_API_KEY`, (선택) `BIXOLON_API_BASE`. 매장 ID·brand/hq/agency 값은 이제 필요 없어요.
- **자동 가져오기 (스키마 v21, 2026-12-05)**: 매출 알림의 10분 확인에 얹었어요 — 새 결제·취소를 본 뒤 다음 확인 두 번에만 그날 합계를 받아요(`syncBixolonDays`, 조용히: 재고가 바뀐 때만 실행 기록). 매출 화면 ‘자동으로 재고 빼기’. 자세히 [sales-alerts.md](sales-alerts.md).
- 2026-12-05 고침: `ingestPosSales`가 실행 기록을 닫을 때 표에 없는 `matched` 칸까지 보내서 PostgREST가 거절(확인 안 함) → 기록이 ‘성공’으로 안 닫혀 매출 화면이 계속 ‘연결 전’으로 보일 뻔했어요. 운영에선 아직 한 번도 가져온 적이 없어 드러나지 않았던 것. 이제 `matched`는 빼고 저장.
- ~~대안: 하루치 엑셀 가져오기~~ → 공식 API가 생겨서 필요 없어짐. 참고용 — 엑셀 열: 상품 코드, 상품명, 판매가, 원가, 판매 수량, 상품 금액, 옵션 금액, 할인 금액, 매출 금액, 결제 금액, 이익률(매뉴얼 기준). 실제 샘플 파일을 받은 뒤 구현.

## 5. 기타

- 빅솔론 Web Print SDK(브라우저→빅솔론 프린터)는 있지만, 매장 라벨 프린터는 Xprinter라서 해당 없음 → [printing.md](printing.md)
- 빅솔론 매장관리자-II 앱(안드로이드)도 있음 — API 단서는 아직 없음.

## A/B 정산 (2026-11-14)

- **💐 꽃다발 주문도 정산 (2026-11-15)**: 정산 = **A(인혜) · B(경령) · 💐 꽃다발 주문(픽업·택배)** 셋, 각각 + 총합계. 꽃다발은 앱 주문에서: 기간 안에 **완료한** 주문의 가격(`settleOrders`, 픽업은 픽업일, 택배는 출고일·없으면 받는 날 = `actDay`). 완료 안 한 주문은 ‘⏳ 완료 안 한 주문 N건’으로 따로(합계엔 안 들어감), 취소는 빼요. 화면 `/sales/settle`(제목 ‘정산’): 총합계 = 키오스크 + 꽃다발, 꽃다발 칸(픽업·택배), 픽업/택배 주문 목록. 엑셀에 ‘꽃다발 주문’ 시트. 챗봇: “꽃다발 정산”, “이번 달 택배 정산”, “픽업 정산 얼마야”, “총 정산”(셋 다), 인혜·경령 답에도 꽃다발 한 줄. 데이터: `DataStore.settleOrders(start,end)` / `BotDb.settleOrders` — 받는 날이 시작일~끝날+60일인 취소 안 된 주문을 받아 `settleOrders()`가 걸러요. 주의: 꽃다발을 키오스크에서 결제했다면 A(‘꽃다발 A’ 분류)에도 잡혀 두 번 셀 수 있어요.

- **A = 인혜 매출, B = 경령 매출** (사장님이 정함, `src/lib/settle.ts` `GROUP_OWNER`). 화면·엑셀·챗봇에 “A · 인혜”, “B · 경령”으로 보여요.
- **카톡 챗봇**: “이번달 a 분류 정산금액 얼마야?”, “인혜 매출 얼마야?”, “경령 지난달 정산”, “이번 달 정산”, “10월 정산”, “이번 주 / 지난주 / 오늘 / 어제 a 매출” → AI 없이 바로(`isSettleAsk` · `settlePeriod` · `settleWho`). 한 사람만 물으면 그 사람 금액·분류별 5개 + 다른 사람 한 줄, 둘 다면 A·B·(기타)·합계. 기간 없으면 이번 달. 날짜 숫자(11/20)·픽업·택배·꽃다발이 들어간 말은 주문으로. AI 해석기에도 `settle` 뜻 추가, 메뉴에 ‘이번 달 정산’, 사용법 “정산 어떻게 봐?”.

- 사장님 매장의 빅솔론 **상품 분류명은 앞글자로 두 묶음**: `A 포포하우스`, `A 실크플라워`, `A 실크플라워 상품`, `A 화병`, `A 화병세트`, `A 꽃다발`, `A 인형` / `B 인형`, `B 소품`, `B 피규어`, `B 피규어S`, `B TY 베어`, `B 가챠`, `B EVENT` (상품정보 엑셀 확인).
- 화면 `/sales/settle`(매출 화면 오른쪽 위 ‘A/B 정산’, 더보기 메뉴): 이번 달 / 지난달 / 직접(최대 31일) → 묶음별 금액·수량·비율 → 분류별 → 상품별. **카톡용 복사**, **엑셀로 받기**(요약 + A·B·기타 시트).
- 데이터: `GET /api/pos/settle?start&end`(직원 이상) → 빅솔론 `sales/analysis/goods?startDate&endDate` **한 번**(기간 합계, `categoryName` 포함, 저장 없음, 같은 기간 1분 캐시). 금액 = `paymentAmount`(없으면 `salesAmount`), 반품은 빠진 금액으로.
- 묶기(`src/lib/settle.ts` `groupOf`): 분류명 **앞**이 영문 한 글자 + (공백·한글·끝)이면 그 글자(대문자) — `B피규어`도 B, `BTS 굿즈`는 기타. 아니면 **뒤**를 봐요: 띄어 쓴 한 글자(`인형 B`, `피규어S B`, `소품(B)`) 또는 한글 바로 뒤 A·B(`인형B`). `피규어S`의 S는 묶음이 아니에요. 둘 다 없으면 **기타**.
- 2026-11-14 실제 매장 데이터: 상품정보 엑셀은 `A 실크플라워`처럼 앞에 붙었는데, 빅솔론 매출 응답의 분류명은 `실크플라워 A`, `인형 B`, `피규어S B`처럼 **뒤에 붙은 것**이 많았어요(일부 `B EVENT`는 앞) → 앞·뒤 둘 다 읽게 고침.
- 앱 상품의 카테고리가 아니라 **빅솔론 분류명**을 써요(키오스크에서 실제 판매된 기준). 기간 제한 31일은 건별 API 제한에 맞춘 안전값 — 합계 API의 실제 한도는 문서에 없음.

## 빅솔론이 상품 원본 (2026-11-14 결정)

- 매장 흐름: 상품은 **빅솔론에 등록** → 키오스크의 **히엘페이 바코드 리더기**가 빅솔론 상품의 바코드로 찾아 판매. 앱에서 등록하고 엑셀로 또 올리는 건 두 번 일이라, **상품 등록은 빅솔론에서만** 하고 앱은 받아오기로.
- **자동 등록**(`registerUnknownGoods`, `src/lib/server/pos.ts`): 빅솔론 판매(매출 화면 ‘판매 바로 보기’, ‘가져오기’, 카톡 ‘오늘 매출’)에 나온 상품 중 앱에 없는 것(코드로도, 이름 자동 연결로도 못 찾음)을 앱에 만들어요 — 이름·분류(`categoryName`)·판매가(`sellingPrice`, 없으면 금액÷수량)·단가(`unitCost`)·상품 코드, 태그 `빅솔론 자동 등록`, ‘빅솔론 반영 필요’ 없이. 판매 저장 전에 만들어서 그 판매가 바로 재고에 반영돼요. 한계: 한 번도 안 팔린 상품은 안 들어오고, **바코드는 매출 응답에 없어서 비어 있어요**.
- **바뀐 판매가·이름 따라가기**(`followBixolonChanges`, 2026-12-05, 공식 매출 API만): 판매를 받을 때마다(판매 바로 보기·가져오기·카톡 ‘오늘 매출’) 빅솔론 상품 코드로 찾은 앱 상품의 **판매가(`sellingPrice`)·이름**이 다르면 앱도 바꿔요. ‘반영 필요’ 상품(앱에서 고치고 아직 안 올림)은 건드리지 않고, 바꾼 값은 빅솔론에서 온 거라 반영 시각도 같이 맞춰 ‘반영 필요’가 안 생겨요. 읽은 뒤 앱에서 고쳐졌으면(`kiosk_changed_at` 다름) 덮지 않아요. 여러 날이면 가장 최근 날 값. **분류는 안 바꿔요** — 매출 응답 분류 이름(`인형 B`)과 상품 목록 엑셀(`B 인형`) 모양이 달라서(아래 A/B 정산 참고). 판매가는 금액÷수량을 쓰지 않아요(할인 섞임). 한계: 안 팔린 상품은 못 봐요 → 매일 아침 ‘상품 목록 자동 맞추기’(아래)가 전체를 맞춰요.
- 바코드 채우기: 스캔 화면에서 앱에 없는 바코드를 찍으면 **‘이미 있는 상품에 붙이기’**(바코드가 빈 상품 검색 → 붙이기, 원래 깨끗했으면 ‘반영 필요’로 안 바꿈). 한꺼번에는 빅솔론 상품정보 엑셀을 ‘엑셀 가져오기’(상품 코드로 맞춤).
- 앱 화면: 새 상품 등록 맨 위에 “판매할 상품은 빅솔론에 먼저 등록” 안내, 상품 목록 ‘🆕 빅솔론에서 온 상품 N’ 필터, 매출 화면 “빅솔론 상품 N개를 앱에 자동 등록했어요”.
- **빅솔론 문의 거리**: 외부 API로 ① 상품 목록 조회(코드·이름·분류·판매가·바코드·사용 여부) ② 상품 등록·수정 ③ 재고 ④ 대량작업 업로드가 되는지, 호출 한도, 바코드 칸 형식(숫자만? 길이?), 히엘페이 리더기가 QR(2D)도 읽는지. 매장관리자 앱/관리자 화면 API를 뜯어 쓰는 건 빅솔론이 2026-11-10에 “문서의 외부 API만” 쓰라고 해서 하지 않음 — 단, 상품 목록은 API가 없다고 해서 2026-12-05 사장님 결정으로 **관리자 사이트 로그인으로 상품정보 엑셀을 받아 매일 아침 자동 맞추기**(아래).

## 상품 목록 자동 맞추기 — 관리자 사이트 로그인, 매일 아침 (2026-12-05 사장님 결정)

- 빅솔론이 **상품 목록 외부 API는 없다**고 답해서, 사장님이 관리자 사이트 상품 관리 → ‘엑셀 다운로드’를 누르는 것과 같은 요청을 서버가 대신 해요(`src/lib/server/bixolon-admin.ts`). 2026-11-10 빅솔론 답변(“관리자 화면 API 말고 문서의 외부 API만”)과 어긋나는 걸 알고 사장님이 정함 — 그래서 **하루 한 번**(+ 엑셀 화면 ‘지금 맞추기’), 한 번에 로그인 → 엑셀 1번 → 로그아웃. 매출은 지금처럼 공식 외부 API로만.
- 흐름(관리자 사이트 번들 `www.bixolon-pos.com/assets/index-*.js`, `goods-manager-query-*.js`에서 확인, API 주소 `https://api.bixolon-pos.com/api`):
  1. `POST /open/v2/auth/login` `{username, password, isAutoLoginEnabled:false, device:"WEB"}` → `{accessToken, agencyId, hqId, brandId, shopId, passwordChangeRequired, …}` (웹 로그인엔 문자 인증 단계 없음 — `/open/v2/auth/otp`·`sms`는 아이디 찾기 등)
  2. `POST /v2/master/goods/excel/download` `{goodsIds:null}` + `Authorization: Bearer {accessToken}` + `agency-id`·`hq-id`·`brand-id`·`shop-id` → 상품정보 엑셀(.xlsx, 대량작업 양식과 같은 16칸, 상품 코드 포함)
  3. (사진, 2026-12-05) `GET /v2/master/goods` → 상품 목록 배열 `[{id, code, barcode, imageFileId, …}]`(상품 관리 화면을 처음 열 때와 같은 요청, 분류 없이 전체) → 받아야 할 상품만 `GET /v2/master/goods/{id}/image`(사진 한 장, 없으면 빈 응답·404)
  4. `POST /open/v2/auth/logout`
- **언제**: 한국 아침 6시 이후 첫 호출에 하루 한 번(`dailyGoodsSync`, `src/lib/server/goods-sync.ts`). 부르는 곳 둘 — 매출 알림 10분 확인(`/api/cron/sales`, Supabase pg_cron, 매출 알림이 켜져 있을 때)이 `after()`로, 그리고 Vercel 예약 `/api/cron/goods`(`vercel.json` `17 21 * * *` UTC = 한국 6시대, `CRON_SECRET` 필요). 먼저 온 쪽이 하고 나머지는 ‘오늘 함’으로 넘어가요. 실패하면 1시간 뒤 한 번 더, **하루 2번까지만**(비밀번호가 틀렸을 때 계정이 잠기지 않게) — 두 번째도 실패하면 웹 푸시로 알림.
- **무엇을 맞추나**(`applyGoodsFile`): 빅솔론에 새로 생긴 상품 → 앱에 등록(태그 `빅솔론 자동 등록`, 재고 0). 있는 상품은 이름·분류·판매가·사용·재고 사용·바코드·상품 코드·외국어 이름/설명 중 **다른 칸만** 바꾸고 반영 시각을 맞춰 ‘반영 필요’가 안 생겨요. 읽은 뒤 앱에서 고쳐졌으면(`kiosk_changed_at` 다름) 덮지 않아요. **원가·재고·구매처는 안 건드림**(원가 원본은 앱 원가표, 빅솔론 ‘상품단가’엔 판매가가 있을 수도). 앱에만 있는 상품은 지우지 않아요.
- **앱에서 고친 값 지키기**: ‘반영 필요’ 상품(앱에서 고치고 아직 빅솔론에 안 올림)인데 빅솔론 값과 다르면 건너뛰어요(`planImport` `keepAppEdits`). 값이 같으면 반영 완료로만. 수동 엑셀 가져오기에도 같은 토글(기본 켬).
- 기록: `pos_sync_runs`에 `source = 'bixolon-goods'`(fetched = 파일 줄, inserted = 새 상품, applied = 수정, unmatched = 건너뜀, error = 실패 이유나 건너뜀 목록). 매출 가져오기 기록(`source = 'bixolon'`)과 섞이지 않게 앱의 매출 기록 목록은 `bixolon`만 읽어요.
- 화면: **엑셀 · 빅솔론** 맨 위 ‘빅솔론 상품 자동 맞추기’ 카드 — 마지막 결과(새 상품·수정·건너뜀, 실패 이유), 관리자 **‘지금 맞추기’**(`POST /api/pos/goods`, 빅솔론에서 상품을 새로 등록한 직후처럼 아침까지 기다리기 싫을 때). 알림: 새 상품이 생겼거나 못 맞춘 상품이 있을 때만 웹 푸시(‘반영 필요’라 건너뛴 건 매일 알리지 않아요).
- Vercel 환경변수: `BIXOLON_LOGIN_ID`, `BIXOLON_LOGIN_PASSWORD`(**Sensitive**). 비밀번호를 바꾸면 여기도 바꾸고 Redeploy. 둘 다 없으면 자동 맞추기는 꺼져 있어요.
- **상품 사진 받기** (`src/lib/server/goods-photos.ts`, 2026-12-05 사장님 결정, 스키마 **v20**): 상품정보 엑셀엔 사진 칸이 없고 관리자 사이트도 한꺼번에 받는 기능이 없어서, 맞추기가 끝난 뒤 **같은 로그인으로** 목록(1번) → 사진을 한 장씩.
  - 받는 것: 빅솔론에 사진이 있고(`imageFileId`), 앱 상품(상품 코드, 없으면 바코드로 찾음)에 **사진이 없거나**, 예전에 빅솔론에서 받은 사진(`bixolon/…`)인데 빅솔론 사진 번호가 바뀐 것. 사진 없는 상품 먼저, 그 안에선 최근 등록 먼저(NEW 상품이 먼저 사진을 받아요).
  - 안 받는 것: 사장님이 앱에서 넣은 사진이 있는 상품(그게 우선 — 받는 동안 넣어도 덮지 않고 받은 파일을 지워요), `products.kiosk_image_id`가 지금 사진 번호와 같은 상품(이미 받았거나, 받아 봤는데 사진이 없던 것 — 그래서 **앱에서 사진을 지우면 다시 안 넣어요**).
  - 양: **하루 100장**(`BIXOLON_PHOTOS_PER_DAY`, 못 받은 것도 요청이라 같이 셈), 사이에 0.6초 쉼. 처음 한 번은 며칠에 나눠 받고, 그다음엔 새 상품·바뀐 사진만. 빅솔론이 403·429로 막거나 답이 늦으면 그날은 바로 멈춰요(남은 건 다음 날).
  - 저장: `sharp`로 1200px 안, JPEG(흰 바탕 — 키오스크 PNG는 배경이 투명한 경우가 많아서) → Storage `product-images/bixolon/{상품 id}-{사진 번호}.jpg`, 사진이 바뀌면 옛 파일은 지워요. `image_path`는 `kiosk_changed_at` 트리거 칸이 아니라 ‘반영 필요’가 안 생겨요.
  - 시간: 매일 자동은 사진에 200초까지(`/api/cron/goods`·`/api/cron/sales` `maxDuration = 300`), 엑셀 화면 ‘지금 맞추기’는 25초까지(나머지는 다음 날 아침). v20 전이면 사진은 건너뛰고 “DB 업데이트(v20)가 필요해요”.
  - 기록: `pos_sync_runs` `source = 'bixolon-images'` — fetched = 받을 사진(시작할 때), inserted = 받은 사진, unmatched = 못 받은 사진, applied = 남은 사진, error = 안내·못 받은 상품. 엑셀 화면 카드에 ‘사진: 받은 사진 n장 · 남은 m장’.
- 주의: 관리자 사이트가 바뀌면 멈출 수 있어요(엑셀 대신 다른 것이 오면 “화면이 바뀌었을 수 있어요” 오류). 403/429는 빅솔론 방화벽. 이 계정은 키오스크 판매가까지 바꿀 수 있는 계정이라 값은 Vercel에만. 매장 노트북 중계 프로그램은 필요 없음(Vercel이 직접) — 빅솔론이 서버 로그인을 막으면 그때 노트북에서 받는 방식을 검토.
- 체험 모드: 빅솔론에 접속하지 않고 예시 결과만 남겨요.

## 관리자 사이트 로그인으로 가능해 보이는 것 — 조사만 (2026-12-05)

사용자: “관리자 사이트 로그인으로 가능해 보이는 것들 정리해보자”. **공개된 화면 파일(JS 번들)만 읽어서** 정리했어요 — 로그인도, `api.bixolon-pos.com` 호출도 하지 않았어요. 그래서 **우리 매장 계정으로 실제 되는지는 아무것도 확인 안 됨**(메뉴·권한은 서버가 정해요). 지금 쓰는 건 여전히 상품 엑셀·목록·사진뿐이고, 아래는 사장님이 고르면 그때 하나씩 확인하는 후보예요.

공통: 주소 `https://api.bixolon-pos.com/api` + 로그인 토큰(`Authorization: Bearer`) + `shop-id` 등 머리말. 공식 화면은 주기적으로 묻지 않아요(자동 새로고침 없음) → 자주 부르는 프로그램은 눈에 띄어요. 로그인에는 **계정 잠금**(틀린 횟수)·**OTP(2단계 인증)** 장치가 있어서, 빅솔론이 이 계정에 OTP를 켜면 서버 로그인은 그날로 멈춰요.

**읽기만 (위험 낮음 — 하루 한 번, 지금 로그인에 얹을 수 있는 것)**

| 무엇 | 주소 | 쓸모 |
| --- | --- | --- |
| 결제수단·카드 승인 내역 | `GET v2/sales/payment` (승인번호·카드사·승인 시각·금액), `GET /v2/sales/{id}` | **히엘페이 승인내역과 상품을 맞추기**(공식 API엔 승인번호가 없어요), 카드사별 합계 |
| 빅솔론 쪽 재고·이동 기록 | `GET /v2/stock`, `/v2/stock/history`, `/v2/stock/period` | 빅솔론에서도 재고 관리를 쓴다면 앱 재고와 맞춰 보기 (안 쓰면 쓸모 없음) |
| 프린터 상태 | `GET v2/extra/mdm/printer/status` (정상·커버 열림·용지 없음·용지 임박·오프라인) | **영수증 용지 떨어짐 알림** — 무인 매장에 딱. 단, 프린터가 빅솔론 원격 관리(MDM)에 등록돼 있어야 나와요 |
| 상품 수정 이력 | `GET /v2/master/goods/history` | 누가·언제 값을 바꿨는지 (POS·웹·엑셀·외부) |
| 매출 요약 | `v2/sales/summary/day·weekday·time/order·month`, `/summary/payment`, `/analysis/goods/category`, `/goods/margin/month` | 시간대·요일·분류별 — 대부분 공식 영수증 API로 우리가 직접 계산할 수 있어 굳이 안 써도 돼요 |
| 품절·준비중 상태 읽기 | `GET /v2/master/goods/status` | 키오스크에 뭐가 품절로 떠 있는지 |

**쓰기 (키오스크가 바뀜 — 하나하나 사장님 결정 + 실제 확인 뒤에만)**

| 무엇 | 주소 | 쓸모 / 위험 |
| --- | --- | --- |
| 품절·준비중 걸기 | `POST /v2/master/goods/status` (`isSoldOut`·`isPreparing`) | 앱 재고가 0이면 키오스크에서 자동 품절. 작고 되돌릴 수 있지만, 재고 숫자가 틀리면 **팔 수 있는 걸 막아요** |
| 상품 값 바로 고치기 | `POST /v2/master/goods` (`{goods:[행]}`) | 대량작업 엑셀 올리기를 대신. **행 전체를 보내는 방식**이라 빠뜨린 칸이 지워질 수 있어 가장 위험 |
| 상품 엑셀 올리기 | `POST /v2/master/goods/excel`(읽기만) → `/excel/data`(적용) | 지금 손으로 하는 대량작업을 자동으로. 2단계라 적용 전 오류를 볼 수 있음 |
| 상품 사진 올리기 | `POST /v2/master/goods/{id}/image` | 앱에서 찍은 사진을 키오스크에도 |
| 가격 예약 변경 | `/v2/master/goods/batch` | 세일을 정한 시각에 시작·끝 |
| 키오스크 프로그램 다시 켜기 | `PATCH /v2/master/device/restart` (`PROGRAM`/`SYSTEM`) | 멈춘 키오스크를 가지 않고 살리기. **결제 중이면 끊겨요** |
| 키오스크 설정·터치키 | `PATCH /v2/master/device/kiosk/{id}`, `touch-key` | 대기 화면·문구·메뉴 배치 |
| 빅솔론 재고 쓰기 | `PUT /v2/stock`, `/adjustment` | 앱 재고를 빅솔론에. ‘재고 없으면 판매 불가’ 설정이면 틀린 0이 판매를 막음 |
| 할인·쿠폰·회원·문자 | `/v2/master/discount…`, `/v2/customer…`, `/v2/extra/sms/send` | 문자는 발신번호 승인·충전 필요 |

- 없는 것: 카드 **정산·입금 예정** 화면(히엘페이 쪽), 키오스크 **켜짐/꺼짐** 조회, 가게 영업시간 설정(상품별 판매 시간만).
- 연동 키 발급은 `POST /v2/external/key` — 화면의 ‘외부 연동 키 발급’과 같은 것(다시 발급해도 예전 키는 그대로).
- 추천 순서(사장님이 원하면): ① 프린터 상태 읽기(용지 알림) → ② 카드 승인 내역 읽기(히엘페이 맞추기) → 쓰기는 ③ 품절 걸기부터. 어느 것이든 **처음엔 한 번 불러 응답 모양부터 확인**하고, 하루 한 번(또는 버튼을 눌렀을 때만) 범위를 지켜요.
- 조사 자료: 화면 묶음 276개에서 주소 554개·화면 234개를 뽑음(작업 폴더에만, 저장소엔 안 넣음).

## CCTV 관리 (2026-12-05, 사용자 문의)

- 매뉴얼: https://asp-manual.notion.site/010205 (‘CCTV 관리’) — 메뉴 **운영 관리 → 매장 정보 → CCTV 관리**, 매장 계정만.
  순서: 왼쪽 위 **HUB 등록** → 정보 입력 → 저장 → 그 HUB를 골라 채널 목록 위 **추가하기** → 채널 입력 → 저장. (매뉴얼 그림은 `img.notionusercontent.com`이라 작업 환경에서 못 열어 칸별 설명은 미확인)
- 입력 칸(IP·포트·아이디·비밀번호·경로)과 매장관리자 앱 ‘웹캠 주소 등록’은 RTSP 주소 `rtsp://아이디:비밀번호@IP:포트/경로`를 나눠 넣는 것. 포트 보통 554, 경로는 제조사마다 다름.
- 포포하우스: 카메라 1대, 키오스크에 붙어 있음 → 빅솔론이 매장 안 기기로 영상을 받는 방식으로 보임(사용자). 넣을 IP는 **영상을 내보내는 카메라의 매장 안 IP**(192.168…). 공유기에서 고정 IP(DHCP 고정 할당) 권장.
- 카메라 = **TP-Link Tapo C100/C110류 와이파이 카메라**(사진, 키오스크 위). 빅솔론 칸: IP = Tapo 앱 → 카메라 설정 → 기기 정보의 IP, 포트 554, 아이디·비밀번호 = Tapo 앱 → 고급 설정 → **카메라 계정**(TP-Link 로그인과 별개), 경로 `stream1`(고화질)/`stream2`(저화질). 새 펌웨어는 고급 설정의 ‘타사 호환(Third-Party Compatibility)’을 켜야 RTSP가 열려요. 카메라·키오스크가 같은 공유기에 있어야 해요.
