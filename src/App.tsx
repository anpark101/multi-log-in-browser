import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Cloud,
  Copy,
  Download,
  Eye,
  EyeOff,
  GitBranch,
  Globe,
  KeyRound,
  LayoutGrid,
  Lock,
  Play,
  Plus,
  RefreshCw,
  Search,
  Server,
  Shield,
  ShieldCheck,
  Smartphone,
  Monitor,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type { Profile, ProxyProtocol, SavedProxy, SyncSettings } from './types';
import { osLabel } from './types';
import {
  cloneProfile,
  createProfile,
  loadProfiles,
  loadProxies,
  loadSyncSettings,
  migrateProfile,
  newId,
  parseBulkProxies,
  saveProfiles,
  saveProxies,
  saveSyncSettings,
} from './services/store';
import { GitHubSyncService } from './services/githubSync';
import {
  deleteProfileData,
  extractProfileSession,
  isNative,
  launchProfile,
  restoreProfileSession,
} from './native/AntiDetectBrowser';
import ProfileSheet, { type SheetTab } from './components/ProfileSheet';
import { formatTimezoneOffset, timezoneAbbreviation } from './data/countryPresets';

type Tab = 'profiles' | 'proxies' | 'sync';

interface SheetState {
  profile: Profile;
  key: number;
  tab: SheetTab;
}

function formatTime(ts?: number): string {
  if (!ts) return 'never';
  return new Date(ts).toLocaleString();
}

function OsIcon({ os }: { os: Profile['os'] }) {
  return os === 'android-mobile' ? <Smartphone size={12} /> : <Monitor size={12} />;
}

/** Firefox-style emblem: shield outline with a flame/fox core. */
function FirefoxEmblem() {
  return (
    <svg width="34" height="34" viewBox="0 0 48 48" role="img" aria-label="Firefox MultiProfile emblem" className="shrink-0">
      <defs>
        <linearGradient id="fxbrand" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="#FF9400" />
          <stop offset="50%" stopColor="#FF298A" />
          <stop offset="100%" stopColor="#9059FF" />
        </linearGradient>
      </defs>
      <path
        d="M24 3 L41 10 V24 C41 35 34 42 24 45 C14 42 7 35 7 24 V10 Z"
        fill="none"
        stroke="url(#fxbrand)"
        strokeWidth="3"
        strokeLinejoin="round"
      />
      <path
        d="M24 12 C27 17 31 20 31 26 C31 31 28 34 24 34 C20 34 17 31 17 26 C17 23 18.5 21 20 19 C20.3 21 21.5 22 23 22.6 C22 18.5 22.6 14.5 24 12 Z"
        fill="url(#fxbrand)"
      />
    </svg>
  );
}

export default function App() {
  const [profiles, setProfiles] = useState<Profile[]>(() => loadProfiles());
  const [proxies, setProxies] = useState<SavedProxy[]>(() => loadProxies());
  const [sync, setSync] = useState<SyncSettings>(() => loadSyncSettings());
  const [tab, setTab] = useState<Tab>('profiles');
  const [search, setSearch] = useState('');
  const [osFilter, setOsFilter] = useState<'all' | Profile['os']>('all');
  const [sheet, setSheet] = useState<SheetState | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [launchingId, setLaunchingId] = useState<string | null>(null);
  const [toast, setToast] = useState<string>('');
  const [syncLog, setSyncLog] = useState<string[]>([]);
  const [busySync, setBusySync] = useState<string | null>(null);
  const [showToken, setShowToken] = useState(false);
  const [showMaster, setShowMaster] = useState(false);
  const [newProxy, setNewProxy] = useState({
    label: '',
    protocol: 'http' as Exclude<ProxyProtocol, 'none'>,
    host: '',
    port: 8080,
    username: '',
    password: '',
  });
  const [bulkText, setBulkText] = useState('');
  const [proxyError, setProxyError] = useState('');
  const toastTimer = useRef<number | undefined>(undefined);

  useEffect(() => saveProfiles(profiles), [profiles]);
  useEffect(() => saveProxies(proxies), [proxies]);
  useEffect(() => saveSyncSettings(sync), [sync]);

  function showToast(message: string) {
    setToast(message);
    window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(''), 4500);
  }

  function log(message: string) {
    setSyncLog((lines) => [`${new Date().toLocaleTimeString()}  ${message}`, ...lines].slice(0, 120));
  }

  function makeSyncService(): GitHubSyncService {
    if (!sync.token.trim()) throw new Error('Enter your GitHub Personal Access Token first.');
    if (!sync.repo.trim()) throw new Error('Enter the repository as owner/repo first.');
    return new GitHubSyncService({ token: sync.token, repo: sync.repo, branch: sync.branch || 'sync-data' });
  }

  async function maybeAutoPush(profile: Profile, allProfiles: Profile[]) {
    if (!sync.autoSync || !sync.token.trim() || !sync.repo.trim() || !sync.masterPassword) return;
    try {
      const service = makeSyncService();
      const cookies = await extractProfileSession(profile).catch(() => []);
      await service.pushProfile(profile, cookies, sync.masterPassword);
      setProfiles((current) =>
        current.map((p) => (p.id === profile.id ? { ...p, lastSyncedAt: Date.now() } : p)),
      );
      log(`Auto-sync: pushed "${profile.name}".`);
      void allProfiles;
    } catch (err) {
      log(`Auto-sync failed for "${profile.name}": ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  function openCreate(prefill?: Partial<Profile>, initialTab: SheetTab = 'container') {
    const draft = createProfile({
      name: 'New profile',
      os: 'android-mobile',
      startUrl: 'https://www.google.com',
      ...prefill,
    });
    setSheet({ profile: { ...draft, id: `draft_${newId('p')}` }, key: Date.now(), tab: initialTab });
  }

  function openEdit(profile: Profile, initialTab: SheetTab = 'container') {
    setSheet({ profile: migrateProfile(profile).profile, key: Date.now(), tab: initialTab });
  }

  function handleSaveProfile(saved: Profile) {
    const isDraft = saved.id.startsWith('draft_');
    const finalProfile: Profile = isDraft
      ? { ...saved, id: newId('profile'), createdAt: Date.now() }
      : saved;
    setProfiles((current) => {
      const exists = current.some((p) => p.id === finalProfile.id);
      return exists
        ? current.map((p) => (p.id === finalProfile.id ? finalProfile : p))
        : [finalProfile, ...current];
    });
    setSheet(null);
    showToast(`Profile "${finalProfile.name}" saved.`);
    void maybeAutoPush(finalProfile, profiles);
  }

  async function handleLaunch(profile: Profile) {
    setLaunchingId(profile.id);
    try {
      await launchProfile(profile);
      setProfiles((current) =>
        current.map((p) => (p.id === profile.id ? { ...p, lastLaunchedAt: Date.now() } : p)),
      );
      showToast(
        isNative()
          ? `Launching "${profile.name}" in its isolated browser…`
          : `Opened "${profile.name}" in a new browser tab (install the APK for isolated profiles).`,
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to launch profile.');
    } finally {
      setLaunchingId(null);
    }
  }

  function handleClone(profile: Profile) {
    const copy = cloneProfile(profile);
    setProfiles((current) => [copy, ...current]);
    showToast(`Cloned "${profile.name}" as "${copy.name}".`);
  }

  async function handleDelete(profile: Profile) {
    setConfirmDeleteId(null);
    try {
      await deleteProfileData(profile.id);
    } catch (err) {
      log(`Native data deletion failed for "${profile.name}": ${err instanceof Error ? err.message : String(err)}`);
    }
    setProfiles((current) => current.filter((p) => p.id !== profile.id));
    showToast(`Profile "${profile.name}" deleted.`);
    if (sync.token.trim() && sync.repo.trim()) {
      try {
        await makeSyncService().deleteRemoteProfile(profile.id);
        log(`Deleted remote bundle for "${profile.name}".`);
      } catch (err) {
        log(`Remote delete skipped for "${profile.name}": ${err instanceof Error ? err.message : String(err)}`);
      }
    }
  }

  function handleAddProxy() {
    setProxyError('');
    if (!newProxy.host.trim()) {
      setProxyError('Proxy host is required.');
      return;
    }
    if (!newProxy.port || newProxy.port < 1 || newProxy.port > 65535) {
      setProxyError('Proxy port must be between 1 and 65535.');
      return;
    }
    const proxy: SavedProxy = {
      id: newId('proxy'),
      label: newProxy.label.trim() || `${newProxy.host.trim()}:${newProxy.port}`,
      protocol: newProxy.protocol,
      host: newProxy.host.trim(),
      port: Number(newProxy.port),
      username: newProxy.username.trim(),
      password: newProxy.password,
      createdAt: Date.now(),
    };
    setProxies((current) => [proxy, ...current]);
    setNewProxy({ label: '', protocol: 'http', host: '', port: 8080, username: '', password: '' });
    showToast(`Proxy "${proxy.label}" saved.`);
  }

  function handleBulkImport() {
    setProxyError('');
    const parsed = parseBulkProxies(bulkText);
    if (!parsed.length) {
      setProxyError('No valid lines found. Expected host:port:user:pass per line.');
      return;
    }
    const imported: SavedProxy[] = parsed.map((p) => ({ ...p, id: newId('proxy'), createdAt: Date.now() }));
    setProxies((current) => [...imported, ...current]);
    setBulkText('');
    showToast(`Imported ${imported.length} prox${imported.length === 1 ? 'y' : 'ies'}.`);
  }

  function updateSync(patch: Partial<SyncSettings>) {
    setSync((current) => ({ ...current, ...patch }));
  }

  async function handlePushAll() {
    setBusySync('push');
    try {
      const service = makeSyncService();
      if (!sync.masterPassword) throw new Error('Enter your master encryption password first.');
      log(`Pushing ${profiles.length} profile(s) to ${sync.repo} (${sync.branch || 'sync-data'})…`);
      const results = await service.pushAll(profiles, sync.masterPassword, async (profileId) => {
        const profile = profiles.find((p) => p.id === profileId);
        return profile ? extractProfileSession(profile).catch(() => []) : [];
      });
      const okIds = new Set(results.filter((r) => r.ok).map((r) => r.profileId));
      setProfiles((current) =>
        current.map((p) => (okIds.has(p.id) ? { ...p, lastSyncedAt: Date.now() } : p)),
      );
      for (const r of results) {
        const p = profiles.find((x) => x.id === r.profileId);
        log(r.ok ? `✓ Pushed "${p?.name ?? r.profileId}"` : `✗ "${p?.name ?? r.profileId}": ${r.error}`);
      }
      const failed = results.filter((r) => !r.ok).length;
      updateSync({
        lastSyncAt: Date.now(),
        lastSyncStatus: failed ? `Push completed with ${failed} error(s).` : 'Push completed.',
      });
      showToast(failed ? `Push finished with ${failed} error(s) — see sync log.` : 'All profiles pushed (encrypted).');
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      log(`Push failed: ${message}`);
      updateSync({ lastSyncStatus: `Push failed: ${message}` });
      showToast(message);
    } finally {
      setBusySync(null);
    }
  }

  async function handlePullAll() {
    setBusySync('pull');
    try {
      const service = makeSyncService();
      if (!sync.masterPassword) throw new Error('Enter your master encryption password first.');
      log(`Pulling encrypted profiles from ${sync.repo} (${sync.branch || 'sync-data'})…`);
      const bundles = await service.pullAll(sync.masterPassword);
      if (!bundles.length) {
        log('No encrypted profile bundles found on the sync branch.');
        showToast('No remote profiles found on the sync branch.');
        return;
      }
      const merged = new Map(profiles.map((p) => [p.id, p]));
      for (const bundle of bundles) {
        const remote = { ...migrateProfile(bundle.profile).profile, lastSyncedAt: Date.now() };
        merged.set(remote.id, remote);
        const restored = await restoreProfileSession(remote, bundle.cookies ?? []).catch(() => 0);
        log(`✓ Pulled "${remote.name}" (${bundle.cookies?.length ?? 0} cookies, ${restored} restored).`);
      }
      setProfiles([...merged.values()].sort((a, b) => b.updatedAt - a.updatedAt));
      updateSync({ lastSyncAt: Date.now(), lastSyncStatus: 'Pull completed.' });
      showToast(`Pulled ${bundles.length} profile(s) from the cloud.`);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      log(`Pull failed: ${message}`);
      updateSync({ lastSyncStatus: `Pull failed: ${message}` });
      showToast(message);
    } finally {
      setBusySync(null);
    }
  }

  async function handleTestConnection() {
    setBusySync('test');
    try {
      const fullName = await makeSyncService().testConnection();
      log(`Connection OK: ${fullName}`);
      showToast(`Connected to ${fullName}.`);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      log(`Connection test failed: ${message}`);
      showToast(message);
    } finally {
      setBusySync(null);
    }
  }

  async function handleEnsureBranch() {
    setBusySync('branch');
    try {
      const service = makeSyncService();
      const sha = await service.ensureBranch();
      log(`Sync branch "${service.branch}" ready at ${sha.slice(0, 7)}.`);
      showToast(`Branch "${service.branch}" is ready.`);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      log(`Branch creation failed: ${message}`);
      showToast(message);
    } finally {
      setBusySync(null);
    }
  }

  const filteredProfiles = useMemo(() => {
    const q = search.trim().toLowerCase();
    return profiles.filter((p) => {
      if (osFilter !== 'all' && p.os !== osFilter) return false;
      if (!q) return true;
      const country = p.country;
      return [
        p.name,
        p.startUrl,
        p.proxy.host,
        p.tags.join(' '),
        osLabel(p.os),
        p.fingerprint.platform,
        country?.countryName ?? '',
        country?.city ?? '',
        country?.countryCode ?? '',
        country?.timezone ?? '',
      ]
        .join(' ')
        .toLowerCase()
        .includes(q);
    });
  }, [profiles, search, osFilter]);

  const syncConfigured = Boolean(sync.token.trim() && sync.repo.trim() && sync.masterPassword);
  const branchName = sync.branch || 'sync-data';

  return (
    <div className="mx-auto flex min-h-dvh w-full max-w-xl flex-col bg-ink">
      {/* Fenix header: emblem, title, sync-data pill, fingerprint-shield badge */}
      <header className="sticky top-0 z-30 border-b border-[#3A3944] bg-panel">
        <div className="flex items-center gap-2.5 px-3 pb-2.5 pt-3">
          <FirefoxEmblem />
          <div className="min-w-0 flex-1">
            <h1 className="truncate text-[15px] font-bold leading-tight text-[#FBFBFE]">
              Multi-Login <span className="brand-text">Browser</span>
            </h1>
            <p className="truncate text-[11px] leading-tight text-[#8F8F9D]">
              {isNative() ? 'Firefox-style Android app' : 'Web preview'} · {profiles.length} container{profiles.length === 1 ? '' : 's'}
            </p>
          </div>
          <button
            type="button"
            onClick={() => setTab('sync')}
            className={`inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2.5 py-1.5 text-[11px] font-bold transition active:scale-[0.98] ${
              syncConfigured
                ? 'border-accent bg-accent/15 text-[#80EBFF]'
                : 'border-[#3A3944] bg-input text-[#8F8F9D]'
            }`}
            title={sync.lastSyncStatus ? `sync-data: ${sync.lastSyncStatus}` : 'GitHub sync-data status'}
            aria-label={`GitHub sync-data ${syncConfigured ? 'configured' : 'not configured'}`}
          >
            <Cloud size={13} />
            <span className={`h-1.5 w-1.5 rounded-full ${syncConfigured ? 'bg-[#80EBFF]' : 'bg-[#8F8F9D]'}`} />
            sync-data
          </button>
          <span
            className="inline-flex shrink-0 items-center gap-1 rounded-full border border-[#A470FF]/50 bg-[#9059FF]/15 px-2.5 py-1.5 text-[11px] font-bold text-[#A470FF]"
            title="Canvas, WebGL, Audio, Navigator, WebRTC and geolocation spoofing active for every container"
          >
            <Shield size={13} /> Shield
          </span>
        </div>
      </header>

      {toast && (
        <div className="fixed bottom-32 left-1/2 z-[60] flex w-[92%] max-w-md -translate-x-1/2 items-center gap-3 rounded-lg border border-[#3A3944] bg-panel px-4 py-3 text-sm text-[#FBFBFE] shadow-sheet" role="status">
          <span className="min-w-0 flex-1">{toast}</span>
          <button type="button" className="shrink-0 font-bold text-[#80EBFF]" onClick={() => setToast('')}>
            OK
          </button>
        </div>
      )}

      <main className="flex-1 px-4 pb-40 pt-4">
        {tab === 'profiles' && (
          <section>
            <div className="mb-2 flex items-end justify-between">
              <h2 className="text-sm font-bold text-[#FBFBFE]">
                Containers{' '}
                <span className="ml-1 rounded-md bg-input px-1.5 py-0.5 text-[11px] font-bold text-[#CFCFD8]">
                  {filteredProfiles.length}
                </span>
              </h2>
              <p className="text-[11px] text-[#8F8F9D]">isolated cookies, cache &amp; storage per container</p>
            </div>

            <div className="mb-3 flex gap-2 overflow-x-auto pb-1" role="group" aria-label="Filter containers by operating system">
              {(
                [
                  { id: 'all' as const, label: 'All containers' },
                  { id: 'android-mobile' as const, label: 'Android' },
                  { id: 'windows' as const, label: 'Windows' },
                  { id: 'macos' as const, label: 'macOS' },
                ]
              ).map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setOsFilter(f.id)}
                  aria-pressed={osFilter === f.id}
                  className={`shrink-0 rounded-full border px-3 py-1.5 text-xs font-semibold transition active:scale-[0.98] ${
                    osFilter === f.id
                      ? 'border-accent bg-accent text-white'
                      : 'border-[#3A3944] bg-input text-[#CFCFD8] hover:text-[#FBFBFE]'
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>

            {filteredProfiles.length === 0 ? (
              <div className="fx-card px-5 py-10 text-center">
                <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-full bg-input text-[#8F8F9D]" aria-hidden="true">
                  <LayoutGrid size={28} />
                </div>
                <h2 className="mt-4 font-bold text-[#FBFBFE]">
                  {profiles.length === 0 ? 'No containers yet' : 'No matching containers'}
                </h2>
                <p className="mx-auto mt-1 max-w-xs text-xs leading-relaxed text-[#CFCFD8]">
                  {profiles.length === 0
                    ? 'Create a container with its own country, proxy and fingerprint — fully isolated from every other container.'
                    : 'Try a different search, or clear the OS filter above.'}
                </p>
                {profiles.length === 0 ? (
                  <button type="button" className="btn-primary mt-4" onClick={() => openCreate()}>
                    <Plus size={16} strokeWidth={2.6} /> New Profile
                  </button>
                ) : (
                  <button
                    type="button"
                    className="btn-ghost mt-4"
                    onClick={() => {
                      setSearch('');
                      setOsFilter('all');
                    }}
                  >
                    Clear search &amp; filters
                  </button>
                )}
              </div>
            ) : (
              <div className="space-y-3">
                {filteredProfiles.map((rawProfile) => {
                  const profile = migrateProfile(rawProfile).profile;
                  const country = profile.country;
                  const hasProxy =
                    profile.locationMode === 'proxy' && profile.proxy.protocol !== 'none' && Boolean(profile.proxy.host);
                  const confirming = confirmDeleteId === profile.id;
                  const tzAbbr = country ? timezoneAbbreviation(country.timezone, country.timezoneOffset) : '';
                  return (
                    <article
                      key={profile.id}
                      className="container-card"
                      style={{ borderLeft: `4px solid ${profile.containerColor}` }}
                    >
                      <div className="p-3.5 pb-2.5">
                        <div className="flex items-start gap-3">
                          <div
                            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-lg font-bold text-white shadow-tab"
                            style={{ backgroundColor: profile.containerColor }}
                            aria-hidden="true"
                          >
                            {(profile.name.trim().charAt(0) || '?').toUpperCase()}
                          </div>
                          <div className="min-w-0 flex-1 pt-0.5">
                            <h3 className="truncate text-[15px] font-bold leading-snug text-[#FBFBFE]">{profile.name}</h3>
                            <p className="flex items-center gap-1 truncate text-xs text-[#8F8F9D]" title={profile.startUrl}>
                              {profile.startUrl.startsWith('https') && <Lock size={11} className="shrink-0 text-[#80EBFF]" />}
                              <span className="truncate">{profile.startUrl.replace(/^https?:\/\//, '')}</span>
                            </p>
                          </div>
                          {!confirming && (
                            <button
                              type="button"
                              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-[#8F8F9D] transition hover:bg-input hover:text-[#FBFBFE]"
                              onClick={() => setConfirmDeleteId(profile.id)}
                              aria-label={`Delete container ${profile.name}`}
                            >
                              <X size={16} />
                            </button>
                          )}
                        </div>

                        <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                          <span
                            className="chip !bg-[#9059FF]/20 !text-[#CDB4FF]"
                            title={`${country.countryName} · ${country.timezone} (${formatTimezoneOffset(country.timezoneOffset)})`}
                          >
                            <span aria-hidden="true">{country.flag}</span> {country.city} • {tzAbbr}
                          </span>
                          <span className="chip" title="Spoofed operating system">
                            <OsIcon os={profile.os} /> {osLabel(profile.os)}
                          </span>
                          <span
                            className="chip"
                            title={
                              hasProxy
                                ? `Via ${profile.proxy.protocol.toUpperCase()} ${profile.proxy.host}:${profile.proxy.port}`
                                : profile.locationMode === 'spoof-only'
                                  ? 'Spoof-Only: direct connection / system VPN'
                                  : 'Direct connection'
                            }
                          >
                            <span className={`h-1.5 w-1.5 rounded-full ${hasProxy ? 'bg-[#80EBFF]' : 'bg-[#8F8F9D]'}`} />
                            {hasProxy
                              ? `${profile.proxy.protocol.toUpperCase()} · ${profile.proxy.host}:${profile.proxy.port}`
                              : profile.locationMode === 'spoof-only'
                                ? 'Spoof-Only'
                                : 'Proxy not set'}
                          </span>
                          <span className="chip" title="Fingerprint shield" aria-label="Fingerprint shield active">
                            <ShieldCheck size={11} className="text-[#A470FF]" /> Shielded
                          </span>
                          {profile.tags.map((t) => (
                            <span key={t} className="chip"># {t}</span>
                          ))}
                        </div>

                        <p className="pt-2 text-[10px] text-[#8F8F9D]">
                          {country.timezone} · {country.languages[0] ?? ''} · Updated {formatTime(profile.updatedAt)}
                          {profile.lastLaunchedAt ? ` · Last launched ${formatTime(profile.lastLaunchedAt)}` : ''}
                          {profile.lastSyncedAt ? ` · Synced ${formatTime(profile.lastSyncedAt)}` : ''}
                        </p>
                      </div>

                      {confirming ? (
                        <div className="m-3.5 mt-1 flex items-center gap-2 rounded-lg border border-[#5a2b2b] bg-[#3a2222] p-2.5">
                          <p className="flex-1 text-xs text-[#ffb4b4]">
                            Delete “{profile.name}” + its isolated data?
                          </p>
                          <button type="button" className="btn-ghost" onClick={() => setConfirmDeleteId(null)}>
                            Cancel
                          </button>
                          <button type="button" className="btn-danger" onClick={() => void handleDelete(profile)}>
                            <Trash2 size={14} /> Delete
                          </button>
                        </div>
                      ) : (
                        <div className="px-3.5 pb-3.5">
                          <button
                            type="button"
                            className="btn-primary w-full"
                            disabled={launchingId === profile.id}
                            onClick={() => void handleLaunch(profile)}
                          >
                            <Play size={16} /> {launchingId === profile.id ? 'Opening…' : 'Open Profile'}
                          </button>
                          <div className="mt-2 grid grid-cols-4 gap-1.5">
                            <button
                              type="button"
                              className="btn-ghost !px-1.5"
                              onClick={() => openEdit(profile, 'container')}
                              aria-label={`Change country for ${profile.name}`}
                              title="Change Country"
                            >
                              <Globe size={14} /> <span className="hidden min-[400px]:inline">Country</span>
                            </button>
                            <button
                              type="button"
                              className="btn-ghost !px-1.5"
                              onClick={() => openEdit(profile, 'fingerprint')}
                              aria-label={`Edit fingerprint for ${profile.name}`}
                              title="Edit Fingerprint"
                            >
                              <Shield size={14} /> <span className="hidden min-[400px]:inline">Fingerprint</span>
                            </button>
                            <button
                              type="button"
                              className="btn-ghost !px-1.5"
                              onClick={() => handleClone(profile)}
                              aria-label={`Clone ${profile.name}`}
                              title="Clone"
                            >
                              <Copy size={14} /> <span className="hidden min-[400px]:inline">Clone</span>
                            </button>
                            <button
                              type="button"
                              className="btn-ghost !px-1.5 hover:!border-red-800 hover:!text-red-300"
                              onClick={() => setConfirmDeleteId(profile.id)}
                              aria-label={`Delete ${profile.name}`}
                              title="Delete"
                            >
                              <Trash2 size={14} /> <span className="hidden min-[400px]:inline">Delete</span>
                            </button>
                          </div>
                        </div>
                      )}
                    </article>
                  );
                })}
              </div>
            )}
          </section>
        )}

        {tab === 'proxies' && (
          <section className="space-y-4">
            <div className="fx-card p-4">
              <h2 className="font-bold text-[#FBFBFE]">Add proxy</h2>
              <div className="mt-3 grid grid-cols-[1fr_130px] gap-2">
                <div>
                  <label className="label" htmlFor="np-label">Label</label>
                  <input id="np-label" className="input" value={newProxy.label} onChange={(e) => setNewProxy({ ...newProxy, label: e.target.value })} placeholder="Home IP" />
                </div>
                <div>
                  <label className="label" htmlFor="np-protocol">Protocol</label>
                  <select id="np-protocol" className="input" value={newProxy.protocol} onChange={(e) => setNewProxy({ ...newProxy, protocol: e.target.value as SavedProxy['protocol'] })}>
                    <option value="http">HTTP</option>
                    <option value="https">HTTPS</option>
                    <option value="socks5">SOCKS5</option>
                    <option value="socks4">SOCKS4</option>
                  </select>
                </div>
              </div>
              <div className="mt-3 grid grid-cols-[1fr_110px] gap-2">
                <div>
                  <label className="label" htmlFor="np-host">Host</label>
                  <input id="np-host" className="input" value={newProxy.host} onChange={(e) => setNewProxy({ ...newProxy, host: e.target.value })} placeholder="proxy.example.com" autoCapitalize="off" autoCorrect="off" />
                </div>
                <div>
                  <label className="label" htmlFor="np-port">Port</label>
                  <input id="np-port" className="input" type="number" inputMode="numeric" value={newProxy.port || ''} onChange={(e) => setNewProxy({ ...newProxy, port: Number(e.target.value) })} />
                </div>
              </div>
              <div className="mt-3 grid grid-cols-2 gap-2">
                <div>
                  <label className="label" htmlFor="np-user">Username</label>
                  <input id="np-user" className="input" value={newProxy.username} onChange={(e) => setNewProxy({ ...newProxy, username: e.target.value })} autoCapitalize="off" autoCorrect="off" />
                </div>
                <div>
                  <label className="label" htmlFor="np-pass">Password</label>
                  <input id="np-pass" className="input" type="password" value={newProxy.password} onChange={(e) => setNewProxy({ ...newProxy, password: e.target.value })} autoCapitalize="off" autoCorrect="off" />
                </div>
              </div>
              {proxyError && <p className="mt-2 text-xs text-red-400" role="alert">{proxyError}</p>}
              <button type="button" className="btn-primary mt-3 w-full" onClick={handleAddProxy}>
                <Plus size={16} /> Save proxy
              </button>
            </div>

            <div className="fx-card p-4">
              <h2 className="font-bold text-[#FBFBFE]">Bulk import</h2>
              <p className="mt-1 text-[11px] text-[#8F8F9D]">One per line: <code className="text-[#80EBFF]">host:port:user:pass</code></p>
              <textarea
                className="input mt-2 min-h-24 font-mono text-xs"
                value={bulkText}
                onChange={(e) => setBulkText(e.target.value)}
                placeholder={'proxy1.example.com:8080:user:pass\nproxy2.example.com:3128::'}
                aria-label="Bulk import proxies"
              />
              <button type="button" className="btn-ghost mt-2 w-full" onClick={handleBulkImport}>
                <Upload size={15} /> Import proxies
              </button>
            </div>

            <div>
              <h2 className="mb-2 font-bold text-[#FBFBFE]">Saved proxies ({proxies.length})</h2>
              {proxies.length === 0 ? (
                <div className="rounded-3xl border border-dashed border-[#3A3944] bg-panel px-5 py-8 text-center text-sm text-[#CFCFD8]">
                  <Server size={26} className="mx-auto text-[#8F8F9D]" />
                  <p className="mt-2">No saved proxies yet. Add one above, then link it from any profile’s Proxy tab.</p>
                </div>
              ) : (
                <div className="space-y-2">
                  {proxies.map((proxy) => (
                    <div key={proxy.id} className="flex items-center gap-2 rounded-2xl border border-[#3A3944] bg-panel px-3 py-2.5">
                      <Server size={16} className="shrink-0 text-[#80EBFF]" />
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-semibold text-[#FBFBFE]">{proxy.label}</p>
                        <p className="truncate text-[11px] text-[#8F8F9D]">
                          {proxy.protocol.toUpperCase()}://{proxy.host}:{proxy.port}
                          {proxy.username ? ` · ${proxy.username}` : ''}
                        </p>
                      </div>
                      <button
                        type="button"
                        className="btn-ghost shrink-0"
                        onClick={() =>
                          openCreate({
                            name: 'New profile',
                            locationMode: 'proxy',
                            proxy: {
                              protocol: proxy.protocol,
                              host: proxy.host,
                              port: proxy.port,
                              username: proxy.username,
                              password: proxy.password,
                              savedProxyId: proxy.id,
                            },
                          })
                        }
                      >
                        Use
                      </button>
                      <button
                        type="button"
                        className="btn-danger shrink-0"
                        onClick={() => setProxies((current) => current.filter((p) => p.id !== proxy.id))}
                        aria-label={`Delete proxy ${proxy.label}`}
                      >
                        <Trash2 size={15} />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </section>
        )}

        {tab === 'sync' && (
          <section className="space-y-4">
            <div className="fx-card p-4">
              <div className="flex items-start gap-3">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-accent/15 text-[#80EBFF]">
                  <Cloud size={20} />
                </div>
                <div>
                  <h2 className="font-bold text-[#FBFBFE]">Encrypted GitHub sync</h2>
                  <p className="text-[11px] leading-relaxed text-[#CFCFD8]">
                    Profiles, countries, fingerprints, proxies and session cookies are encrypted
                    on-device with AES-256-GCM (PBKDF2) and stored as{' '}
                    <code className="text-[#80EBFF]">profiles/&#123;id&#125;.enc</code> on the{' '}
                    <code className="text-[#80EBFF]">sync-data</code> branch of your repository.
                    GitHub only ever sees ciphertext.
                  </p>
                </div>
              </div>

              <div className="mt-4 space-y-3">
                <div>
                  <label className="label" htmlFor="s-token">GitHub Personal Access Token</label>
                  <div className="relative">
                    <KeyRound size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-[#8F8F9D]" />
                    <input
                      id="s-token"
                      className="input pl-9 pr-11"
                      type={showToken ? 'text' : 'password'}
                      value={sync.token}
                      onChange={(e) => updateSync({ token: e.target.value })}
                      placeholder="ghp_…"
                      autoCapitalize="off"
                      autoCorrect="off"
                      autoComplete="off"
                    />
                    <button type="button" className="absolute right-2 top-1/2 -translate-y-1/2 text-[#8F8F9D]" onClick={() => setShowToken((v) => !v)} aria-label={showToken ? 'Hide token' : 'Show token'}>
                      {showToken ? <EyeOff size={17} /> : <Eye size={17} />}
                    </button>
                  </div>
                  <p className="mt-1 text-[10px] text-[#8F8F9D]">
                    Fine-grained tokens need Contents (read/write) and Git refs access to this repo. Stored only in this app’s local storage.
                  </p>
                </div>

                <div>
                  <label className="label" htmlFor="s-repo">Repository (owner/repo)</label>
                  <input id="s-repo" className="input" value={sync.repo} onChange={(e) => updateSync({ repo: e.target.value })} placeholder="you/multi-log-in-browser" autoCapitalize="off" autoCorrect="off" />
                </div>

                <div>
                  <label className="label" htmlFor="s-branch">Sync branch</label>
                  <div className="relative">
                    <GitBranch size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-[#8F8F9D]" />
                    <input id="s-branch" className="input pl-9" value={sync.branch} onChange={(e) => updateSync({ branch: e.target.value })} placeholder="sync-data" autoCapitalize="off" autoCorrect="off" />
                  </div>
                  <p className="mt-1 text-[10px] text-[#8F8F9D]">Created automatically from main the first time you push.</p>
                </div>

                <div>
                  <label className="label" htmlFor="s-master">Master encryption password</label>
                  <div className="relative">
                    <ShieldCheck size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-[#8F8F9D]" />
                    <input
                      id="s-master"
                      className="input pl-9 pr-11"
                      type={showMaster ? 'text' : 'password'}
                      value={sync.masterPassword}
                      onChange={(e) => updateSync({ masterPassword: e.target.value })}
                      placeholder="Required to push & pull"
                      autoCapitalize="off"
                      autoCorrect="off"
                      autoComplete="off"
                    />
                    <button type="button" className="absolute right-2 top-1/2 -translate-y-1/2 text-[#8F8F9D]" onClick={() => setShowMaster((v) => !v)} aria-label={showMaster ? 'Hide master password' : 'Show master password'}>
                      {showMaster ? <EyeOff size={17} /> : <Eye size={17} />}
                    </button>
                  </div>
                  <p className="mt-1 text-[10px] text-[#8F8F9D]">
                    Never sent anywhere. If you lose it, the encrypted bundles on GitHub cannot be recovered.
                  </p>
                </div>

                <button
                  type="button"
                  role="switch"
                  aria-checked={sync.autoSync}
                  onClick={() => updateSync({ autoSync: !sync.autoSync })}
                  className="flex w-full items-center gap-3 rounded-2xl border border-[#3A3944] bg-input px-3 py-2.5 text-left"
                >
                  <span className={`flex h-6 w-11 shrink-0 items-center rounded-full px-0.5 transition ${sync.autoSync ? 'justify-end bg-accent' : 'justify-start bg-[#4a4a52]'}`}>
                    <span className="h-5 w-5 rounded-full bg-white" />
                  </span>
                  <span className="flex-1">
                    <span className="block text-sm font-semibold text-[#FBFBFE]">Auto-sync on save</span>
                    <span className="block text-[11px] text-[#8F8F9D]">Push a profile’s encrypted bundle whenever it is created or edited.</span>
                  </span>
                  {sync.autoSync && <Check size={16} className="text-[#80EBFF]" />}
                </button>

                <p className="text-[11px] text-[#8F8F9D]">
                  Last sync: {formatTime(sync.lastSyncAt)}
                  {sync.lastSyncStatus ? ` — ${sync.lastSyncStatus}` : ''}
                </p>
              </div>

              <div className="mt-3 grid grid-cols-2 gap-2">
                <button type="button" className="btn-ghost" disabled={busySync !== null} onClick={() => void handleTestConnection()}>
                  {busySync === 'test' ? 'Testing…' : 'Test connection'}
                </button>
                <button type="button" className="btn-ghost" disabled={busySync !== null} onClick={() => void handleEnsureBranch()}>
                  <GitBranch size={14} /> Ensure {branchName} branch
                </button>
                <button type="button" className="btn-primary" disabled={busySync !== null || profiles.length === 0} onClick={() => void handlePushAll()}>
                  <Upload size={15} /> {busySync === 'push' ? 'Pushing…' : 'Push All'}
                </button>
                <button type="button" className="btn-primary" disabled={busySync !== null} onClick={() => void handlePullAll()}>
                  <Download size={15} /> {busySync === 'pull' ? 'Pulling…' : 'Pull All'}
                </button>
              </div>
            </div>

            <div className="fx-card p-4">
              <div className="flex items-center justify-between">
                <h2 className="flex items-center gap-2 font-bold text-[#FBFBFE]"><RefreshCw size={15} className="text-[#80EBFF]" /> Sync log</h2>
                <button type="button" className="btn-ghost" onClick={() => setSyncLog([])} disabled={!syncLog.length}>
                  <X size={13} /> Clear
                </button>
              </div>
              {syncLog.length === 0 ? (
                <p className="mt-2 text-xs text-[#8F8F9D]">Push/pull results and diagnostics will appear here.</p>
              ) : (
                <pre className="mt-2 max-h-72 overflow-y-auto whitespace-pre-wrap break-words rounded-2xl border border-[#3A3944] bg-black/40 p-3 font-mono text-[11px] leading-relaxed text-[#FBFBFE]">
                  {syncLog.join('\n')}
                </pre>
              )}
            </div>
          </section>
        )}
      </main>

      {/* Fenix sticky bottom bar: search pill, tabs, New Profile */}
      <nav
        className="fixed inset-x-0 bottom-0 z-40 border-t border-[#3A3944] bg-panel"
        style={{ paddingBottom: 'env(safe-area-inset-bottom)' }}
        aria-label="Browser toolbar"
      >
        <div className="mx-auto w-full max-w-xl px-3 pb-2 pt-2.5">
          <div className="flex items-center gap-2">
            <div className="address-bar flex-1">
              <Search size={16} className="shrink-0 text-[#8F8F9D]" />
              <input
                className="address-input"
                placeholder="Search containers, countries, cities…"
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  if (tab !== 'profiles') setTab('profiles');
                }}
                aria-label="Search containers"
              />
              {search && (
                <button
                  type="button"
                  className="shrink-0 text-[#8F8F9D] transition hover:text-[#FBFBFE]"
                  onClick={() => setSearch('')}
                  aria-label="Clear search"
                >
                  <X size={15} />
                </button>
              )}
            </div>
            <button
              type="button"
              className="btn-primary shrink-0 !rounded-full !px-3.5"
              onClick={() => openCreate()}
              aria-label="New Profile"
            >
              <Plus size={16} strokeWidth={2.6} /> <span className="hidden sm:inline">New Profile</span>
            </button>
          </div>
          <div className="grid grid-cols-3 px-2 pt-1.5">
            <button
              type="button"
              onClick={() => setTab('profiles')}
              aria-current={tab === 'profiles' ? 'page' : undefined}
              className={`flex flex-col items-center gap-1 rounded-lg py-1.5 text-[11px] font-semibold transition active:scale-[0.97] ${
                tab === 'profiles' ? 'text-[#80EBFF]' : 'text-[#8F8F9D] hover:text-[#FBFBFE]'
              }`}
            >
              <span className={`tab-count ${tab === 'profiles' ? '!border-[#80EBFF] !text-[#80EBFF]' : ''}`} aria-hidden="true">
                {profiles.length > 99 ? '99' : profiles.length}
              </span>
              Containers
            </button>
            <button
              type="button"
              onClick={() => setTab('proxies')}
              aria-current={tab === 'proxies' ? 'page' : undefined}
              className={`flex flex-col items-center gap-1 rounded-lg py-1.5 text-[11px] font-semibold transition active:scale-[0.97] ${
                tab === 'proxies' ? 'text-[#80EBFF]' : 'text-[#8F8F9D] hover:text-[#FBFBFE]'
              }`}
            >
              <Server size={20} />
              Proxies
            </button>
            <button
              type="button"
              onClick={() => setTab('sync')}
              aria-current={tab === 'sync' ? 'page' : undefined}
              className={`relative flex flex-col items-center gap-1 rounded-lg py-1.5 text-[11px] font-semibold transition active:scale-[0.97] ${
                tab === 'sync' ? 'text-[#80EBFF]' : 'text-[#8F8F9D] hover:text-[#FBFBFE]'
              }`}
            >
              <Cloud size={20} />
              Cloud Sync
              {syncConfigured && <span className="absolute right-[calc(50%-20px)] top-1 h-1.5 w-1.5 rounded-full bg-[#80EBFF]" />}
            </button>
          </div>
        </div>
      </nav>

      {sheet && (
        <ProfileSheet
          key={sheet.key}
          initial={sheet.profile}
          initialTab={sheet.tab}
          savedProxies={proxies}
          onSave={handleSaveProfile}
          onClose={() => setSheet(null)}
        />
      )}
    </div>
  );
}
