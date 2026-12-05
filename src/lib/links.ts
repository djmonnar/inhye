/**
 * 상품·구매처 화면 주소 (2026-12-06).
 * 예전 `/products/{id}`는 누를 때마다 서버를 다녀와야 열리는 화면이라(미리 받아 두지도 못해요) 느렸어요.
 * `?id=` 모양의 정적 화면으로 바꿔서 누르면 바로 열려요. 예전 주소는 next.config.ts 가 새 주소로 넘겨 줘요.
 * 상품·구매처로 가는 링크는 꼭 여기 함수로 만들어 주세요.
 */
export const productHref = (id: string) => `/products/view?id=${encodeURIComponent(id)}`;
export const productEditHref = (id: string) => `/products/edit?id=${encodeURIComponent(id)}`;
export const supplierHref = (id: string) => `/suppliers/view?id=${encodeURIComponent(id)}`;
