import type { DetectedCountry, ProfileProxy } from '../types';
import { isNative, detectProxyCountryNative } from '../native/AntiDetectBrowser';

/**
 * Detect the exit country/IP geolocation seen through a proxy (native
 * Android probes ip-api.com through the proxy socket) or, in the web
 * preview, through the current connection (e.g. a system VPN). Used by
 * "Check Proxy & Auto-Match Country" to sync a profile's spoofed
 * timezone/GPS/locale to where its traffic actually exits.
 */
export async function detectExitCountry(proxy?: ProfileProxy): Promise<DetectedCountry> {
  if (isNative()) {
    try {
      const result = await detectProxyCountryNative({
        host: proxy?.host ?? '',
        port: proxy?.port ?? 0,
        protocol: proxy?.protocol ?? 'none',
        username: proxy?.username ?? '',
        password: proxy?.password ?? '',
      });
      if (result && result.ok) return result;
    } catch {
      /* fall back to direct detection below */
    }
  }
  return detectDirectCountry();
}

async function detectDirectCountry(): Promise<DetectedCountry> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 12000);
  try {
    const response = await fetch('http://ip-api.com/json/?fields=status,message,country,countryCode,city,timezone,lat,lon,query,isp', {
      signal: controller.signal,
    });
    if (!response.ok) {
      return { ok: false, message: `Geo lookup failed (HTTP ${response.status}).` };
    }
    const data = (await response.json()) as Record<string, unknown>;
    if (data.status !== 'success') {
      return { ok: false, message: typeof data.message === 'string' ? data.message : 'Geo lookup failed.' };
    }
    return {
      ok: true,
      countryCode: typeof data.countryCode === 'string' ? data.countryCode : undefined,
      countryName: typeof data.country === 'string' ? data.country : undefined,
      city: typeof data.city === 'string' ? data.city : undefined,
      timezone: typeof data.timezone === 'string' ? data.timezone : undefined,
      latitude: typeof data.lat === 'number' ? data.lat : undefined,
      longitude: typeof data.lon === 'number' ? data.lon : undefined,
      query: typeof data.query === 'string' ? data.query : undefined,
      isp: typeof data.isp === 'string' ? data.isp : undefined,
    };
  } catch (err) {
    return {
      ok: false,
      message: err instanceof Error ? err.message : 'Geo lookup failed (network unreachable).',
    };
  } finally {
    window.clearTimeout(timer);
  }
}
