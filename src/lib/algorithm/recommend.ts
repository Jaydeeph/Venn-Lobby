import { buildPreferenceProfile } from './preference-profile';
import { computeCandidates } from './candidates';
import { scoreCandidates } from './group-score';
import { explainMatch } from './explain';
import { buildAggregateProfile } from './aggregate-profile';
import {
  selectDiscoveryCandidates,
  scoreDiscoveryCandidates,
} from './discovery';
import type {
  DiscoveryScoreBreakdown,
  GameMetadataFull,
  GameMetadataLite,
  MemberLibrary,
  MemberLibraryEntry,
  NearMiss,
  PreferenceProfile,
  ScoreBreakdown,
  ScoringWeights,
} from './types';

const DEFAULT_TOP_N = 10;
const DISCOVERY_TRIGGER_THRESHOLD = 10;
const DISCOVERY_TOP_N = 6;

export interface RecommendMemberInput {
  steamId: string;
  displayName: string | null;
  avatarUrl: string | null;
  library: MemberLibraryEntry[];
  libraryAccessible: boolean;
}

export interface RecommendMember {
  steamId: string;
  displayName: string | null;
  avatarUrl: string | null;
  isYou: boolean;
  libraryAccessible: boolean;
  /** Total games owned by this member (includes non-multiplayer). 0 when library is inaccessible. */
  gameCount: number;
}

export interface RecommendedGame {
  appId: number;
  name: string | null;
  headerImageUrl: string | null;
  matchPercent: number;
  breakdown: ScoreBreakdown;
  why: string;
  categories: Array<{ id: number; description: string }>;
  isFree: boolean;
}

export interface RecommendedNearMiss {
  appId: number;
  name: string | null;
  headerImageUrl: string | null;
  missingSteamIds: string[];
  missingDisplayNames: string[];
}

export interface DiscoveredGame {
  appId: number;
  name: string | null;
  headerImageUrl: string | null;
  matchPercent: number;
  breakdown: DiscoveryScoreBreakdown;
  categories: Array<{ id: number; description: string }>;
  isFree: boolean;
}

export interface RecommendResponse {
  members: RecommendMember[];
  recommendations: RecommendedGame[];
  nearMisses: RecommendedNearMiss[];
  discovery: DiscoveredGame[];
  warnings: string[];
}

export interface BuildRecommendationParams {
  members: RecommendMemberInput[];
  currentUserSteamId: string;
  metadataByAppId: Map<number, GameMetadataFull>;
  topN?: number;
  weights?: ScoringWeights;
  /**
   * Broader metadata pool for Discovery Mode. When provided AND the
   * intersection has fewer than DISCOVERY_TRIGGER_THRESHOLD candidates,
   * scored discovery games are returned in `response.discovery`. When
   * omitted or empty, `response.discovery` is `[]`.
   */
  discoveryMetadata?: Map<number, GameMetadataFull>;
}

function liteFromFull(full: GameMetadataFull): GameMetadataLite {
  return {
    appId: full.appId,
    genres: full.genres,
    categories: full.categories,
    tags: full.tags,
    metacriticScore: full.metacriticScore,
  };
}

export function buildRecommendation(
  params: BuildRecommendationParams,
): RecommendResponse {
  const { members, currentUserSteamId, metadataByAppId } = params;
  const topN = params.topN ?? DEFAULT_TOP_N;

  const metadataLite = new Map<number, GameMetadataLite>();
  for (const [appId, full] of metadataByAppId.entries()) {
    metadataLite.set(appId, liteFromFull(full));
  }

  const accessibleMembers = members.filter((m) => m.libraryAccessible);
  const memberLibraries: MemberLibrary[] = accessibleMembers.map((m) => ({
    steamId: m.steamId,
    games: m.library,
  }));
  const profiles = new Map<string, PreferenceProfile>();
  for (const m of accessibleMembers) {
    profiles.set(m.steamId, buildPreferenceProfile(m.library, metadataLite));
  }

  const { candidates, nearMisses } = computeCandidates(memberLibraries, metadataLite);
  const scored = scoreCandidates(candidates, memberLibraries, profiles, metadataLite, params.weights);
  const topScored = scored.slice(0, topN);

  const displayBySteamId = new Map<string, string | null>();
  for (const m of members) {
    displayBySteamId.set(m.steamId, m.displayName);
  }

  const recommendations: RecommendedGame[] = topScored.map((s) => {
    const meta = metadataByAppId.get(s.appId);
    return {
      appId: s.appId,
      name: meta?.name ?? null,
      headerImageUrl: meta?.headerImageUrl ?? null,
      matchPercent: s.matchPercent,
      breakdown: s.breakdown,
      why: explainMatch(s),
      categories: meta?.categories ?? [],
      isFree: meta?.isFree ?? false,
    };
  });

  const recommendedNearMisses: RecommendedNearMiss[] = nearMisses.map((nm: NearMiss) => {
    const meta = metadataByAppId.get(nm.appId);
    const missingDisplayNames = nm.missingSteamIds.map((id) => displayBySteamId.get(id) ?? id);
    return {
      appId: nm.appId,
      name: meta?.name ?? null,
      headerImageUrl: meta?.headerImageUrl ?? null,
      missingSteamIds: nm.missingSteamIds,
      missingDisplayNames,
    };
  });

  const discovery: DiscoveredGame[] = (() => {
    if (candidates.length >= DISCOVERY_TRIGGER_THRESHOLD) return [];
    if (!params.discoveryMetadata || params.discoveryMetadata.size === 0) return [];

    const profileList = Array.from(profiles.values());
    if (profileList.length === 0) return [];
    const aggregate = buildAggregateProfile(profileList);

    const ownedAppIds = new Set<number>();
    for (const m of members) {
      for (const g of m.library) ownedAppIds.add(g.appId);
    }

    const discoveryLite = new Map<number, GameMetadataLite>();
    for (const [appId, full] of params.discoveryMetadata.entries()) {
      discoveryLite.set(appId, liteFromFull(full));
    }

    const discoveryCandidates = selectDiscoveryCandidates(discoveryLite, ownedAppIds);
    const discoveryScored = scoreDiscoveryCandidates(discoveryCandidates, aggregate);
    const top = discoveryScored.slice(0, DISCOVERY_TOP_N);

    return top.map((s) => {
      const full = params.discoveryMetadata!.get(s.appId);
      return {
        appId: s.appId,
        name: full?.name ?? null,
        headerImageUrl: full?.headerImageUrl ?? null,
        matchPercent: s.matchPercent,
        breakdown: s.breakdown,
        categories: full?.categories ?? [],
        isFree: full?.isFree ?? false,
      };
    });
  })();

  const membersOut: RecommendMember[] = members.map((m) => ({
    steamId: m.steamId,
    displayName: m.displayName,
    avatarUrl: m.avatarUrl,
    isYou: m.steamId === currentUserSteamId,
    libraryAccessible: m.libraryAccessible,
    gameCount: m.libraryAccessible ? m.library.length : 0,
  }));

  const warnings: string[] = [];
  for (const m of members) {
    if (!m.libraryAccessible) {
      const label = m.displayName ?? m.steamId;
      warnings.push(`${label}'s library wasn't available for matching.`);
    }
  }

  return {
    members: membersOut,
    recommendations,
    nearMisses: recommendedNearMisses,
    discovery,
    warnings,
  };
}
