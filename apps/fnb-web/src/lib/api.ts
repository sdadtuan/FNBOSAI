const API = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:4100';

export type SessionUser = {
  id: string;
  fullName: string;
  email?: string;
  roleCode: string;
  tenantId: string;
  tenantCode: string;
  tenantName: string;
  branchIds: string[];
};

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
}

export async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  const token = getToken();
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(init.headers as Record<string, string> | undefined),
  };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(`${API}/api${path}`, { ...init, headers });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const message = Array.isArray(data.message) ? data.message.join(', ') : data.message;
    throw new Error(message || 'Có lỗi xảy ra');
  }
  return data as T;
}

export function vnd(n: number) {
  return new Intl.NumberFormat('vi-VN').format(n) + ' đ';
}
