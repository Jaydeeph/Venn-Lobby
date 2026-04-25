export interface MultiplayerMode {
  coop: number;
  pvp: number;
  mmo: number;
}

export interface PreferenceProfile {
  genreAffinity: Record<string, number>;
  tagAffinity: Record<string, number>;
  multiplayerMode: MultiplayerMode;
}

export interface ScoringWeights {
  genreCompatibility: number;
  collectivePlaytime: number;
  recencyBonus: number;
  engagementBalance: number;
  noveltyFactor: number;
  qualityFloor: number;
}

export const DEFAULT_SCORING_WEIGHTS: ScoringWeights = {
  genreCompatibility: 0.35,
  collectivePlaytime: 0.15,
  recencyBonus: 0.10,
  engagementBalance: 0.10,
  noveltyFactor: 0.20,
  qualityFloor: 0.10,
};

export interface ScoreBreakdown {
  genreCompatibility: number;
  collectivePlaytime: number;
  recencyBonus: number;
  engagementBalance: number;
  noveltyFactor: number;
  qualityFloor: number;
}

export interface ScoredGame {
  appId: number;
  matchPercent: number;
  breakdown: ScoreBreakdown;
}

export interface MemberLibraryEntry {
  appId: number;
  playtimeForever: number;
  playtime2Weeks: number;
}

export interface MemberLibrary {
  steamId: string;
  games: MemberLibraryEntry[];
}

export interface Candidate {
  appId: number;
}

export interface NearMiss {
  appId: number;
  missingSteamIds: string[];
}

export interface GameMetadataLite {
  appId: number;
  genres: Array<{ id: string; description: string }>;
  categories: Array<{ id: number; description: string }>;
  tags: Array<{ name: string; count: number }>;
  metacriticScore: number | null;
}

export interface GameMetadataFull extends GameMetadataLite {
  name: string;
  headerImageUrl: string | null;
  isFree: boolean;
}

export interface DiscoveryScoreBreakdown {
  genreTagFit: number;
  qualityFloor: number;
}

export interface DiscoveryWeights {
  genreTagFit: number;
  qualityFloor: number;
}

export const DEFAULT_DISCOVERY_WEIGHTS: DiscoveryWeights = {
  genreTagFit: 0.7,
  qualityFloor: 0.3,
};

export interface DiscoveredGameScored {
  appId: number;
  matchPercent: number;
  breakdown: DiscoveryScoreBreakdown;
}
