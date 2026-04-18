'use client';

import Link from 'next/link';
import { ArrowRight, Check, Library, LogIn, Lock, Settings2, Users } from 'lucide-react';
import { useApiKeyHydrated, useApiKeyStore } from '@/stores/api-key';
import { ApiKeySetup } from '@/components/ApiKeySetup';
import { useSession } from '@/hooks/use-session';

export default function Home() {
  const apiKey = useApiKeyStore((s) => s.apiKey);
  const hydrated = useApiKeyHydrated();
  const hasKey = hydrated && Boolean(apiKey);

  return (
    <div className="flex-1 bg-zinc-950 text-zinc-50">
      <section className="mx-auto max-w-3xl px-6 pt-20 pb-12 sm:pt-28">
        <div className="flex items-center gap-2 text-xs font-medium uppercase tracking-widest text-sky-400">
          <span className="h-2 w-2 rounded-full bg-sky-400" aria-hidden="true" />
          VennLobby
        </div>
        <h1 className="mt-4 text-4xl font-semibold leading-tight tracking-tight sm:text-5xl">
          Find the games your whole squad actually wants to play.
        </h1>
        <p className="mt-5 max-w-2xl text-lg text-zinc-400">
          Connect Steam, pick your friends, and get intelligent recommendations from the games you
          all own — weighted by playtime, genre, and who&apos;s been playing what lately.
        </p>
      </section>

      <section className="mx-auto max-w-3xl px-6 pb-12">
        {!hydrated ? (
          <div
            aria-hidden="true"
            className="h-80 animate-pulse rounded-xl border border-zinc-800 bg-zinc-900/30"
          />
        ) : hasKey ? (
          <KeyReadyPanel />
        ) : (
          <ApiKeySetup />
        )}
      </section>

      <section className="mx-auto max-w-3xl px-6 py-12 sm:py-16">
        <h2 className="text-xl font-semibold">How it works</h2>
        <div className="mt-6 grid gap-4 sm:grid-cols-3">
          <HowItWorksCard
            step="1"
            icon={<Lock className="h-5 w-5" aria-hidden="true" />}
            title="Bring your Steam key"
            body="You provide your own Steam API key. It stays in your browser. We never store it."
          />
          <HowItWorksCard
            step="2"
            icon={<Users className="h-5 w-5" aria-hidden="true" />}
            title="Pick your squad"
            body="Sign in with Steam, choose 2–6 friends, and we read the libraries Steam lets us see."
          />
          <HowItWorksCard
            step="3"
            icon={<Check className="h-5 w-5" aria-hidden="true" />}
            title="Get matched games"
            body="Ranked recommendations with a Group Match Score, filtered to games built for multiplayer."
          />
        </div>
      </section>

      <footer className="mx-auto max-w-3xl border-t border-zinc-800 px-6 py-8 text-sm text-zinc-500">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <span>Open source. Self-hostable.</span>
          <Link
            href="/settings"
            className="inline-flex items-center gap-1.5 text-zinc-400 hover:text-zinc-200"
          >
            <Settings2 className="h-4 w-4" aria-hidden="true" />
            Settings
          </Link>
        </div>
      </footer>
    </div>
  );
}

function KeyReadyPanel() {
  const session = useSession();
  const user = session.data?.user ?? null;
  const isSignedIn = Boolean(user);

  return (
    <div className="rounded-xl border border-emerald-900/50 bg-emerald-950/20 p-6 sm:p-8">
      <div className="flex items-center gap-3">
        <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-emerald-500/20 text-emerald-400">
          <Check className="h-4 w-4" aria-hidden="true" />
        </div>
        <h2 className="text-lg font-semibold">
          {isSignedIn && user?.displayName
            ? `Signed in as ${user.displayName}`
            : 'Your API key is ready.'}
        </h2>
      </div>
      <p className="mt-3 text-sm text-zinc-400">
        {isSignedIn
          ? 'Open your library to browse your games — squad matching lands next.'
          : 'Next step: sign in with Steam so we can identify you.'}
      </p>
      <div className="mt-5 flex flex-wrap gap-3">
        {isSignedIn ? (
          <Link
            href="/library"
            className="inline-flex items-center gap-2 rounded-md bg-sky-500 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-sky-400"
          >
            <Library className="h-4 w-4" aria-hidden="true" />
            Open your library
            <ArrowRight className="h-4 w-4" aria-hidden="true" />
          </Link>
        ) : (
          <a
            href="/api/auth/signin"
            className="inline-flex items-center gap-2 rounded-md bg-sky-500 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-sky-400"
          >
            <LogIn className="h-4 w-4" aria-hidden="true" />
            Sign in with Steam
          </a>
        )}
        <Link
          href="/settings"
          className="inline-flex items-center gap-1.5 rounded-md border border-zinc-700 px-4 py-2 text-sm font-medium text-zinc-300 transition-colors hover:bg-zinc-900"
        >
          <Settings2 className="h-4 w-4" aria-hidden="true" />
          Manage key
        </Link>
      </div>
    </div>
  );
}

function HowItWorksCard({
  step,
  icon,
  title,
  body,
}: {
  step: string;
  icon: React.ReactNode;
  title: string;
  body: string;
}) {
  return (
    <div className="rounded-lg border border-zinc-800 bg-zinc-900/40 p-5">
      <div className="flex items-center gap-2 text-xs font-medium uppercase tracking-wide text-zinc-500">
        <span>Step {step}</span>
      </div>
      <div className="mt-3 flex items-center gap-2 text-zinc-100">
        <span className="text-sky-400">{icon}</span>
        <h3 className="font-semibold">{title}</h3>
      </div>
      <p className="mt-2 text-sm text-zinc-400">{body}</p>
    </div>
  );
}
