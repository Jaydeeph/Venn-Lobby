import Link from 'next/link';
import { AlertCircle, Clock, LogIn, Lock } from 'lucide-react';
import { ApiError } from '@/lib/api-client';

export function GridSkeleton() {
  return (
    <div className="mt-6 grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4">
      {Array.from({ length: 12 }).map((_, i) => (
        <div
          key={i}
          className="overflow-hidden rounded-lg border border-zinc-800 bg-zinc-900/40"
        >
          <div className="aspect-[460/215] animate-pulse bg-zinc-800/50" />
          <div className="space-y-2 p-3">
            <div className="h-3 w-3/4 animate-pulse rounded bg-zinc-800/70" />
            <div className="h-3 w-1/3 animate-pulse rounded bg-zinc-800/50" />
          </div>
        </div>
      ))}
    </div>
  );
}

export function NoKeyPanel() {
  return (
    <div className="mt-10 rounded-xl border border-zinc-800 bg-zinc-900/40 p-8 text-center">
      <Lock className="mx-auto h-8 w-8 text-zinc-500" aria-hidden="true" />
      <h2 className="mt-3 text-lg font-semibold">Add your Steam API key to continue</h2>
      <p className="mt-2 text-sm text-zinc-400">
        Your library is fetched through Steam&apos;s API using a key you provide. It stays in your
        browser.
      </p>
      <Link
        href="/"
        className="mt-5 inline-flex items-center justify-center rounded-md bg-sky-500 px-4 py-2 text-sm font-medium text-white hover:bg-sky-400"
      >
        Set up API key
      </Link>
    </div>
  );
}

export function PrivateLibraryPanel({ steamId }: { steamId: string }) {
  return (
    <div className="mt-10 rounded-xl border border-amber-900/50 bg-amber-950/20 p-8">
      <div className="flex items-center gap-3">
        <Lock className="h-6 w-6 text-amber-400" aria-hidden="true" />
        <h2 className="text-lg font-semibold">Your Steam library is set to private</h2>
      </div>
      <p className="mt-3 text-sm text-zinc-300">
        VennLobby needs your owned-games list to find matches with your friends. Steam is currently
        hiding it from us.
      </p>
      <ol className="mt-4 list-decimal space-y-1 pl-5 text-sm text-zinc-300">
        <li>
          Open{' '}
          <a
            href={`https://steamcommunity.com/profiles/${steamId}/edit/settings`}
            target="_blank"
            rel="noreferrer noopener"
            className="text-sky-400 hover:underline"
          >
            your Steam privacy settings
          </a>
        </li>
        <li>
          Set <strong>Game details</strong> to <strong>Public</strong> (or <strong>Friends only</strong>
          if you prefer — but then only your Steam friends can squad up with you on VennLobby)
        </li>
        <li>Come back and refresh</li>
      </ol>
    </div>
  );
}

export function EmptyLibraryPanel() {
  return (
    <div className="mt-10 rounded-xl border border-zinc-800 bg-zinc-900/40 p-8 text-center">
      <Clock className="mx-auto h-8 w-8 text-zinc-500" aria-hidden="true" />
      <h2 className="mt-3 text-lg font-semibold">Your library looks empty</h2>
      <p className="mt-2 text-sm text-zinc-400">
        Steam didn&apos;t return any games for your account. Buy a game or two and come back.
      </p>
    </div>
  );
}

export function ErrorPanel({ error, refetch }: { error: Error; refetch: () => void }) {
  let title = 'Something went wrong';
  let body = error.message;
  let action: { label: string; href?: string; onClick?: () => void } = {
    label: 'Try again',
    onClick: refetch,
  };

  if (error instanceof ApiError) {
    if (error.code === 'UNAUTHORIZED') {
      title = 'Sign in to view your library';
      body = "You're not signed in with Steam yet. It takes a few seconds via Steam OpenID.";
      action = { label: 'Sign in with Steam', href: '/api/auth/signin' };
    } else if (error.code === 'MISSING_API_KEY') {
      title = 'API key missing';
      body = 'Add your Steam API key to continue.';
      action = { label: 'Add API key', href: '/' };
    } else if (error.code === 'INVALID_API_KEY') {
      title = 'Steam rejected your API key';
      body = 'Your key may have been revoked. Replace it in Settings.';
      action = { label: 'Open settings', href: '/settings' };
    } else if (error.code === 'RATE_LIMITED') {
      title = 'Rate-limited by Steam';
      body = 'Wait a minute and try again.';
    }
  }

  return (
    <div className="mt-10 rounded-xl border border-red-900/50 bg-red-950/20 p-8">
      <div className="flex items-center gap-3">
        <AlertCircle className="h-6 w-6 text-red-400" aria-hidden="true" />
        <h2 className="text-lg font-semibold">{title}</h2>
      </div>
      <p className="mt-3 text-sm text-zinc-300">{body}</p>
      <div className="mt-5">
        {action.href ? (
          <Link
            href={action.href}
            className="inline-flex items-center gap-2 rounded-md bg-sky-500 px-4 py-2 text-sm font-medium text-white hover:bg-sky-400"
          >
            {action.label === 'Sign in with Steam' && <LogIn className="h-4 w-4" />}
            {action.label}
          </Link>
        ) : (
          <button
            type="button"
            onClick={action.onClick}
            className="inline-flex items-center gap-2 rounded-md bg-sky-500 px-4 py-2 text-sm font-medium text-white hover:bg-sky-400"
          >
            {action.label}
          </button>
        )}
      </div>
    </div>
  );
}
