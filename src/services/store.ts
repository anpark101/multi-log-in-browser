import type { Profile, ProfileCountry, SavedProxy, SyncSettings } from '../types';
import { CONTAINER_COLORS, DEFAULT_CONTAINER_COLOR, emptyProxy } from '../types';
import { alignFingerprintToCountry, generateFingerprint, randomSeed } from './fingerprintGenerator';
import { buildProfileCountry, findCountryPreset, findPresetByTimezone } from '../data/countryPresets';

const PROFILES_KEY = 'mp_profiles_v1';
const PROXIES_KEY = 'mp_proxies_v1';
const SYNC_KEY = 'mp_sync_settings_v1';

export function newId(prefix = 'id'): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}_${crypto.randomUUID().replace(/-/g, '').slice(0, 20)}`;
  }
  return `${prefix}_${Date.now().toString(36)}_${Math.floor(Math.random() * 1e9).toString(36)}`;
}

function readJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function writeJson(key: string, value: unknown): void {
  localStorage.setItem(key, JSON.stringify(value));
}

/**
 * Fill country/container fields on profiles created before the country
 * feature existed, deriving the country from the fingerprint timezone
 * (falling back to United States / New York) so legacy/cloud profiles
 * keep working without a data wipe.
 */
export function migrateProfile(
  profile: Profile,
  index = 0,
): { profile: Profile; changed: boolean } {
  const needsCountry = !profile.country?.countryCode;
  const needsColor = !profile.containerColor;
  const needsMode = !profile.locationMode;
  if (!needsCountry && !needsColor && !needsMode) return { profile, changed: false };
  const preset =
    findCountryPreset(profile.country?.countryCode ?? '') ??
    findPresetByTimezone(profile.fingerprint?.timezone ?? '') ??
    findCountryPreset('US')!;
  const country: ProfileCountry =
    profile.country && profile.country.countryCode
      ? profile.country
      : buildProfileCountry(preset, undefined, hashSeed(profile.id));
  const next: Profile = {
    ...profile,
    country,
    containerColor:
      profile.containerColor ?? CONTAINER_COLORS[index % CONTAINER_COLORS.length],
    locationMode: profile.locationMode ?? (profile.proxy?.protocol && profile.proxy.protocol !== 'none' ? 'proxy' : 'spoof-only'),
  };
  return { profile: next, changed: true };
}

function hashSeed(input: string): number {
  let h = 5381;
  for (let i = 0; i < input.length; i += 1) {
    h = ((h << 5) + h + input.charCodeAt(i)) >>> 0;
  }
  return h;
}

export function loadProfiles(): Profile[] {
  // First run only (key absent): seed two example profiles so the dashboard
  // is immediately explorable. Once the key exists — even as [] after the
  // user deletes everything — we never re-seed.
  if (localStorage.getItem(PROFILES_KEY) === null) {
    const now = Date.now();
    const seeded: Profile[] = [
      createProfile({
        name: 'Main account',
        os: 'android-mobile',
        startUrl: 'https://www.google.com',
        tags: ['personal'],
        createdAt: now,
      }),
      createProfile({
        name: 'Work browsing',
        os: 'windows',
        startUrl: 'https://www.wikipedia.org',
        tags: ['work'],
        createdAt: now,
      }),
    ];
    seeded[0].fingerprint = generateFingerprint('android-mobile', 0x51ab3f9a);
    seeded[1].fingerprint = generateFingerprint('windows', 0x2c7e91b4);
    saveProfiles(seeded);
    return seeded;
  }
  const profiles = readJson<Profile[]>(PROFILES_KEY, []);
  if (!Array.isArray(profiles)) return [];
  const migrated = profiles.map((p, i) => migrateProfile(p, i));
  if (migrated.some((m) => m.changed)) {
    saveProfiles(migrated.map((m) => m.profile));
  }
  return migrated.map((m) => m.profile);
}

export function saveProfiles(profiles: Profile[]): void {
  writeJson(PROFILES_KEY, profiles);
}

export function loadProxies(): SavedProxy[] {
  const proxies = readJson<SavedProxy[]>(PROXIES_KEY, []);
  return Array.isArray(proxies) ? proxies : [];
}

export function saveProxies(proxies: SavedProxy[]): void {
  writeJson(PROXIES_KEY, proxies);
}

export const DEFAULT_SYNC_SETTINGS: SyncSettings = {
  token: '',
  repo: '',
  branch: 'sync-data',
  masterPassword: '',
  autoSync: false,
};

export function loadSyncSettings(): SyncSettings {
  return { ...DEFAULT_SYNC_SETTINGS, ...readJson<Partial<SyncSettings>>(SYNC_KEY, {}) };
}

export function saveSyncSettings(settings: SyncSettings): void {
  writeJson(SYNC_KEY, settings);
}

export function createProfile(partial: Partial<Profile>): Profile {
  const now = Date.now();
  const os = partial.os ?? 'android-mobile';
  const existingSeed = partial.fingerprint?.seed;
  const generated = partial.fingerprint ?? generateFingerprint(os, existingSeed ?? randomSeed());
  const preset =
    findCountryPreset(partial.country?.countryCode ?? '') ??
    findPresetByTimezone(generated.timezone) ??
    findCountryPreset('US')!;
  const country: ProfileCountry =
    partial.country && partial.country.countryCode
      ? partial.country
      : buildProfileCountry(
          preset,
          partial.country?.city,
          existingSeed ?? now,
        );
  const fingerprint = alignFingerprintToCountry({ ...generated, os }, country);
  return {
    id: partial.id ?? newId('profile'),
    name: partial.name?.trim() || 'Untitled profile',
    os,
    startUrl: normalizeUrl(partial.startUrl ?? 'https://www.google.com'),
    tags: partial.tags ?? [],
    proxy: partial.proxy ?? emptyProxy(),
    fingerprint,
    country,
    containerColor: partial.containerColor ?? DEFAULT_CONTAINER_COLOR,
    locationMode:
      partial.locationMode ??
      (partial.proxy && partial.proxy.protocol !== 'none' ? 'proxy' : 'spoof-only'),
    createdAt: partial.createdAt ?? now,
    updatedAt: now,
  };
}

export function cloneProfile(source: Profile): Profile {
  const now = Date.now();
  const base = migrateProfile(source, 0).profile;
  return {
    ...base,
    id: newId('profile'),
    name: `${source.name} (copy)`,
    tags: [...base.tags],
    proxy: { ...base.proxy },
    fingerprint: { ...base.fingerprint, languages: [...base.fingerprint.languages] },
    country: { ...base.country, languages: [...base.country.languages] },
    createdAt: now,
    updatedAt: now,
    lastLaunchedAt: undefined,
    lastSyncedAt: undefined,
  };
}

/** Ensure a user-typed URL has a scheme before handing it to a WebView. */
export function normalizeUrl(input: string): string {
  const trimmed = (input ?? '').trim();
  if (!trimmed) return 'https://www.google.com';
  if (/^[a-z][a-z0-9+.-]*:/i.test(trimmed)) return trimmed;
  return `https://${trimmed}`;
}

/**
 * Parse bulk-import lines of the form host:port:user:pass (user/pass
 * optional). IPv6 hosts in [brackets]:port form are also accepted.
 */
export function parseBulkProxies(text: string): Array<Omit<SavedProxy, 'id' | 'createdAt'>> {
  const out: Array<Omit<SavedProxy, 'id' | 'createdAt'>> = [];
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  for (const line of lines) {
    let host = '';
    let port = 0;
    let username = '';
    let password = '';
    const bracket = line.match(/^\[(.+)\]:(\d+)(?::(.*))?$/);
    if (bracket) {
      host = bracket[1];
      port = Number(bracket[2]);
      const rest = (bracket[3] ?? '').split(':');
      username = rest[0] ?? '';
      password = rest.slice(1).join(':');
    } else {
      const parts = line.split(':');
      if (parts.length < 2) continue;
      host = parts[0];
      port = Number(parts[1]);
      username = parts[2] ?? '';
      password = parts.slice(3).join(':');
    }
    if (!host || !Number.isFinite(port) || port <= 0 || port > 65535) continue;
    out.push({
      label: `${host}:${port}`,
      protocol: 'http',
      host,
      port,
      username,
      password,
    });
  }
  return out;
}
