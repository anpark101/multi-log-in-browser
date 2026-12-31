export type OsType = 'android-mobile' | 'windows' | 'macos';

export type ProxyProtocol = 'none' | 'http' | 'https' | 'socks5' | 'socks4';

/**
 * How a profile's location identity is produced (GoLogin-style):
 * - 'proxy':      route through the profile's proxy AND spoof to its country
 * - 'spoof-only': spoof GPS/timezone/locale to the country while routing
 *                 over the current connection / external VPN (no proxy)
 */
export type LocationMode = 'proxy' | 'spoof-only';

export interface Fingerprint {
  os: OsType;
  userAgent: string;
  platform: string;
  hardwareConcurrency: number;
  deviceMemory: number;
  languages: string[];
  screenWidth: number;
  screenHeight: number;
  availWidth: number;
  availHeight: number;
  colorDepth: number;
  devicePixelRatio: number;
  webglVendor: string;
  webglRenderer: string;
  timezone: string;
  /** Deterministic numeric seed used for canvas/audio noise. */
  seed: number;
  maxTouchPoints: number;
}

export interface ProfileProxy {
  protocol: ProxyProtocol;
  host: string;
  port: number;
  username: string;
  password: string;
  /** Id of a saved proxy this profile was linked from, if any. */
  savedProxyId?: string;
}

/** A country's preset city with realistic coordinates. */
export interface CountryCity {
  name: string;
  lat: number;
  lon: number;
  accuracy: number;
}

export interface CountryPreset {
  /** ISO 3166-1 alpha-2, e.g. "US". */
  code: string;
  name: string;
  flag: string;
  timezone: string;
  /** Standard-time UTC offset in minutes (display aid; Intl handles DST). */
  timezoneOffset: number;
  languages: string[];
  acceptLanguage: string;
  cities: CountryCity[];
}

/** The concrete location identity stored on a profile. */
export interface ProfileCountry {
  countryCode: string;
  countryName: string;
  flag: string;
  city: string;
  timezone: string;
  timezoneOffset: number;
  languages: string[];
  acceptLanguage: string;
  latitude: number;
  longitude: number;
  accuracy: number;
}

export interface Profile {
  id: string;
  name: string;
  os: OsType;
  startUrl: string;
  tags: string[];
  proxy: ProfileProxy;
  fingerprint: Fingerprint;
  country: ProfileCountry;
  /** Container accent color (Firefox-style containers), a hex string. */
  containerColor: string;
  locationMode: LocationMode;
  createdAt: number;
  updatedAt: number;
  lastLaunchedAt?: number;
  lastSyncedAt?: number;
}

export interface SavedProxy {
  id: string;
  label: string;
  protocol: Exclude<ProxyProtocol, 'none'>;
  host: string;
  port: number;
  username: string;
  password: string;
  createdAt: number;
}

export interface SyncSettings {
  token: string;
  repo: string;
  branch: string;
  masterPassword: string;
  autoSync: boolean;
  lastSyncAt?: number;
  lastSyncStatus?: string;
}

export interface CookieRecord {
  name: string;
  value: string;
  domain: string;
  path: string;
  expires?: number;
  secure?: boolean;
  httpOnly?: boolean;
  sameSite?: string;
}

/** Plaintext bundle that gets AES-GCM encrypted before it leaves the device. */
export interface SyncBundle {
  version: 1;
  exportedAt: number;
  profile: Profile;
  cookies: CookieRecord[];
}

export interface ProxyTestResult {
  reachable: boolean;
  latencyMs: number;
  message: string;
}

export interface DetectedCountry {
  ok: boolean;
  message?: string;
  countryCode?: string;
  countryName?: string;
  city?: string;
  timezone?: string;
  latitude?: number;
  longitude?: number;
  query?: string;
  isp?: string;
}

/** Firefox-style container accent colors offered in the editor. */
export const CONTAINER_COLORS: string[] = [
  '#FF9400',
  '#FF298A',
  '#9059FF',
  '#0060DF',
  '#00B3B3',
  '#EB0000',
  '#12BC00',
  '#FFD02F',
];

export const DEFAULT_CONTAINER_COLOR = '#9059FF';

export const DIRECT_PROXY: ProfileProxy = {
  protocol: 'none',
  host: '',
  port: 0,
  username: '',
  password: '',
};

export function emptyProxy(): ProfileProxy {
  return { ...DIRECT_PROXY };
}

export function osLabel(os: OsType): string {
  switch (os) {
    case 'android-mobile':
      return 'Android Mobile';
    case 'windows':
      return 'Windows';
    case 'macos':
      return 'macOS';
    default:
      return os;
  }
}
