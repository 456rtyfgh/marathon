/**
 * 어디서 열렸나: 휴대폰 앱(Capacitor 껍데기) 안인지.
 * 앱에서는 후원·카카오페이·외부 결제 언급과 '곧 앱 출시' 안내를 숨긴다 (Apple 3.1.1 · Google Play 결제 정책).
 * 의존성 없이 껍데기가 넣어 주는 window.Capacitor 만 본다. 노드(테스트·프리렌더)에서도 안전하다.
 * 개발 서버에서만 주소에 ?app=1 이면 앱인 척한다 (배포 빌드에서는 import.meta.env.DEV 가 false 라 이 갈래가 빠진다).
 */
type CapWindow = { Capacitor?: { isNativePlatform?: () => boolean } };

/** 개발 서버 + 주소 ?app=1 */
const devAppMock = (): boolean => {
  if (!import.meta.env?.DEV) return false;
  try {
    return new URLSearchParams(location.search).get('app') === '1';
  } catch {
    return false;
  }
};

export const isApp = (): boolean => {
  try {
    if (typeof window === 'undefined') return false;
    if ((window as unknown as CapWindow).Capacitor?.isNativePlatform?.() === true) return true;
  } catch {
    return false;
  }
  return devAppMock();
};

/** 앱(Capacitor 껍데기) 안인지 — 소셜 로그인처럼 앱에서 외부 브라우저로 나가면 안 되는 기능을 숨길 때 쓴다. 개발 서버 ?app=1 도 같다 */
export const isNative = (): boolean => isApp();
