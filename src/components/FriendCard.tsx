import Image from 'next/image';
import { Lock } from 'lucide-react';
import { ProfileVisibility } from '@/types/steam';

export interface FriendCardData {
  steamId: string;
  displayName: string;
  avatarUrl: string | null;
  profileVisibility: number;
  personaState: number;
}

interface Props {
  friend: FriendCardData;
  selected: boolean;
  onToggle: () => void;
  disabledReason?: string;
}

export function FriendCard({ friend, selected, onToggle, disabledReason }: Props) {
  const isOnline = friend.personaState > 0;
  const isPublic = friend.profileVisibility === ProfileVisibility.Public;
  const isDisabled = Boolean(disabledReason);

  return (
    <button
      type="button"
      onClick={onToggle}
      disabled={isDisabled}
      aria-pressed={selected}
      title={disabledReason}
      className={`group relative flex w-full items-center gap-3 rounded-lg border p-3 text-left transition-colors ${
        selected
          ? 'border-sky-500 bg-sky-950/30'
          : isDisabled
            ? 'cursor-not-allowed border-zinc-800 bg-zinc-900/20 opacity-60'
            : 'border-zinc-800 bg-zinc-900/40 hover:border-zinc-700'
      }`}
    >
      <div className="relative h-12 w-12 shrink-0 overflow-hidden rounded-md bg-zinc-900">
        {friend.avatarUrl ? (
          <Image
            src={friend.avatarUrl}
            alt=""
            fill
            sizes="48px"
            className="object-cover"
          />
        ) : (
          <div className="flex h-full w-full items-center justify-center text-xs text-zinc-600">?</div>
        )}
        <span
          className={`absolute -bottom-0.5 -right-0.5 h-3 w-3 rounded-full border-2 border-zinc-950 ${
            isOnline ? 'bg-emerald-400' : 'bg-zinc-600'
          }`}
          aria-hidden="true"
        />
      </div>

      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1.5">
          <h3 className="truncate text-sm font-medium text-zinc-100">{friend.displayName}</h3>
          {!isPublic && (
            <Lock className="h-3 w-3 shrink-0 text-zinc-500" aria-label="Private profile" />
          )}
        </div>
        <p className="mt-0.5 text-xs text-zinc-500">{isOnline ? 'Online' : 'Offline'}</p>
      </div>

      <div
        className={`flex h-5 w-5 shrink-0 items-center justify-center rounded border-2 transition-colors ${
          selected
            ? 'border-sky-500 bg-sky-500'
            : isDisabled
              ? 'border-zinc-800 bg-transparent'
              : 'border-zinc-700 bg-transparent group-hover:border-zinc-500'
        }`}
        aria-hidden="true"
      >
        {selected && (
          <svg
            width="12"
            height="12"
            viewBox="0 0 12 12"
            fill="none"
            xmlns="http://www.w3.org/2000/svg"
          >
            <path
              d="M2 6l3 3 5-6"
              stroke="white"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        )}
      </div>
    </button>
  );
}
