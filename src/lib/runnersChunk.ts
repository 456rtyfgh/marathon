/**
 * '러너' 창(RunnersPanel) 조각 받기. App 은 lazy(loadRunnersPanel) 로 쓰고,
 * 머리말 '러너' 에 마우스를 올리거나 휴대폰 메뉴를 열 때 prefetchRunnersPanel() 로 미리 받아 둔다.
 * 같은 import() 라 브라우저·번들러가 한 번만 받는다.
 */
export const loadRunnersPanel = () => import('../components/RunnersPanel');

let started = false;
/** 한 번만 실행. 실패는 무시(창을 실제로 열 때 lazy 가 다시 받는다) */
export function prefetchRunnersPanel(): void {
  if (started) return;
  started = true;
  loadRunnersPanel().catch(() => {
    started = false;
  });
}
