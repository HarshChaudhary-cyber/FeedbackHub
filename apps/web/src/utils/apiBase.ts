export const API_BASE_URL =
  (import.meta as { env?: { VITE_API_URL?: string } }).env?.VITE_API_URL ||
  'http://localhost:4000/api/v1';

export const ACTIVE_COMPANY_STORAGE_KEY = 'fh_active_company_slug';

export function getActiveCompanySlug(): string | null {
  try {
    return window.localStorage.getItem(ACTIVE_COMPANY_STORAGE_KEY);
  } catch {
    return null;
  }
}

export function setActiveCompanySlug(slug: string): void {
  try {
    window.localStorage.setItem(ACTIVE_COMPANY_STORAGE_KEY, slug);
  } catch {
    // Ignore storage quota or SSR access issues
  }
}

export function getTenantHeaders(): Record<string, string> {
  const activeSlug = getActiveCompanySlug();
  return activeSlug ? { 'x-dev-tenant-slug': activeSlug } : {};
}

export function buildQueryString(
  params: Record<string, string | number | boolean | undefined | null>
): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null || value === '') {
      continue;
    }
    search.set(key, String(value));
  }
  const qs = search.toString();
  return qs ? `?${qs}` : '';
}

export async function extractApiErrorMessage(
  response: Response,
  fallback: string
): Promise<string> {
  try {
    const data = await response.json();
    if (typeof data?.message === 'string' && data.message.trim()) {
      return data.message;
    }
    if (Array.isArray(data?.message) && data.message.length > 0) {
      return data.message.join(', ');
    }
    if (typeof data?.error === 'string' && data.error.trim()) {
      return data.error;
    }
  } catch {
    // Ignore non-JSON error payloads
  }
  return fallback;
}

export async function fetchTenantJson<T>(
  path: string,
  signal?: AbortSignal,
  init: RequestInit = {}
): Promise<T> {
  const response = await fetch(`${API_BASE_URL}${path}`, {
    ...init,
    signal,
    credentials: 'include',
    headers: {
      'Content-Type': 'application/json',
      ...getTenantHeaders(),
      ...(init.headers || {}),
    },
  });

  if (!response.ok) {
    const message = await extractApiErrorMessage(
      response,
      `Request failed (${response.status})`
    );
    throw new Error(message);
  }

  return response.json() as Promise<T>;
}
