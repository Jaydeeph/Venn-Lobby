import Link from 'next/link';
import { ChevronLeft, Sparkles } from 'lucide-react';

interface Props {
  searchParams: Promise<{ ids?: string | string[] }>;
}

export default async function SquadReadyPage({ searchParams }: Props) {
  const { ids } = await searchParams;
  const raw = typeof ids === 'string' ? ids : Array.isArray(ids) ? ids.join(',') : '';
  const idList = raw
    .split(',')
    .map((s) => s.trim())
    .filter((s) => /^7656\d{13}$/.test(s));

  return (
    <div className="flex-1 bg-zinc-950 text-zinc-50">
      <div className="mx-auto max-w-3xl px-6 py-12">
        <Link
          href="/squad"
          className="inline-flex items-center gap-1 text-sm text-zinc-400 hover:text-zinc-200"
        >
          <ChevronLeft className="h-4 w-4" aria-hidden="true" /> Back to squad picker
        </Link>

        <h1 className="mt-6 text-3xl font-semibold tracking-tight">Squad ready</h1>
        <p className="mt-2 text-zinc-400">
          {idList.length > 0
            ? `${idList.length} friend${idList.length === 1 ? '' : 's'} selected.`
            : 'No squad members selected.'}
        </p>

        {idList.length > 0 && (
          <ul className="mt-6 space-y-2">
            {idList.map((id) => (
              <li
                key={id}
                className="rounded-md border border-zinc-800 bg-zinc-900/40 px-4 py-3 font-mono text-sm text-zinc-300"
              >
                {id}
              </li>
            ))}
          </ul>
        )}

        <div className="mt-10 rounded-xl border border-sky-900/50 bg-sky-950/20 p-6">
          <div className="flex items-center gap-3">
            <Sparkles className="h-5 w-5 text-sky-400" aria-hidden="true" />
            <h2 className="text-lg font-semibold">Matching lands next session</h2>
          </div>
          <p className="mt-3 text-sm text-zinc-300">
            Session 5 wires up the batch library fetch and a first-pass intersection preview.
            For now, you&apos;ve validated the whole pick-a-squad flow.
          </p>
        </div>
      </div>
    </div>
  );
}
