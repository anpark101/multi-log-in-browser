export type OsType = 'android-mobile' | 'windows' | 'macos';

export type ProxyProtocol = 'none' | 'http' | 'https' | 'socks5' | 'socks4';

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

export interface Profile {
  id: string;
  name: string;
  os: OsType;
  startUrl: string;
  tags: string[];
  proxy: ProfileProxy;
  fingerprint: Fingerprint;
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
