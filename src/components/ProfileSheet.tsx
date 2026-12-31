import { useEffect, useMemo, useState } from 'react';
import {
  ChevronDown,
  Dices,
  Eye,
  EyeOff,
  Globe,
  Lock,
  MapPin,
  Monitor,
  Radar,
  Shuffle,
  Smartphone,
  X,
} from 'lucide-react';
import type {
  LocationMode,
  OsType,
  Profile,
  ProfileCountry,
  ProxyProtocol,
  ProxyTestResult,
  SavedProxy,
} from '../types';
import { CONTAINER_COLORS, osLabel } from '../types';
import { alignFingerprintToCountry, generateFingerprint, randomizeFingerprint } from '../services/fingerprintGenerator';
import { normalizeUrl } from '../services/store';
import { testProxy } from '../native/AntiDetectBrowser';
import { detectExitCountry } from '../services/geoService';
import {
  buildProfileCountry,
  findCountryPreset,
  findPresetByTimezone,
  formatTimezoneOffset,
  searchCountryPresets,
} from '../data/countryPresets';

export type SheetTab = 'container' | 'proxy' | 'fingerprint';

interface Props {
  initial: Profile;
  savedProxies: SavedProxy[];
  onSave: (profile: Profile) => void;
  onClose: () => void;
  initialTab?: SheetTab;
}

const EMPTY_PROXY = { protocol: 'none' as ProxyProtocol, host: '', port: 0, username: '', password: '' };

export default function ProfileSheet({ initial, savedProxies, onSave, onClose, initialTab = 'container' }: Props) {
  const [draft, setDraft] = useState<Profile>(initial);
  const [tagsText, setTagsText] = useState(initial.tags.join(', '));
  const [tab, setTab] = useState<SheetTab>(initialTab);
  const [showProxyPass, setShowProxyPass] = useState(false);
  const [showFpDetails, setShowFpDetails] = useState(false);
  const [testing, setTesting] = useState(false);
  const [matching, setMatching] = useState(false);
  const [testResult, setTestResult] = useState<ProxyTestResult | null>(null);
  const [matchMessage, setMatchMessage] = useState('');
  const [error, setError] = useState<string>('');
  const [countryQuery, setCountryQuery] = useState('');

  const isNew = useMemo(() => draft.id.startsWith('draft_'), [draft.id]);
  const fp = draft.fingerprint;
  const country: ProfileCountry = draft.country;

  const matchingCountries = useMemo(() => searchCountryPresets(countryQuery), [countryQuery]);

  useEffect(() => {
    setTab(initialTab);
  }, [initialTab]);

  function update(patch: Partial<Profile>) {
    setDraft((d) => ({ ...d, ...patch, updatedAt: Date.now() }));
  }

  function changeOs(os: OsType) {
    if (os === draft.os) return;
    const base = generateFingerprint(os);
    update({ os, fingerprint: alignFingerprintToCountry(base, draft.country) });
  }

  function changeLocationMode(mode: LocationMode) {
    if (mode === 'spoof-only') {
      update({
        locationMode: mode,
        proxy: { ...EMPTY_PROXY, savedProxyId: draft.proxy.savedProxyId },
      });
    } else if (draft.proxy.protocol === 'none') {
      // Arming Country+Proxy must also arm a proxy protocol — otherwise
      // the profile would silently stay on a direct connection and
      // websites would keep reporting the real exit country.
      update({
        locationMode: mode,
        proxy: { protocol: 'socks5', host: '', port: 1080, username: '', password: '' },
      });
    } else {
      update({ locationMode: mode });
    }
  }

  function applyCountry(code: string, cityName?: string, jitterSeed?: number) {
    const preset = findCountryPreset(code);
    if (!preset) return;
    const seed = jitterSeed ?? draft.fingerprint.seed ?? Date.now();
    const nextCountry = buildProfileCountry(preset, cityName ?? country.city, seed);
    update({
      country: nextCountry,
      fingerprint: alignFingerprintToCountry(draft.fingerprint, nextCountry),
    });
    setMatchMessage('');
  }

  function randomizeCoordinates() {
    const preset = findCountryPreset(country.countryCode);
    if (!preset) return;
    applyCountry(preset.code, country.city, Date.now() % 2147483647);
    setMatchMessage(`Coordinates randomized around ${country.city} (±0.015°).`);
  }

  function handleSave() {
    if (!draft.name.trim()) {
      setError('Profile name is required.');
      setTab('container');
      return;
    }
    if (draft.locationMode === 'proxy' && draft.proxy.protocol !== 'none') {
      if (!draft.proxy.host.trim()) {
        setError('Proxy host is required in Country + Proxy mode.');
        setTab('proxy');
        return;
      }
      if (!draft.proxy.port || draft.proxy.port < 1 || draft.proxy.port > 65535) {
        setError('Proxy port must be between 1 and 65535.');
        setTab('proxy');
        return;
      }
    }
    const tags = tagsText
      .split(',')
      .map((t) => t.trim())
      .filter(Boolean);
    const proxy =
      draft.locationMode === 'spoof-only' || draft.proxy.protocol === 'none'
        ? { ...EMPTY_PROXY }
        : { ...draft.proxy, host: draft.proxy.host.trim() };
    onSave({
      ...draft,
      name: draft.name.trim(),
      startUrl: normalizeUrl(draft.startUrl),
      tags,
      proxy,
      locationMode: draft.locationMode === 'proxy' && proxy.protocol !== 'none' ? 'proxy' : draft.locationMode,
      fingerprint: alignFingerprintToCountry(draft.fingerprint, draft.country),
      updatedAt: Date.now(),
    });
  }

  async function handleTestProxy() {
    setTesting(true);
    setTestResult(null);
    try {
      const result = await testProxy({
        host: draft.proxy.host.trim(),
        port: draft.proxy.port,
        protocol: draft.proxy.protocol,
        username: draft.proxy.username,
        password: draft.proxy.password,
      });
      setTestResult(result);
    } catch (err) {
      setTestResult({
        reachable: false,
        latencyMs: 0,
        message: err instanceof Error ? err.message : 'Proxy test failed.',
      });
    } finally {
      setTesting(false);
    }
  }

  async function handleAutoMatchCountry() {
    setMatching(true);
    setMatchMessage('');
    try {
      if (draft.proxy.protocol !== 'none') {
        const result = await testProxy({
          host: draft.proxy.host.trim(),
          port: draft.proxy.port,
          protocol: draft.proxy.protocol,
          username: draft.proxy.username,
          password: draft.proxy.password,
        });
        setTestResult(result);
        if (!result.reachable) {
          setMatchMessage(result.message);
          return;
        }
      }
      const detected = await detectExitCountry(
        draft.locationMode === 'proxy' && draft.proxy.protocol !== 'none' ? draft.proxy : undefined,
      );
      if (!detected.ok || !detected.countryCode) {
        setMatchMessage(detected.message ?? 'Could not detect the exit country. Check the proxy/VPN connection and try again.');
        return;
      }
      const preset =
        findCountryPreset(detected.countryCode) ??
        findPresetByTimezone(detected.timezone ?? '');
      if (!preset) {
        setMatchMessage(
          `Exit country ${detected.countryCode} (${detected.countryName ?? detected.countryCode}) is not in the preset list — pick it manually in Container & Country.`,
        );
        return;
      }
      const cityMatch = preset.cities.find(
        (c) => detected.city && c.name.toLowerCase() === detected.city.toLowerCase(),
      );
      const nextCountry = buildProfileCountry(preset, cityMatch?.name, draft.fingerprint.seed, {
        latitude: detected.latitude ?? cityMatch?.lat ?? preset.cities[0].lat,
        longitude: detected.longitude ?? cityMatch?.lon ?? preset.cities[0].lon,
        accuracy: 15000,
        city: detected.city ?? cityMatch?.name ?? preset.cities[0].name,
      });
      update({
        country: nextCountry,
        locationMode: draft.proxy.protocol !== 'none' ? 'proxy' : draft.locationMode,
        fingerprint: alignFingerprintToCountry(draft.fingerprint, nextCountry),
      });
      setMatchMessage(
        `Auto-matched: exit IP is in ${nextCountry.flag} ${nextCountry.city}, ${nextCountry.countryName} (${nextCountry.timezone}). GPS, timezone and languages synced.`,
      );
    } catch (err) {
      setMatchMessage(err instanceof Error ? err.message : 'Auto-match failed. Please try again.');
    } finally {
      setMatching(false);
    }
  }

  function applySavedProxy(id: string) {
    if (!id) {
      update({ proxy: { ...EMPTY_PROXY }, locationMode: 'spoof-only' });
      return;
    }
    if (id === 'custom') {
      update({ proxy: { ...draft.proxy, savedProxyId: undefined }, locationMode: 'proxy' });
      return;
    }
    const saved = savedProxies.find((p) => p.id === id);
    if (!saved) return;
    update({
      locationMode: 'proxy',
      proxy: {
        protocol: saved.protocol,
        host: saved.host,
        port: saved.port,
        username: saved.username,
        password: saved.password,
        savedProxyId: saved.id,
      },
    });
  }

  function changeProtocol(protocol: ProxyProtocol) {
    update({
      proxy: { ...draft.proxy, protocol, savedProxyId: undefined },
      locationMode: protocol === 'none' ? 'spoof-only' : 'proxy',
    });
  }

  function newFingerprint() {
    const base = randomizeFingerprint(draft.os);
    update({ fingerprint: alignFingerprintToCountry(base, draft.country) });
  }

  const tabs: Array<{ id: SheetTab; label: string }> = [
    { id: 'container', label: 'Container & Country' },
    { id: 'proxy', label: 'Proxy' },
    { id: 'fingerprint', label: 'Fingerprint Shield' },
  ];

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/70" role="dialog" aria-modal="true">
      <button type="button" aria-label="Close" className="absolute inset-0 cursor-default" onClick={onClose} />
      <div className="animate-sheet relative flex max-h-[94dvh] w-full max-w-lg flex-col overflow-hidden rounded-t-2xl border border-[#3A3944] bg-panel shadow-sheet">
        <div className="flex justify-center pt-2" aria-hidden="true">
          <span className="h-1 w-10 rounded-full bg-[#42414D]" />
        </div>
        <div className="flex items-center justify-between px-4 py-3">
          <div className="min-w-0">
            <h2 className="truncate text-base font-bold text-[#FBFBFE]">{isNew ? 'New Profile' : draft.name}</h2>
            <p className="truncate text-xs text-[#8F8F9D]">
              {country.flag} {country.city}, {country.countryName} · {osLabel(draft.os)} ·{' '}
              {draft.locationMode === 'proxy' ? 'Country + Proxy' : 'Spoof-Only'}
            </p>
          </div>
          <button type="button" onClick={onClose} className="rounded-full border border-[#3A3944] bg-input p-2 text-[#FBFBFE]" aria-label="Close sheet">
            <X size={16} />
          </button>
        </div>

        <div className="flex gap-1 px-3" role="tablist" aria-label="Profile sections">
          {tabs.map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={tab === t.id}
              onClick={() => setTab(t.id)}
              className={`rounded-t-xl px-3 py-2 text-[13px] font-semibold transition ${
                tab === t.id ? 'bg-input text-[#80EBFF]' : 'text-[#8F8F9D] hover:text-[#FBFBFE]'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto border-t border-[#3A3944] px-4 py-4">
          {error && (
            <div className="mb-3 rounded-xl border border-red-800 bg-red-950/60 px-3 py-2 text-xs text-red-300" role="alert">
              {error}
            </div>
          )}

          {tab === 'container' && (
            <div className="space-y-4">
              <div>
                <label className="label" htmlFor="p-name">Container name</label>
                <input
                  id="p-name"
                  className="input"
                  value={draft.name}
                  onChange={(e) => update({ name: e.target.value })}
                  placeholder="e.g. Work"
                  autoFocus={!isNew}
                />
              </div>

              <div>
                <span className="label">Container color</span>
                <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Container color">
                  {CONTAINER_COLORS.map((color) => (
                    <button
                      key={color}
                      type="button"
                      role="radio"
                      aria-checked={draft.containerColor === color}
                      aria-label={`Container color ${color}`}
                      onClick={() => update({ containerColor: color })}
                      className={`h-8 w-8 rounded-full border-2 transition active:scale-95 ${
                        draft.containerColor === color ? 'border-white' : 'border-transparent'
                      }`}
                      style={{ backgroundColor: color }}
                    />
                  ))}
                </div>
              </div>

              <div>
                <span className="label">Spoofed operating system</span>
                <div className="grid grid-cols-3 gap-2">
                  {(
                    [
                      { id: 'android-mobile' as OsType, label: 'Android', icon: Smartphone },
                      { id: 'windows' as OsType, label: 'Windows', icon: Monitor },
                      { id: 'macos' as OsType, label: 'macOS', icon: Monitor },
                    ]
                  ).map(({ id, label, icon: Icon }) => (
                    <button
                      key={id}
                      type="button"
                      onClick={() => changeOs(id)}
                      aria-pressed={draft.os === id}
                      className={`flex flex-col items-center gap-1 rounded-xl border px-2 py-3 text-xs font-semibold transition active:scale-[0.98] ${
                        draft.os === id
                          ? 'border-accent bg-accent/15 text-[#80EBFF]'
                          : 'border-[#3A3944] bg-input text-[#FBFBFE]'
                      }`}
                    >
                      <Icon size={18} />
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <span className="label">Location mode</span>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => changeLocationMode('proxy')}
                    aria-pressed={draft.locationMode === 'proxy'}
                    className={`rounded-xl border px-3 py-2.5 text-left transition active:scale-[0.98] ${
                      draft.locationMode === 'proxy'
                        ? 'border-accent bg-accent/15'
                        : 'border-[#3A3944] bg-input'
                    }`}
                  >
                    <span className="block text-xs font-bold text-[#FBFBFE]">Country + Proxy</span>
                    <span className="block text-[11px] text-[#8F8F9D]">Route via HTTP/SOCKS proxy, geo auto-syncs to its exit country.</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => changeLocationMode('spoof-only')}
                    aria-pressed={draft.locationMode === 'spoof-only'}
                    className={`rounded-xl border px-3 py-2.5 text-left transition active:scale-[0.98] ${
                      draft.locationMode === 'spoof-only'
                        ? 'border-accent bg-accent/15'
                        : 'border-[#3A3944] bg-input'
                    }`}
                  >
                    <span className="block text-xs font-bold text-[#FBFBFE]">Spoof-Only</span>
                    <span className="block text-[11px] text-[#8F8F9D]">No proxy — use current connection / system VPN, spoof GPS + TZ.</span>
                  </button>
                </div>
              </div>

              <div>
                <label className="label" htmlFor="p-country-search">Country &amp; City</label>
                <input
                  id="p-country-search"
                  className="input"
                  value={countryQuery}
                  onChange={(e) => setCountryQuery(e.target.value)}
                  placeholder="Search 57 countries or cities…"
                  autoCapitalize="off"
                  autoCorrect="off"
                />
                <div className="mt-2 max-h-44 overflow-y-auto rounded-xl border border-[#3A3944] bg-input" role="listbox" aria-label="Countries">
                  {matchingCountries.length === 0 ? (
                    <p className="px-3 py-3 text-xs text-[#8F8F9D]">No countries match “{countryQuery}”.</p>
                  ) : (
                    matchingCountries.map((preset) => {
                      const selected = preset.code === country.countryCode;
                      return (
                        <button
                          key={preset.code}
                          type="button"
                          role="option"
                          aria-selected={selected}
                          onClick={() => applyCountry(preset.code)}
                          className={`flex w-full items-center gap-2.5 px-3 py-2 text-left text-sm transition hover:bg-[#2B2A33] ${
                            selected ? 'bg-accent/15 font-bold text-[#FBFBFE]' : 'text-[#CFCFD8]'
                          }`}
                        >
                          <span className="text-base" aria-hidden="true">{preset.flag}</span>
                          <span className="min-w-0 flex-1 truncate">{preset.name}</span>
                          <span className="text-[11px] text-[#8F8F9D]">{preset.timezone}</span>
                          {selected && <span className="text-[10px] font-bold uppercase text-[#80EBFF]">Active</span>}
                        </button>
                      );
                    })
                  )}
                </div>
              </div>

              <div>
                <span className="label">City (GPS anchor)</span>
                <div className="flex flex-wrap gap-1.5">
                  {(findCountryPreset(country.countryCode)?.cities ?? []).map((city) => (
                    <button
                      key={city.name}
                      type="button"
                      onClick={() => applyCountry(country.countryCode, city.name)}
                      aria-pressed={country.city === city.name}
                      className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1.5 text-xs font-semibold transition active:scale-[0.98] ${
                        country.city === city.name
                          ? 'border-accent bg-accent text-white'
                          : 'border-[#3A3944] bg-input text-[#CFCFD8]'
                      }`}
                    >
                      <MapPin size={11} /> {city.name}
                    </button>
                  ))}
                </div>
              </div>

              <div className="rounded-xl border border-[#3A3944] bg-input px-3 py-2.5 text-[11px] leading-relaxed text-[#CFCFD8]">
                <p>
                  <span className="font-semibold text-[#FBFBFE]">Timezone:</span> {country.timezone} ({formatTimezoneOffset(country.timezoneOffset)})
                </p>
                <p>
                  <span className="font-semibold text-[#FBFBFE]">Languages:</span> {country.languages.join(', ')}
                </p>
                <p>
                  <span className="font-semibold text-[#FBFBFE]">Accept-Language:</span> {country.acceptLanguage}
                </p>
                <p>
                  <span className="font-semibold text-[#FBFBFE]">GPS:</span> {country.latitude.toFixed(5)}, {country.longitude.toFixed(5)} (±{country.accuracy} m)
                </p>
              </div>

              <button type="button" className="btn-ghost w-full" onClick={randomizeCoordinates}>
                <Shuffle size={15} /> Randomize Coordinates
              </button>

              <div>
                <label className="label" htmlFor="p-url">Start URL</label>
                <input
                  id="p-url"
                  className="input"
                  type="url"
                  inputMode="url"
                  value={draft.startUrl}
                  onChange={(e) => update({ startUrl: e.target.value })}
                  placeholder="https://www.google.com"
                />
              </div>

              <div>
                <label className="label" htmlFor="p-tags">Tags (comma separated)</label>
                <input
                  id="p-tags"
                  className="input"
                  value={tagsText}
                  onChange={(e) => setTagsText(e.target.value)}
                  placeholder="work, client-a"
                />
              </div>
            </div>
          )}

          {tab === 'proxy' && (
            <div className="space-y-4">
              <div>
                <span className="label">Connection</span>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => changeLocationMode('spoof-only')}
                    aria-pressed={draft.locationMode === 'spoof-only'}
                    className={`rounded-xl border px-3 py-2.5 text-left transition active:scale-[0.98] ${
                      draft.locationMode === 'spoof-only' ? 'border-accent bg-accent/15' : 'border-[#3A3944] bg-input'
                    }`}
                  >
                    <span className="block text-xs font-bold text-[#FBFBFE]">None / System VPN</span>
                    <span className="block text-[11px] text-[#8F8F9D]">Direct connection; OS-level VPN still applies.</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => changeLocationMode('proxy')}
                    aria-pressed={draft.locationMode === 'proxy'}
                    className={`rounded-xl border px-3 py-2.5 text-left transition active:scale-[0.98] ${
                      draft.locationMode === 'proxy' ? 'border-accent bg-accent/15' : 'border-[#3A3944] bg-input'
                    }`}
                  >
                    <span className="block text-xs font-bold text-[#FBFBFE]">Proxy</span>
                    <span className="block text-[11px] text-[#8F8F9D]">Route this container through a proxy.</span>
                  </button>
                </div>
              </div>

              <div>
                <label className="label" htmlFor="p-saved-proxy">Saved proxy</label>
                <select
                  id="p-saved-proxy"
                  className="input"
                  value={draft.proxy.savedProxyId ?? (draft.proxy.protocol === 'none' ? '' : 'custom')}
                  onChange={(e) => applySavedProxy(e.target.value)}
                >
                  <option value="">No proxy (direct / system VPN)</option>
                  <option value="custom">Custom proxy…</option>
                  {savedProxies.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.label} — {p.protocol}://{p.host}:{p.port}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="label" htmlFor="p-protocol">Protocol</label>
                <select
                  id="p-protocol"
                  className="input"
                  value={draft.proxy.protocol}
                  onChange={(e) => changeProtocol(e.target.value as ProxyProtocol)}
                >
                  <option value="none">None (direct / system VPN)</option>
                  <option value="http">HTTP</option>
                  <option value="https">HTTPS</option>
                  <option value="socks4">SOCKS4</option>
                  <option value="socks5">SOCKS5</option>
                </select>
              </div>

              {draft.proxy.protocol !== 'none' && (
                <>
                  <div className="grid grid-cols-[1fr_110px] gap-2">
                    <div>
                      <label className="label" htmlFor="p-host">Host</label>
                      <input
                        id="p-host"
                        className="input"
                        value={draft.proxy.host}
                        onChange={(e) => update({ proxy: { ...draft.proxy, host: e.target.value } })}
                        placeholder="proxy.example.com"
                        autoCapitalize="off"
                        autoCorrect="off"
                      />
                    </div>
                    <div>
                      <label className="label" htmlFor="p-port">Port</label>
                      <input
                        id="p-port"
                        className="input"
                        type="number"
                        inputMode="numeric"
                        min={1}
                        max={65535}
                        value={draft.proxy.port || ''}
                        onChange={(e) => update({ proxy: { ...draft.proxy, port: Number(e.target.value) } })}
                        placeholder="1080"
                      />
                    </div>
                  </div>
                  <div>
                    <label className="label" htmlFor="p-user">Username</label>
                    <input
                      id="p-user"
                      className="input"
                      value={draft.proxy.username}
                      onChange={(e) => update({ proxy: { ...draft.proxy, username: e.target.value } })}
                      autoCapitalize="off"
                      autoCorrect="off"
                    />
                  </div>
                  <div>
                    <label className="label" htmlFor="p-pass">Password</label>
                    <div className="relative">
                      <input
                        id="p-pass"
                        className="input pr-11"
                        type={showProxyPass ? 'text' : 'password'}
                        value={draft.proxy.password}
                        onChange={(e) => update({ proxy: { ...draft.proxy, password: e.target.value } })}
                        autoCapitalize="off"
                        autoCorrect="off"
                      />
                      <button
                        type="button"
                        className="absolute right-2 top-1/2 -translate-y-1/2 text-[#8F8F9D]"
                        onClick={() => setShowProxyPass((v) => !v)}
                        aria-label={showProxyPass ? 'Hide proxy password' : 'Show proxy password'}
                      >
                        {showProxyPass ? <EyeOff size={17} /> : <Eye size={17} />}
                      </button>
                    </div>
                  </div>
                  <p className="text-[11px] leading-relaxed text-[#8F8F9D]">
                    Credentials are passed to the native browser for HTTP-auth challenges and SOCKS
                    handshakes. Stored only on this device (and inside the encrypted sync bundle).
                  </p>
                </>
              )}

              <button type="button" className="btn-ghost w-full" onClick={handleTestProxy} disabled={testing || draft.proxy.protocol === 'none'}>
                <Radar size={15} /> {testing ? 'Testing proxy…' : 'Test Proxy'}
              </button>
              {testResult && (
                <div
                  className={`rounded-xl border px-3 py-2 text-xs ${
                    testResult.reachable
                      ? 'border-accent bg-accent/10 text-[#80EBFF]'
                      : 'border-red-800 bg-red-950/60 text-red-300'
                  }`}
                  role="status"
                >
                  {testResult.message}
                  {testResult.latencyMs > 0 && <span className="text-[#8F8F9D]"> · {testResult.latencyMs} ms</span>}
                </div>
              )}

              <button type="button" className="btn-primary w-full" onClick={handleAutoMatchCountry} disabled={matching}>
                <Globe size={15} /> {matching ? 'Detecting exit country…' : 'Check Proxy & Auto-Match Country'}
              </button>
              {matchMessage && (
                <p className="rounded-xl border border-[#3A3944] bg-input px-3 py-2 text-xs leading-relaxed text-[#CFCFD8]" role="status">
                  {matchMessage}
                </p>
              )}
              <p className="text-[11px] leading-relaxed text-[#8F8F9D]">
                Probes the exit IP through the proxy (or your current VPN in Spoof-Only mode), then
                syncs country, city GPS, timezone and browser languages to match.
              </p>
            </div>
          )}

          {tab === 'fingerprint' && (
            <div className="space-y-4">
              <div className="flex items-center gap-2 rounded-xl border border-[#3A3944] bg-input px-3 py-2">
                <Globe size={16} className="shrink-0 text-[#A470FF]" />
                <div className="min-w-0">
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-[#8F8F9D]">User-Agent</p>
                  <p className="truncate text-xs text-[#FBFBFE]" title={fp.userAgent}>{fp.userAgent}</p>
                </div>
              </div>

              <div className="rounded-xl border border-[#3A3944] bg-input px-3 py-2 text-xs">
                <p className="text-[10px] font-semibold uppercase tracking-wider text-[#8F8F9D]">WebGL</p>
                <p className="mt-0.5 text-[#FBFBFE]">{fp.webglVendor}</p>
                <p className="mt-0.5 break-words text-[#CFCFD8]">{fp.webglRenderer}</p>
              </div>

              <div className="grid grid-cols-2 gap-2 text-xs">
                {[
                  ['Platform', fp.platform],
                  ['CPU cores', String(fp.hardwareConcurrency)],
                  ['Device memory', `${fp.deviceMemory} GB`],
                  ['Screen', `${fp.screenWidth}×${fp.screenHeight}`],
                  ['Available', `${fp.availWidth}×${fp.availHeight}`],
                  ['Device pixel ratio', String(fp.devicePixelRatio)],
                  ['Color depth', String(fp.colorDepth)],
                  ['Timezone', fp.timezone],
                  ['Languages', fp.languages.join(', ')],
                  ['Touch points', String(fp.maxTouchPoints)],
                  ['WebRTC', 'Filtered · host/mDNS hidden'],
                  ['Seed', String(fp.seed)],
                ].map(([k, v]) => (
                  <div key={k} className="rounded-xl border border-[#3A3944] bg-input px-3 py-2">
                    <p className="text-[10px] font-semibold uppercase tracking-wider text-[#8F8F9D]">{k}</p>
                    <p className="mt-0.5 truncate font-medium text-[#FBFBFE]" title={v}>{v}</p>
                  </div>
                ))}
              </div>

              <div className="rounded-xl border border-[#3A3944] bg-input px-3 py-2 text-xs leading-relaxed text-[#CFCFD8]">
                <p className="flex items-center gap-1.5 font-semibold text-[#FBFBFE]">
                  <Lock size={12} className="text-[#A470FF]" /> WebRTC mode: Filtered
                </p>
                <p className="mt-1">
                  Local/host ICE candidates and mDNS names are stripped from SDP, so WebRTC cannot
                  leak the real IP or hostname. Relay candidates pass through unchanged.
                </p>
              </div>

              <button type="button" className="btn-primary w-full" onClick={newFingerprint}>
                <Dices size={15} /> New Fingerprint
              </button>
              <p className="text-[11px] leading-relaxed text-[#8F8F9D]">
                Generates a fresh UA/WebGL/screen identity for the spoofed OS. Timezone and languages
                stay synced to {country.flag} {country.city}. Canvas, audio and WebGL noise derive
                deterministically from the new seed, so the identity stays stable afterwards.
              </p>

              <button
                type="button"
                className="flex w-full items-center justify-between rounded-xl border border-[#3A3944] bg-input px-3 py-2.5 text-sm font-semibold text-[#FBFBFE]"
                onClick={() => setShowFpDetails((v) => !v)}
                aria-expanded={showFpDetails}
              >
                Inspect spoof script
                <ChevronDown size={16} className={`transition-transform ${showFpDetails ? 'rotate-180' : ''}`} />
              </button>
              {showFpDetails && (
                <pre className="max-h-64 overflow-auto whitespace-pre-wrap break-all rounded-xl border border-[#3A3944] bg-black/50 p-3 text-[10px] leading-relaxed text-[#80EBFF]">
                  {`navigator.userAgent = "${fp.userAgent}"
navigator.platform = "${fp.platform}"
navigator.hardwareConcurrency = ${fp.hardwareConcurrency}
navigator.deviceMemory = ${fp.deviceMemory}
navigator.languages = ${JSON.stringify(fp.languages)}
navigator.language = "${fp.languages[0] ?? ''}"
navigator.webdriver = false
screen = ${fp.screenWidth}x${fp.screenHeight} @${fp.devicePixelRatio}x, ${fp.colorDepth}-bit
WebGL vendor = "${fp.webglVendor}"
WebGL renderer = "${fp.webglRenderer}"
timezone = "${fp.timezone}" (Intl.DateTimeFormat + Date.getTimezoneOffset)
geolocation = ${country.latitude.toFixed(5)}, ${country.longitude.toFixed(5)} (${country.city}, ±${country.accuracy} m)
canvas/audio noise seed = ${fp.seed}
WebRTC: host/mDNS candidates filtered, relay preserved`}
                </pre>
              )}
            </div>
          )}
        </div>

        <div className="flex gap-2 border-t border-[#3A3944] px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
          <button type="button" className="btn-ghost flex-1" onClick={onClose}>Cancel</button>
          <button type="button" className="btn-primary flex-[2]" onClick={handleSave}>
            {isNew ? 'Create Profile' : 'Save Profile'}
          </button>
        </div>
      </div>
    </div>
  );
}
