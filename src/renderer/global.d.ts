import type { AppApi } from '../shared/types.ts';

declare global {
  interface Window {
    api: AppApi;
  }
}
