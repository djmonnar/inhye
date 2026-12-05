# 로딩 줄이기 (2026-12-06)

사용자: “이제 로딩을 최대한 줄이는 일을 하고 싶어”. 어디서 시간이 가는지 재 보고 큰 것부터 고쳤어요.

## 찾은 원인과 고친 것

| 원인 | 어떻게 알았나 | 고친 것 |
| --- | --- | --- |
| **서버 기능(`/api/...`)이 미국(iad1)에서 돌았어요.** DB(Supabase)·빅솔론·사용자는 한국이라, API 하나가 한국→미국→한국(DB 여러 번)→미국→한국을 오갔어요 | Vercel 배포 정보 `regions: ["iad1"]` | `vercel.json` **`"regions": ["icn1"]`**(서울). Hobby는 한 곳만 고를 수 있어요 |
| **상품·구매처 상세가 누를 때마다 서버를 다녀왔어요.** `/products/[id]`·`/products/[id]/edit`·`/suppliers/[id]`가 ‘요청 때 서버에서 그리는 화면’(ƒ)이라 미리 받아 두지도 못하고(Next 문서: dynamic page = prefetch 안 됨·누를 때 서버 왕복), 상품 목록을 보기만 해도 줄마다 서버 함수가 불렸어요 | 빌드 결과의 `ƒ` 표시 + 브라우저에서 요청 세기(목록 한 화면에 `…/products/:id?_rsc` 14번, 누르면 1번 더) | **정적 화면 + `?id=`**: `/products/view?id=`, `/products/edit?id=`, `/suppliers/view?id=`. 링크는 `src/lib/links.ts`(`productHref`·`productEditHref`·`supplierHref`)로만. 예전 주소는 `next.config.ts` `redirects()`가 새 주소로(카톡에 남은 링크·즐겨찾기) |
| **앱을 열 때마다 데이터를 처음부터 받았어요.** 받은 데이터는 메모리에만 있어서 앱을 닫으면 사라졌어요 | `providers.tsx`(저장 없음) | **기기에 저장해 두고 먼저 보여 주기** — `src/lib/queryPersist.ts`(IndexedDB `popo-cache`) + `PersistQueryClientProvider`. 보여 준 뒤 늘 하던 대로 새로 받아 바꿔요 |
| **로그인 확인이 끝날 때까지 포포만 떠 있었어요**(세션 읽기 + 프로필 조회) | `(app)/layout.tsx`의 `loading` | **마지막 사용자를 기억**(`src/lib/userCache.ts`, `popo.user`)해 화면부터 그리고 뒤에서 확인 |
| 홈이 상품을 다 받을 때까지 통째로 로딩 | `page.tsx` | 인사·빠른 실행 버튼은 바로, 숫자·알림만 받은 뒤 |
| 매출·영수증 화면이 들어갈 때마다 빅솔론에서 새로 받을 때까지 빈 화면 | `useState` + `useEffect`로 직접 받음 | `useQuery`(`pos-live`·`pos-receipts`, 날짜별)로 — 지난 결과 먼저, 뒤에서 새로 받기. **빅솔론 호출은 늘지 않게** `staleTime` 1분(서버도 1분 동안 같은 결과)·`refetchOnWindowFocus: false`·`retry: false` |
| 상품 목록이 수백 줄을 한꺼번에 그림 | 상품 394개 | 줄마다 `content-visibility: auto`(화면 밖 줄은 그리기를 미룸) |

## 잰 숫자

작업 환경에서 **가짜 Supabase(응답마다 0.3초 지연)** + 상품 394개로 잰 값이에요(Playwright, Pixel 7 크기, 3번 중 가운데). 진짜 폰·통신 상태에선 다르지만 전후 차이는 같은 방향이에요.

| | 전 | 후 |
| --- | --- | --- |
| 앱 다시 열기 → 홈 숫자 보임 | 872ms | 256ms |
| 상품 화면 바로 열기 → 첫 상품 보임 | 917ms | 303ms |
| 상품 목록 한 화면 — 서버 함수 호출 | 14번(줄마다) | 0번 |
| 목록에서 상품 누름 — 서버 함수 왕복 | 1번(끝나야 화면이 바뀜) | 0번(50~110ms) |

‘전’의 상품 누름은 작업 환경에선 서버가 같은 컴퓨터라 빨랐지만(0.2초), 운영에선 그 왕복이 미국까지였어요.

## 배포 뒤 확인 (2026-12-06 새벽, 커밋 d478599)

- Vercel 배포 정보 `regions: ["icn1"]`, `/api/version` 응답의 `x-vercel-id`에 `icn1`(서버 기능이 서울에서 돎).
- 예전 주소 `/products/{id}/edit` → `/products/edit`(정적 화면, `x-vercel-cache: PRERENDER`)로 넘어감.
- **서울 서버에서도 빅솔론이 받아 줘요**: 배포 뒤 첫 10분 확인(`/api/cron/sales`)이 오류 없이 끝남(`sales_alert_state.last_error` 없음). 확인이 끝난 시각이 예약 시각 +2.1초(미국) → +1.3초(서울, 새 서버 첫 호출) — 한 번씩 본 값이에요.
- 아직 안 본 것: 진짜 폰에서의 체감, 서울 서버에서 관리자 사이트 로그인(매일 아침 상품 맞추기·올리기) — 다음 아침 기록(`pos_sync_runs`)을 보고, 막히면 `regions`를 되돌리기.

## 기기에 저장하는 규칙 (`queryPersist.ts`)

- **사용자마다 따로**: 저장할 때 사용자 id를 같이 적고, 꺼낼 때 지금 사용자와 다르면 버려요. **로그아웃하면 지워요.** 서버가 “로그인 안 됨”이라고 하면(세션 만료) 그때도 지워요.
- **자동 로그인을 끈 기기엔 저장 안 해요**(탭을 닫으면 로그인도 풀리는 공용 기기).
- **저장하는 조회**(`PERSIST_KEYS`, queryKey 첫 칸): `products`·`suppliers`·`moves`·`orders`·`sources`·`barcode-issues`·`label-design`·`pos`·`pos-live`·`pos-receipts`·`kakao`·`kakao-bot`·`logen`·`alerts`.
  **저장 안 하는 것**: `cctv`·`print-jobs`·`print-stations`(실시간이어야 함), `members`(직원 목록). 새 조회를 저장하려면 이 목록에 넣어요.
- 일주일 넘게 새로 안 받은 조회는 저장에서 빠져요(날짜별 매출·상품별 기록이 끝없이 쌓이지 않게). 저장분 전체도 7일(`CACHE_MAX_AGE`)이 지나면 안 꺼내요.
- 저장 모양을 바꾸면 `CACHE_VERSION`을 올려요(기기의 지난 저장분을 한 번 버려요).
- 그래서 `gcTime`은 하루(기본 5분이면 꺼내자마자 버려져요). `staleTime` 30초는 그대로 — **30초 안에 받은 건 다시 안 받고**, 그보다 오래된 건 보여 준 뒤 바로 새로 받아요.
- 체험 모드는 안 써요(데이터가 이미 이 기기에 있어요).
- 주문에는 손님 이름·전화가 있어요 → 기기에 남는 건 **로그인돼 있는 동안만**(위 규칙). 로그인 정보(`popo.auth`)가 이미 같은 기기에 있어서 새로 생기는 위험은 아니에요.

## 기억해 둔 사용자 (`userCache.ts`)

- `popo.user` = `{ id, username, display_name, role }`. 자동 로그인이면 localStorage, 아니면 sessionStorage(로그인 정보와 같은 곳).
- 여기 적힌 역할은 **화면을 고르는 데만** 써요. 실제 권한은 DB(RLS)와 서버(`requireAdmin` 등)가 따로 확인해요 — 값을 손으로 고쳐도 관리자 버튼만 보일 뿐 되는 건 없어요.
- `store().getUser()`는 이제 **확인을 못 했을 때(인터넷 끊김) 던져요** — null(로그아웃)과 구분해서, 인터넷이 잠깐 끊겨도 로그인 화면으로 튕기지 않아요. 프로필을 못 읽었을 때 ‘승인 대기’로 잘못 보이던 것도 같이 고쳐졌어요.

## 지킬 것

- **`[id]` 같은 동적 화면을 새로 만들지 않기** — 누를 때마다 서버를 다녀와요. `?id=` + `useSearchParams()`(`<Suspense>` 안에서)로. `npm run build` 결과에서 화면은 전부 `○`여야 해요(`ƒ`는 `/api/...`만).
- 상품·구매처 링크는 `src/lib/links.ts` 함수로.
- 서버 위치는 서울(`icn1`). DB·빅솔론·카카오가 다 한국이라 옮기지 않기.
- 빅솔론을 부르는 조회는 `refetchOnWindowFocus: false`(화면에 돌아올 때마다 부르지 않게).

## 아직 안 한 것 (후보)

- **상품 사진 작은 판**: 지금은 목록의 64px 칸에도 원본(빅솔론 사진은 1200px)을 그대로 받아요. 사진이 거의 없어서(2장) 미뤘는데, 빅솔론 사진 받기(v20)로 수백 장이 들어오면 목록이 무거워져요 → 올릴 때·받을 때 작은 판을 같이 만들어 두기(또는 Vercel 이미지 최적화 — Hobby 한도 확인).
- API마다 로그인 확인이 Supabase를 두 번 다녀와요(`auth.getUser` + `profiles`). 서울로 옮긴 뒤엔 작아서 그대로 뒀어요.
- 탭에 돌아올 때마다 프로필을 다시 읽어요(supabase-js가 `SIGNED_IN`을 다시 알려서). 화면을 막지는 않아요.
