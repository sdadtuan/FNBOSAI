import { shouldRetryRequest } from './api-retry';

const API = '';

export type SessionUser = {
  id: string;
  fullName: string;
  email?: string;
  roleCode: string;
  tenantId: string;
  tenantCode: string;
  tenantName: string;
  branchIds: string[];
  branchId?: string;
  isPlatform?: boolean;
};

/** Carries the server error code (e.g. PLAN_LIMIT, FEATURE_DISABLED, SUBSCRIPTION_READ_ONLY). */
export class ApiError extends Error {
  code?: string;
  data: Record<string, unknown>;

  constructor(message: string, data: Record<string, unknown>) {
    super(message);
    this.code = typeof data.code === 'string' ? data.code : undefined;
    this.data = data;
  }
}

export function getToken() {
  if (typeof window === 'undefined') return null;
  return localStorage.getItem('fnb_token');
}

export function setSession(token: string, user: SessionUser) {
  localStorage.setItem('fnb_token', token);
  localStorage.setItem('fnb_user', JSON.stringify(user));
}

export function getUser(): SessionUser | null {
  if (typeof window === 'undefined') return null;
  const raw = localStorage.getItem('fnb_user');
  return raw ? (JSON.parse(raw) as SessionUser) : null;
}

export function clearSession() {
  localStorage.removeItem('fnb_token');
  localStorage.removeItem('fnb_user');
  if (typeof navigator !== 'undefined' && navigator.serviceWorker?.controller) {
    navigator.serviceWorker.controller.postMessage({ type: 'CLEAR' });
  }
  if (typeof caches !== 'undefined') {
    void caches.keys().then((keys) => Promise.all(keys.filter((key) => key.startsWith('fnbosai-pos-shell')).map((key) => caches.delete(key))));
  }
}

export async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  const token = getToken();
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(init.headers as Record<string, string> | undefined),
  };
  if (token) headers.Authorization = `Bearer ${token}`;
  let lastError: unknown;
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const res = await fetch(`${API}/api${path}`, { ...init, headers });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        const message = Array.isArray(data.message) ? data.message.join(', ') : data.message;
        throw new ApiError(message || 'Có lỗi xảy ra', data);
      }
      return data as T;
    } catch (err) {
      lastError = err;
      const network = err instanceof TypeError || (err instanceof Error && /failed to fetch/i.test(err.message));
      if (!network || attempt === 3 || !shouldRetryRequest(init.method, init.body)) break;
      await new Promise((r) => setTimeout(r, 200 * attempt));
    }
  }
  if (lastError instanceof Error && /failed to fetch/i.test(lastError.message)) {
    throw new Error('Mất kết nối API. Kiểm tra fnb-api cổng 4100 và web cổng 3201 rồi thử lại.');
  }
  throw lastError instanceof Error ? lastError : new Error('Có lỗi xảy ra');
}

export function vnd(n: number) {
  return new Intl.NumberFormat('vi-VN').format(n) + ' đ';
}

export async function downloadApi(path: string, filename: string) {
  const token = getToken();
  const res = await fetch(`${API}/api${path}`, {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  });
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    const message = Array.isArray(data.message) ? data.message.join(', ') : data.message;
    throw new Error(message || 'Không xuất được file');
  }
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}
