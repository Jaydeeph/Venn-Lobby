import Link from 'next/link';

export default function NotFound() {
  return (
    <div className="flex-1 bg-zinc-950 text-zinc-50">
      <div className="mx-auto max-w-3xl px-6 py-16 text-center">
        <h1 className="text-3xl font-semibold tracking-tight">Session not found</h1>
        <p className="mt-3 text-zinc-400">
          This share link has expired or was never valid. Shared sessions last 30 days.
        </p>
        <Link
          href="/squad"
          className="mt-8 inline-flex items-center gap-2 rounded-md bg-sky-500 px-4 py-2 text-sm font-medium text-white hover:bg-sky-400"
        >
          Start a new squad
        </Link>
      </div>
    </div>
  );
}
