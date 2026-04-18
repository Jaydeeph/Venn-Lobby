'use client';

import { useState, type FormEvent } from 'react';
import { AlertCircle, Check, ExternalLink, Loader2 } from 'lucide-react';
import { useApiKeyStore } from '@/stores/api-key';
import { STEAM_API_KEY_HEADER } from '@/lib/steam-api';

type Status = 'idle' | 'validating' | 'error';

interface Props {
  onSaved?: () => void;
}

export function ApiKeySetup({ onSaved }: Props = {}) {
  const setApiKey = useApiKeyStore((s) => s.setApiKey);
  const [value, setValue] = useState('');
  const [status, setStatus] = useState<Status>('idle');
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    const trimmed = value.trim();
    if (!trimmed) return;

    setStatus('validating');
    setError(null);

    try {
      const res = await fetch('/api/validate-key', {
        method: 'POST',
        headers: { [STEAM_API_KEY_HEADER]: trimmed },
      });
      const body = (await res.json()) as { ok?: true; error?: string; code?: string };

      if (res.ok && body.ok) {
        setApiKey(trimmed);
        onSaved?.();
        return;
      }

      if (body.code === 'INVALID_API_KEY') {
        setError(
          'Steam rejected that key. Double-check for typos, and make sure you copied the whole thing.',
        );
      } else if (body.code === 'RATE_LIMITED') {
        setError('Steam is rate-limiting us right now. Wait a minute and try again.');
      } else {
        setError(body.error ?? 'Validation failed for an unknown reason.');
      }
      setStatus('error');
    } catch {
      setError("Couldn't reach the server. Check your connection and try again.");
      setStatus('error');
    }
  }

  const isValidating = status === 'validating';

  return (
    <div className="rounded-xl border border-zinc-800 bg-zinc-900/50 p-6 sm:p-8">
      <h2 className="text-xl font-semibold text-zinc-50">Get started: add your Steam API key</h2>
      <p className="mt-2 text-sm text-zinc-400">
        VennLobby needs your own Steam API key to read your game library. It stays in your browser —
        we never store it on our server.
      </p>

      <ol className="mt-6 space-y-3 text-sm text-zinc-300">
        <li className="flex gap-3">
          <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-zinc-700 text-xs font-medium text-zinc-400">
            1
          </span>
          <span>
            Open{' '}
            <a
              href="https://steamcommunity.com/dev/apikey"
              target="_blank"
              rel="noreferrer noopener"
              className="inline-flex items-center gap-1 text-sky-400 hover:underline"
            >
              steamcommunity.com/dev/apikey
              <ExternalLink className="h-3 w-3" aria-hidden="true" />
            </a>
            . Sign in if you&apos;re not already.
          </span>
        </li>
        <li className="flex gap-3">
          <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-zinc-700 text-xs font-medium text-zinc-400">
            2
          </span>
          <span>
            Enter any domain (e.g. <code className="rounded bg-zinc-800 px-1">localhost</code>),
            agree to the terms, and click <strong>Register</strong>.
          </span>
        </li>
        <li className="flex gap-3">
          <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-zinc-700 text-xs font-medium text-zinc-400">
            3
          </span>
          <span>Copy the long alphanumeric string next to &quot;Key&quot; and paste it below.</span>
        </li>
      </ol>

      <form onSubmit={handleSubmit} className="mt-6 space-y-3">
        <label htmlFor="api-key" className="block text-sm font-medium text-zinc-300">
          Your Steam API key
        </label>
        <input
          id="api-key"
          name="apiKey"
          type="text"
          autoComplete="off"
          spellCheck={false}
          inputMode="text"
          placeholder="e.g. 0123456789ABCDEF0123456789ABCDEF"
          value={value}
          onChange={(e) => {
            setValue(e.target.value);
            if (status === 'error') setStatus('idle');
          }}
          disabled={isValidating}
          className="w-full rounded-md border border-zinc-700 bg-zinc-950 px-3 py-2 font-mono text-sm text-zinc-100 placeholder-zinc-600 focus:border-sky-500 focus:outline-none focus:ring-1 focus:ring-sky-500 disabled:opacity-60"
        />

        {error && (
          <div
            role="alert"
            className="flex items-start gap-2 rounded-md border border-red-900/50 bg-red-950/30 p-3 text-sm text-red-300"
          >
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{error}</span>
          </div>
        )}

        <button
          type="submit"
          disabled={isValidating || !value.trim()}
          className="inline-flex items-center justify-center gap-2 rounded-md bg-sky-500 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-sky-400 focus:outline-none focus:ring-2 focus:ring-sky-500 focus:ring-offset-2 focus:ring-offset-zinc-900 disabled:cursor-not-allowed disabled:opacity-60"
        >
          {isValidating ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              Validating with Steam…
            </>
          ) : (
            <>
              <Check className="h-4 w-4" aria-hidden="true" />
              Validate &amp; save
            </>
          )}
        </button>
      </form>
    </div>
  );
}
