import type { ApiErrorEnvelope } from '@sslms/shared';

const BASE_URL = (import.meta.env.VITE_API_BASE_URL as string | undefined) ?? '/api/v1';

export class ApiClientError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly requestId?: string,
  ) {
    super(message);
    this.name = 'ApiClientError';
  }
}

export async function apiFetch<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  if (init.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  const res = await fetch(`${BASE_URL}${path}`, {
    ...init,
    headers,
    credentials: 'include',
  });

  if (!res.ok) {
    let payload: ApiErrorEnvelope | null = null;
    try {
      payload = (await res.json()) as ApiErrorEnvelope;
    } catch {
      // non-JSON response
    }
    throw new ApiClientError(
      res.status,
      payload?.error.code ?? 'INTERNAL_ERROR',
      payload?.error.message ?? res.statusText,
      payload?.error.requestId,
    );
  }
  return (await res.json()) as T;
}
