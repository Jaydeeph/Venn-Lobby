export enum ProfileVisibility {
  Private = 1,
  FriendsOnly = 2,
  Public = 3,
}

export interface SteamPlayerSummary {
  steamid: string;
  communityvisibilitystate: ProfileVisibility;
  profilestate?: number;
  personaname: string;
  profileurl?: string;
  avatar?: string;
  avatarmedium?: string;
  avatarfull?: string;
  personastate?: number;
  lastlogoff?: number;
  timecreated?: number;
  realname?: string;
  loccountrycode?: string;
}

export interface GetPlayerSummariesResponse {
  response: {
    players: SteamPlayerSummary[];
  };
}

export interface SteamOwnedGame {
  appid: number;
  name?: string;
  playtime_forever: number;
  playtime_2weeks?: number;
  img_icon_url?: string;
  has_community_visible_stats?: boolean;
}

export interface GetOwnedGamesResponse {
  response: {
    game_count?: number;
    games?: SteamOwnedGame[];
  };
}

export interface SteamFriend {
  steamid: string;
  relationship: 'friend';
  friend_since: number;
}

export interface GetFriendListResponse {
  friendslist?: {
    friends: SteamFriend[];
  };
}

export interface ResolveVanityUrlResponse {
  response: {
    success: number;
    steamid?: string;
    message?: string;
  };
}

export interface StoreCategory {
  id: number;
  description: string;
}

export interface StoreGenre {
  id: string;
  description: string;
}

export interface StoreAppData {
  type: string;
  name: string;
  steam_appid: number;
  is_free: boolean;
  header_image?: string;
  release_date?: { coming_soon: boolean; date: string };
  categories?: StoreCategory[];
  genres?: StoreGenre[];
  metacritic?: { score: number; url?: string };
}

export interface StoreAppDetailsEntry {
  success: boolean;
  data?: StoreAppData;
}

export type StoreAppDetailsResponse = Record<string, StoreAppDetailsEntry>;

export interface SteamSpyAppDetails {
  appId: number;
  name: string;
  tags: Record<string, number>;
}
