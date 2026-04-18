import { useApiKeyStore } from '@/stores/api-key';
import { STEAM_API_KEY_HEADER } from '@/lib/steam-api';

export class MissingKeyError extends Error {
  constructor() {
    super('No Steam API key configured');
    this.name = 'MissingKeyError';
  }
}

export async function apiFetch(url: string, options: RequestInit = {}): Promise<Response> {
  const apiKey = useApiKeyStore.getState().apiKey;
  if (!apiKey) throw new MissingKeyError();

  const headers = new Headers(options.headers);
  headers.set(STEAM_API_KEY_HEADER, apiKey);

  return fetch(url, { ...options, headers });
}

export interface ApiErrorBody {
  error: string;
  code: string;
}

export async function readJsonOrError<T>(res: Response): Promise<T> {
  if (!res.ok) {
    let body: Partial<ApiErrorBody> = {};
    try {
      body = await res.json();
    } catch {
      // fall through
    }
    throw new ApiError(body.error ?? `Request failed with ${res.status}`, body.code ?? 'HTTP_ERROR', res.status);
  }
  return (await res.json()) as T;
}

export class ApiError extends Error {
  readonly code: string;
  readonly status: number;

  constructor(message: string, code: string, status: number) {
    super(message);
    this.name = 'ApiError';
    this.code = code;
    this.status = status;
  }
}
