'use client';

import { useState, type FormEvent } from 'react';
import { Plus } from 'lucide-react';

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

export function ManualSteamIdInput({ onAdd, forbidSteamId, alreadyAdded }: Props) {
  const [value, setValue] = useState('');
  const [error, setError] = useState<string | null>(null);

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    const trimmed = value.trim();
    if (!trimmed) return;

    const steamId = parseSteamId(trimmed);
    if (!steamId) {
      setError('Not a valid SteamID64 or profile URL. Vanity /id/ URLs land next session.');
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
    setError(null);
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-2">
      <div className="flex gap-2">
        <input
          type="text"
          name="steamid"
          autoComplete="off"
          spellCheck={false}
          placeholder="76561198xxxxxxxxx or steamcommunity.com/profiles/…"
          value={value}
          onChange={(e) => {
            setValue(e.target.value);
            if (error) setError(null);
          }}
          className="flex-1 rounded-md border border-zinc-700 bg-zinc-950 px-3 py-2 font-mono text-sm text-zinc-100 placeholder-zinc-600 focus:border-sky-500 focus:outline-none focus:ring-1 focus:ring-sky-500"
        />
        <button
          type="submit"
          disabled={!value.trim()}
          className="inline-flex items-center gap-1.5 rounded-md border border-zinc-700 bg-zinc-800 px-3 py-2 text-sm font-medium text-zinc-200 transition-colors hover:bg-zinc-700 disabled:cursor-not-allowed disabled:opacity-50"
        >
          <Plus className="h-4 w-4" aria-hidden="true" />
          Add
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

function parseSteamId(input: string): string | null {
  if (STEAMID64_REGEX.test(input)) return input;
  const urlMatch = PROFILE_URL_REGEX.exec(input);
  if (urlMatch) return urlMatch[2];
  return null;
}
