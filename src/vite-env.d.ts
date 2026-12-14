/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_SUPABASE_URL?: string;
  readonly VITE_SUPABASE_ANON_KEY?: string;
  readonly VITE_GA_ID?: string;
  /** 로그인 창에 보일 소셜 로그인: "kakao,google" (Supabase 에 공급자 키를 넣은 것만, 기본 빈 값) */
  readonly VITE_AUTH_PROVIDERS?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}

/** 목록 파일 주소 /d/<hash>.json (vite.config.ts 의 define, scripts/data-split.mjs) */
declare const __DATA_LIST_URL__: string;
declare const __DATA_SOUV_URL__: string;
