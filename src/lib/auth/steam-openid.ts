const STEAM_OPENID_URL = 'https://steamcommunity.com/openid/login';
const OPENID_NS = 'http://specs.openid.net/auth/2.0';
const OPENID_IDENTIFIER_SELECT = 'http://specs.openid.net/auth/2.0/identifier_select';

function getAppUrl(): string {
  const url = process.env.APP_URL;
  if (!url) throw new Error('APP_URL environment variable is required');
  return url.replace(/\/$/, '');
}

export function buildLoginUrl(callbackPath = '/api/auth/callback'): string {
  const appUrl = getAppUrl();
  const params = new URLSearchParams({
    'openid.ns': OPENID_NS,
    'openid.mode': 'checkid_setup',
    'openid.return_to': `${appUrl}${callbackPath}`,
    'openid.realm': appUrl,
    'openid.identity': OPENID_IDENTIFIER_SELECT,
    'openid.claimed_id': OPENID_IDENTIFIER_SELECT,
  });
  return `${STEAM_OPENID_URL}?${params.toString()}`;
}

export type OpenIdErrorCode =
  | 'INVALID_MODE'
  | 'MISSING_CLAIMED_ID'
  | 'INVALID_CLAIMED_ID'
  | 'INVALID_SIGNATURE'
  | 'STEAM_ERROR';

export class OpenIdError extends Error {
  readonly code: OpenIdErrorCode;
  constructor(message: string, code: OpenIdErrorCode) {
    super(message);
    this.name = 'OpenIdError';
    this.code = code;
  }
}

function parseSteamIdFromClaimedId(claimedId: string): string {
  const match = /\/openid\/id\/(\d{17})$/.exec(claimedId);
  if (!match) {
    throw new OpenIdError('Could not parse SteamID from claimed_id', 'INVALID_CLAIMED_ID');
  }
  return match[1];
}

export async function verifyCallback(searchParams: URLSearchParams): Promise<string> {
  if (searchParams.get('openid.mode') !== 'id_res') {
    throw new OpenIdError('Unexpected openid.mode', 'INVALID_MODE');
  }

  const claimedId = searchParams.get('openid.claimed_id');
  if (!claimedId) {
    throw new OpenIdError('Missing openid.claimed_id', 'MISSING_CLAIMED_ID');
  }

  const body = new URLSearchParams();
  for (const [k, v] of searchParams.entries()) {
    body.set(k, v);
  }
  body.set('openid.mode', 'check_authentication');

  const res = await fetch(STEAM_OPENID_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body.toString(),
    cache: 'no-store',
  });

  if (!res.ok) {
    throw new OpenIdError(`Steam returned ${res.status}`, 'STEAM_ERROR');
  }

  const text = await res.text();
  const isValid = /(^|\n)is_valid\s*:\s*true\s*(\n|$)/.test(text);
  if (!isValid) {
    throw new OpenIdError('Steam rejected the OpenID response', 'INVALID_SIGNATURE');
  }

  return parseSteamIdFromClaimedId(claimedId);
}
