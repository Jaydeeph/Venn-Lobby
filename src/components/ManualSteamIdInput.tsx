'use client';

import { useState, type FormEvent } from 'react';
import { Loader2, Plus } from 'lucide-react';
import { apiFetch, ApiError, MissingKeyError, readJsonOrError } from '@/lib/api-client';

export interface ManualEntry {
  steamId: string;
}

interface Props {
  onAdd: (entry: ManualEntry) => void;
  forbidSteamId?: string;
  alreadyAdded: string[];
}

const STEAMID64_REGEX = /^7656\d{13}$/;
const PROFILE_URL_REGEX =
  /^https?:\/\/(www\.)?steamcommunity\.com\/profiles\/(7656\d{13})\/?$/i;
const VANITY_URL_REGEX =
  /^https?:\/\/(www\.)?steamcommunity\.com\/id\/([a-zA-Z0-9_-]+)\/?$/i;

export function ManualSteamIdInput({ onAdd, forbidSteamId, alreadyAdded }: Props) {
  const [value, setValue] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    const trimmed = value.trim();
    if (!trimmed || loading) return;

    setError(null);

    let steamId: string | null = null;

    if (STEAMID64_REGEX.test(trimmed)) {
      steamId = trimmed;
    } else {
      const profileMatch = PROFILE_URL_REGEX.exec(trimmed);
      if (profileMatch) {
        steamId = profileMatch[2];
      } else {
        const vanityMatch = VANITY_URL_REGEX.exec(trimmed);
        if (vanityMatch) {
          setLoading(true);
          try {
            const res = await apiFetch(
              `/api/steam/resolve-vanity?vanity=${encodeURIComponent(vanityMatch[2])}`,
            );
            const body = await readJsonOrError<{ steamId: string }>(res);
            steamId = body.steamId;
          } catch (err) {
            if (err instanceof MissingKeyError) {
              setError('Add your Steam API key in Settings before resolving vanity URLs.');
            } else if (err instanceof ApiError && err.code === 'NOT_FOUND') {
              setError(`No Steam profile found for "${vanityMatch[2]}".`);
            } else if (err instanceof ApiError && err.code === 'INVALID_API_KEY') {
              setError('Steam rejected your API key.');
            } else {
              setError(err instanceof Error ? err.message : 'Could not resolve vanity URL.');
            }
            setLoading(false);
            return;
          }
          setLoading(false);
        }
      }
    }

    if (!steamId) {
      setError('Paste a SteamID64, or a steamcommunity.com/profiles/ or /id/ URL.');
      return;
    }

    if (steamId === forbidSteamId) {
      setError("That's your own SteamID — pick other people to squad with.");
      return;
    }

    if (alreadyAdded.includes(steamId)) {
      setError('Already added.');
      return;
    }

    onAdd({ steamId });
    setValue('');
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-2">
      <div className="flex gap-2">
        <input
          type="text"
          name="steamid"
          autoComplete="off"
          spellCheck={false}
          placeholder="76561198xxxxxxxxx, /profiles/… or /id/… URL"
          value={value}
          onChange={(e) => {
            setValue(e.target.value);
            if (error) setError(null);
          }}
          disabled={loading}
          className="flex-1 rounded-md border border-zinc-700 bg-zinc-950 px-3 py-2 font-mono text-sm text-zinc-100 placeholder-zinc-600 focus:border-sky-500 focus:outline-none focus:ring-1 focus:ring-sky-500 disabled:opacity-60"
        />
        <button
          type="submit"
          disabled={!value.trim() || loading}
          className="inline-flex items-center gap-1.5 rounded-md border border-zinc-700 bg-zinc-800 px-3 py-2 text-sm font-medium text-zinc-200 transition-colors hover:bg-zinc-700 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {loading ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              Resolving…
            </>
          ) : (
            <>
              <Plus className="h-4 w-4" aria-hidden="true" />
              Add
            </>
          )}
        </button>
      </div>
      {error && (
        <p role="alert" className="text-xs text-red-400">
          {error}
        </p>
      )}
    </form>
  );
}
