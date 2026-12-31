import { Capacitor, registerPlugin } from '@capacitor/core';
import type { CookieRecord, DetectedCountry, Profile, ProxyProtocol, ProxyTestResult } from '../types';
import { buildSpoofScript } from '../services/spoofScriptBuilder';
import { normalizeUrl } from '../services/store';

export interface LaunchProfileOptions {
  profileId: string;
  url: string;
  proxyHost: string;
  proxyPort: number;
  proxyUser: string;
  proxyPass: string;
  proxyProtocol: ProxyProtocol;
  userAgent: string;
  spoofScript: string;
  acceptLanguage?: string;
  countryFlag?: string;
  countryName?: string;
  countryCity?: string;
  timezone?: string;
  timezoneOffset?: number;
  latitude?: number;
  longitude?: number;
  webglRenderer?: string;
  osLabel?: string;
  profileName?: string;
  profileIndex?: number;
  profileCount?: number;
}

export interface ExtractSessionResult {
  cookiesJson: string;
  cookies: CookieRecord[];
}

export interface AntiDetectBrowserPlugin {
  launchProfile(options: LaunchProfileOptions): Promise<{ launched: boolean; profileId: string }>;
  extractProfileSession(options: { profileId: string }): Promise<ExtractSessionResult>;
  restoreProfileSession(options: { profileId: string; cookiesJson: string }): Promise<{ restored: number }>;
  deleteProfileData(options: { profileId: string }): Promise<{ deleted: boolean }>;
  testProxy(options: {
    host: string;
    port: number;
    protocol: ProxyProtocol;
    username?: string;
    password?: string;
  }): Promise<ProxyTestResult>;
  detectProxyCountry(options: {
    host: string;
    port: number;
    protocol: ProxyProtocol;
    username?: string;
    password?: string;
  }): Promise<DetectedCountry>;
}

const nativePlugin = registerPlugin<AntiDetectBrowserPlugin>('AntiDetectBrowser', {
  web: undefined,
});

export function isNative(): boolean {
  return Capacitor.isNativePlatform();
}

/** Domains whose cookies belong to a session start/launch URL. */
export function domainsForProfile(profile: Profile): string[] {
  const domains = new Set<string>();
  try {
    const host = new URL(normalizeUrl(profile.startUrl)).hostname;
    if (host) {
      domains.add(host);
      const parts = host.split('.');
      if (parts.length > 2) domains.add(`.${parts.slice(-2).join('.')}`);
    }
  } catch {
    /* ignore malformed URL */
  }
  return [...domains];
}

function parseDocumentCookies(): CookieRecord[] {
  const out: CookieRecord[] = [];
  for (const raw of document.cookie.split(';')) {
    const idx = raw.indexOf('=');
    if (idx <= 0) continue;
    const name = raw.slice(0, idx).trim();
    const value = raw.slice(idx + 1).trim();
    if (name) out.push({ name, value, domain: window.location.hostname, path: '/' });
  }
  return out;
}

/**
 * Launch a profile. On Android this opens the native BrowserActivity with
 * isolated storage, per-profile proxy and the spoof script. In a plain
 * browser (dev preview) it falls back to a new tab.
 */
export async function launchProfile(
  profile: Profile,
  meta?: { index: number; count: number },
): Promise<void> {
  const url = normalizeUrl(profile.startUrl);
  if (isNative()) {
    const useProxy = profile.locationMode !== 'spoof-only' && profile.proxy.protocol !== 'none';
    await nativePlugin.launchProfile({
      profileId: profile.id,
      url,
      proxyHost: useProxy ? profile.proxy.host : '',
      proxyPort: useProxy ? profile.proxy.port : 0,
      proxyUser: useProxy ? profile.proxy.username : '',
      proxyPass: useProxy ? profile.proxy.password : '',
      proxyProtocol: useProxy ? profile.proxy.protocol : 'none',
      userAgent: profile.fingerprint.userAgent,
      spoofScript: buildSpoofScript(profile.fingerprint, profile.country),
      acceptLanguage: profile.country?.acceptLanguage,
      countryFlag: profile.country?.flag,
      countryName: profile.country?.countryName,
      countryCity: profile.country?.city,
      timezone: profile.country?.timezone ?? profile.fingerprint.timezone,
      timezoneOffset: profile.country?.timezoneOffset,
      latitude: profile.country?.latitude,
      longitude: profile.country?.longitude,
      webglRenderer: profile.fingerprint.webglRenderer,
      osLabel: profile.os,
      profileName: profile.name,
      profileIndex: meta?.index ?? -1,
      profileCount: meta?.count ?? 1,
    });
    return;
  }
  window.open(url, '_blank', 'noopener,noreferrer');
}

/** Extract live cookies for a profile (native CookieManager on Android). */
export async function extractProfileSession(profile: Profile): Promise<CookieRecord[]> {
  if (isNative()) {
    const result = await nativePlugin.extractProfileSession({ profileId: profile.id });
    if (result.cookies && result.cookies.length) return result.cookies;
    try {
      return JSON.parse(result.cookiesJson) as CookieRecord[];
    } catch {
      return [];
    }
  }
  return parseDocumentCookies();
}

export async function restoreProfileSession(profile: Profile, cookies: CookieRecord[]): Promise<number> {
  if (!cookies.length) return 0;
  if (isNative()) {
    const result = await nativePlugin.restoreProfileSession({
      profileId: profile.id,
      cookiesJson: JSON.stringify(cookies),
    });
    return result.restored;
  }
  for (const cookie of cookies) {
    const domain = cookie.domain.replace(/^\./, '');
    document.cookie = `${cookie.name}=${cookie.value}; path=${cookie.path || '/'}; domain=${domain}`;
  }
  return cookies.length;
}

export async function deleteProfileData(profileId: string): Promise<void> {
  if (isNative()) {
    await nativePlugin.deleteProfileData({ profileId });
  }
}

export async function testProxy(options: {
  host: string;
  port: number;
  protocol: ProxyProtocol;
  username?: string;
  password?: string;
}): Promise<ProxyTestResult> {
  if (!options.host || !options.port) {
    return { reachable: false, latencyMs: 0, message: 'Host and port are required.' };
  }
  if (isNative()) {
    return nativePlugin.testProxy(options);
  }
  // Browser fallback: a cross-origin TCP/proxy probe is not possible from
  // JavaScript, so we can only report that the endpoint answered at all.
  // The installed APK performs a real socket connect via the native plugin.
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 5000);
  const started = performance.now();
  try {
    await fetch(`http://${options.host}:${options.port}`, { mode: 'no-cors', signal: controller.signal });
    return {
      reachable: true,
      latencyMs: Math.round(performance.now() - started),
      message: `Endpoint responded (${options.host}:${options.port}). Install the APK for a full native TCP/proxy check.`,
    };
  } catch (err) {
    return {
      reachable: false,
      latencyMs: Math.round(performance.now() - started),
      message: err instanceof Error ? err.message : 'Proxy endpoint unreachable from the browser.',
    };
  } finally {
    window.clearTimeout(timer);
  }
}

/**
 * Native-only exit-country probe: the Android plugin opens the geo/API
 * request THROUGH the given proxy and returns the exit IP's country.
 */
export async function detectProxyCountryNative(options: {
  host: string;
  port: number;
  protocol: ProxyProtocol;
  username?: string;
  password?: string;
}): Promise<DetectedCountry | null> {
  if (!isNative()) return null;
  return nativePlugin.detectProxyCountry(options);
}
