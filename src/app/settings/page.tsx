'use client';

import Link from 'next/link';
import { useState } from 'react';
import { ChevronLeft, Key, Trash2 } from 'lucide-react';
import { maskApiKey, useApiKeyHydrated, useApiKeyStore } from '@/stores/api-key';
import { ApiKeySetup } from '@/components/ApiKeySetup';

export default function SettingsPage() {
  const apiKey = useApiKeyStore((s) => s.apiKey);
  const clearApiKey = useApiKeyStore((s) => s.clearApiKey);
  const hydrated = useApiKeyHydrated();

  const [replacing, setReplacing] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);

  return (
    <div className="flex-1 bg-zinc-950 text-zinc-50">
      <div className="mx-auto max-w-3xl px-6 py-12">
        <Link
          href="/"
          className="inline-flex items-center gap-1 text-sm text-zinc-400 hover:text-zinc-200"
        >
          <ChevronLeft className="h-4 w-4" aria-hidden="true" /> Home
        </Link>

        <h1 className="mt-6 text-3xl font-semibold tracking-tight">Settings</h1>
        <p className="mt-2 text-zinc-400">
          Manage the Steam API key VennLobby uses on your behalf.
        </p>

        <section className="mt-10">
          <h2 className="flex items-center gap-2 text-lg font-semibold">
            <Key className="h-5 w-5 text-sky-400" aria-hidden="true" /> Steam API key
          </h2>

          {!hydrated ? (
            <div
              aria-hidden="true"
              className="mt-4 h-40 animate-pulse rounded-lg border border-zinc-800 bg-zinc-900/30"
            />
          ) : !apiKey ? (
            <EmptyKeyPanel />
          ) : replacing ? (
            <div className="mt-4">
              <ApiKeySetup onSaved={() => setReplacing(false)} />
              <button
                type="button"
                onClick={() => setReplacing(false)}
                className="mt-3 text-sm text-zinc-400 hover:text-zinc-200"
              >
                Cancel
              </button>
            </div>
          ) : (
            <ActiveKeyPanel
              apiKey={apiKey}
              confirmRemove={confirmRemove}
              onStartReplace={() => setReplacing(true)}
              onStartRemove={() => setConfirmRemove(true)}
              onCancelRemove={() => setConfirmRemove(false)}
              onConfirmRemove={() => {
                clearApiKey();
                setConfirmRemove(false);
              }}
            />
          )}
        </section>

        <section className="mt-12 rounded-lg border border-zinc-800 bg-zinc-900/40 p-5 text-sm text-zinc-400">
          <h3 className="font-medium text-zinc-200">Privacy note</h3>
          <p className="mt-2">
            Your key is stored only in your browser&apos;s localStorage under{' '}
            <code className="rounded bg-zinc-800 px-1">vennlobby_steam_api_key</code>. It is sent to
            our server with individual requests as an <code className="rounded bg-zinc-800 px-1">
              X-Steam-API-Key
            </code>{' '}
            header and used only to proxy that one Steam API call. We never write it to a database
            or log.
          </p>
        </section>
      </div>
    </div>
  );
}

function EmptyKeyPanel() {
  return (
    <div className="mt-4 rounded-lg border border-zinc-800 bg-zinc-900/40 p-6">
      <p className="text-sm text-zinc-400">
        No API key configured.{' '}
        <Link href="/" className="text-sky-400 hover:underline">
          Add one →
        </Link>
      </p>
    </div>
  );
}

function ActiveKeyPanel({
  apiKey,
  confirmRemove,
  onStartReplace,
  onStartRemove,
  onCancelRemove,
  onConfirmRemove,
}: {
  apiKey: string;
  confirmRemove: boolean;
  onStartReplace: () => void;
  onStartRemove: () => void;
  onCancelRemove: () => void;
  onConfirmRemove: () => void;
}) {
  return (
    <div className="mt-4 rounded-lg border border-zinc-800 bg-zinc-900/40 p-6">
      <div className="text-xs uppercase tracking-wide text-zinc-500">Current key</div>
      <div className="mt-1 font-mono text-sm text-zinc-200">{maskApiKey(apiKey)}</div>

      <div className="mt-6 flex flex-wrap items-center gap-3">
        <button
          type="button"
          onClick={onStartReplace}
          className="rounded-md border border-zinc-700 px-4 py-2 text-sm font-medium text-zinc-300 transition-colors hover:bg-zinc-900"
        >
          Replace
        </button>
        {!confirmRemove ? (
          <button
            type="button"
            onClick={onStartRemove}
            className="inline-flex items-center gap-1.5 rounded-md border border-red-900/60 bg-red-950/20 px-4 py-2 text-sm font-medium text-red-300 transition-colors hover:bg-red-950/40"
          >
            <Trash2 className="h-4 w-4" aria-hidden="true" />
            Remove
          </button>
        ) : (
          <div className="flex items-center gap-2">
            <span className="text-sm text-zinc-400">Sure?</span>
            <button
              type="button"
              onClick={onConfirmRemove}
              className="rounded-md bg-red-500 px-3 py-1.5 text-sm font-medium text-white transition-colors hover:bg-red-400"
            >
              Yes, remove
            </button>
            <button
              type="button"
              onClick={onCancelRemove}
              className="text-sm text-zinc-400 hover:text-zinc-200"
            >
              Cancel
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
