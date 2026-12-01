import { Capacitor } from '@capacitor/core';
import { handleOfflineApiRequest } from '../lib/offline-client';

export const AUTH_TOKEN_STORAGE_KEY = 'meridian_session_token_v1';

export const ENABLE_DEMO_ROLE_SWITCH =
  import.meta.env.DEV || import.meta.env.VITE_ENABLE_DEMO_ROLE_SWITCH === 'true';

const NATIVE_CANDIDATE_HOSTS = [
  'http://10.0.2.2:5173',
  'http://127.0.0.1:5173',
  'http://192.168.100.128:5173',
  'http://192.168.100.129:5173'
];

const LONG_RUNNING_POST_PATHS = new Set([
  '/api/v1/media/upload',
  '/api/v1/ai/purchase-intake',
  '/api/v1/ai/photo-batch-match',
  '/api/v1/ai/parse-order',
  '/api/v1/drive/import-folder'
]);

function isExtendedTimeoutPath(pathnameOnly: string, method: string): boolean {
  if (method === 'POST' && LONG_RUNNING_POST_PATHS.has(pathnameOnly)) return true;
  if (pathnameOnly.startsWith('/api/v1/drive/')) return true;
  return false;
}

let activeNativeHost: string = NATIVE_CANDIDATE_HOSTS[0];
let nativeHostVerified = false;
let nativeProbePromise: Promise<string> | null = null;
let rawFetchRef: typeof window.fetch | null = null;

function getRawFetch(): typeof window.fetch {
  if (rawFetchRef) return rawFetchRef;
  return window.fetch.bind(window);
}

export function getApiBaseUrl(): string {
  const envBase = import.meta.env.VITE_API_BASE_URL;
  if (envBase && typeof envBase === 'string' && envBase.trim() !== '') {
    return envBase.replace(/\/$/, '');
  }

  if (Capacitor.isNativePlatform()) {
    return activeNativeHost;
  }

  return '';
}

export function getApiUrl(endpoint: string): string {
  const cleanPath = endpoint.startsWith('/') ? endpoint : `/${endpoint}`;
  const base = getApiBaseUrl();
  return base ? `${base}${cleanPath}` : cleanPath;
}

export async function ensureApiHostReady(): Promise<string> {
  const envBase = import.meta.env.VITE_API_BASE_URL;
  if (envBase && typeof envBase === 'string' && envBase.trim() !== '') {
    return envBase.replace(/\/$/, '');
  }

  if (!Capacitor.isNativePlatform() || typeof window === 'undefined') {
    return '';
  }

  if (nativeHostVerified) {
    return activeNativeHost;
  }

  if (nativeProbePromise) {
    return nativeProbePromise;
  }

  const baseFetch = getRawFetch();
  nativeProbePromise = (async () => {
    const orderedHosts = [
      activeNativeHost,
      ...NATIVE_CANDIDATE_HOSTS.filter((h) => h !== activeNativeHost)
    ];
    for (const host of orderedHosts) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 1200);
      try {
        const res = await baseFetch(`${host}/api/v1/health`, {
          method: 'GET',
          signal: controller.signal
        });
        clearTimeout(timer);
        if (res.ok) {
          activeNativeHost = host;
          nativeHostVerified = true;
          return host;
        }
      } catch {
        clearTimeout(timer);
      }
    }
    return activeNativeHost;
  })().finally(() => {
    nativeProbePromise = null;
  });

  return nativeProbePromise;
}

function attachAuthHeader(init?: RequestInit): RequestInit {
  const headers = new Headers(init?.headers || {});
  if (!headers.has('Authorization')) {
    try {
      const token = localStorage.getItem(AUTH_TOKEN_STORAGE_KEY);
      if (token && token.trim()) {
        headers.set('Authorization', `Bearer ${token.trim()}`);
      }
    } catch {
      // ignore storage errors
    }
  }
  return {
    ...init,
    headers
  };
}

export function initApiInterceptor(): void {
  if (typeof window === 'undefined') return;
  const win = window as Window & { __meridianFetchWrapped?: boolean };
  if (win.__meridianFetchWrapped) return;
  win.__meridianFetchWrapped = true;

  const originalFetch = window.fetch.bind(window);
  rawFetchRef = originalFetch;

  window.fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    if (typeof input === 'string' && input.startsWith('/api/')) {
      const cleanPath = input.startsWith('/') ? input : `/${input}`;
      const pathnameOnly = cleanPath.split('?')[0];
      const method = (init?.method || 'GET').toUpperCase();
      const isLongRunningPost = isExtendedTimeoutPath(pathnameOnly, method);
      const enrichedInit = attachAuthHeader(init);

      if (!Capacitor.isNativePlatform() || import.meta.env.VITE_API_BASE_URL) {
        if (isLongRunningPost && !enrichedInit.signal) {
          const controller = new AbortController();
          const timer = setTimeout(() => controller.abort(), 45000);
          try {
            return await originalFetch(getApiUrl(cleanPath), {
              ...enrichedInit,
              signal: controller.signal
            });
          } finally {
            clearTimeout(timer);
          }
        }
        try {
          return await originalFetch(getApiUrl(cleanPath), enrichedInit);
        } catch {
          const offlineFallback = await handleOfflineApiRequest(cleanPath, enrichedInit);
          if (offlineFallback) return offlineFallback;
          throw new Error('Unable to reach MERIDIAN backend service.');
        }
      }

      if (isLongRunningPost) {
        const host = await ensureApiHostReady();
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 45000);
        try {
          return await originalFetch(`${host}${cleanPath}`, {
            ...enrichedInit,
            signal: enrichedInit.signal || controller.signal
          });
        } catch {
          const offlineFallback = await handleOfflineApiRequest(cleanPath, enrichedInit);
          if (offlineFallback) return offlineFallback;
          throw new Error('Unable to reach MERIDIAN backend service.');
        } finally {
          clearTimeout(timer);
        }
      }

      const orderedHosts = [
        activeNativeHost,
        ...NATIVE_CANDIDATE_HOSTS.filter((h) => h !== activeNativeHost)
      ];

      let lastError: unknown;
      for (const host of orderedHosts) {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 1200);
        try {
          const res = await originalFetch(`${host}${cleanPath}`, {
            ...enrichedInit,
            signal: enrichedInit.signal || controller.signal
          });
          clearTimeout(timer);
          activeNativeHost = host;
          nativeHostVerified = true;
          return res;
        } catch (err) {
          clearTimeout(timer);
          lastError = err;
        }
      }

      // If all candidate network hosts failed, serve via offline embedded store
      const offlineRes = await handleOfflineApiRequest(cleanPath, enrichedInit);
      if (offlineRes) {
        console.warn(`[MERIDIAN Offline] Fallback served for ${cleanPath}`);
        return offlineRes;
      }

      throw lastError instanceof Error
        ? lastError
        : new Error('Unable to reach MERIDIAN backend across emulator or LAN hosts.');
    }
    return originalFetch(input, init);
  };
}
