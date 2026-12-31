import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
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
  MoreVertical,
  Play,
  Plus,
  RefreshCw,
  Search,
  Server,
  Shield,
  ShieldCheck,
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

/** Flat Firefox-style emblem: shield outline with a flame core (logo colors only). */
function FirefoxEmblem() {
  return (
    <svg width="28" height="28" viewBox="0 0 48 48" role="img" aria-label="Firefox" className="ml-1 shrink-0">
      <path
        d="M24 3 L41 10 V24 C41 35 34 42 24 45 C14 42 7 35 7 24 V10 Z"
        fill="none"
        stroke="#9059FF"
        strokeWidth="3"
        strokeLinejoin="round"
      />
      <path
        d="M24 12 C27 17 31 20 31 26 C31 31 28 34 24 34 C20 34 17 31 17 26 C17 23 18.5 21 20 19 C20.3 21 21.5 22 23 22.6 C22 18.5 22.6 14.5 24 12 Z"
        fill="#FF9400"
      />
    </svg>
  );
}

/** Flat Fenix bottom sheet shell with drag handle and scrim. */
function SheetShell({ onClose, children }: { onClose: () => void; children: ReactNode }) {
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/60" role="dialog" aria-modal="true">
      <button type="button" aria-label="Close" className="absolute inset-0 cursor-default" onClick={onClose} />
      <div className="animate-sheet relative w-full max-w-lg rounded-t-2xl bg-panel pb-[max(0.75rem,env(safe-area-inset-bottom))]">
        <div className="flex justify-center pt-2" aria-hidden="true">
          <span className="h-[4px] w-9 rounded-full bg-[#5B5B66]" />
        </div>
        {children}
      </div>
    </div>
  );
}

export default function App() {
  const [profiles, setProfiles] = useState<Profile[]>(() => loadProfiles());
  const [proxies, setProxies] = useState<SavedProxy[]>(() => loadProxies());
  const [sync, setSync] = useState<SyncSettings>(() => loadSyncSettings());
  const [tab, setTab] = useState<Tab>('profiles');
  const [search, setSearch] = useState('');
  const [sheet, setSheet] = useState<SheetState | null>(null);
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
  const [actionProfile, setActionProfile] = useState<Profile | null>(null);
  const [actionDeleteConfirm, setActionDeleteConfirm] = useState(false);
  const [barMenuOpen, setBarMenuOpen] = useState(false);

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
      const index = profiles.findIndex((p) => p.id === profile.id);
      await launchProfile(profile, { index, count: profiles.length });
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
  }, [profiles, search]);


  const syncConfigured = Boolean(sync.token.trim() && sync.repo.trim() && sync.masterPassword);
  const branchName = sync.branch || 'sync-data';

  function handleSearchSubmit() {
    const q = search.trim();
    if (!q) return;
    const looksUrl = /^https?:\/\//i.test(q) || /^[^\s]+\.[^\s]{2,}$/.test(q);
    const exact = filteredProfiles.find((p) => p.name.toLowerCase() === q.toLowerCase());
    const single = filteredProfiles.length === 1 ? filteredProfiles[0] : undefined;
    if (!looksUrl && (exact ?? single)) {
      void handleLaunch((exact ?? single)!);
      return;
    }
    if (looksUrl) {
      const host = q.replace(/^https?:\/\//i, '').split('/')[0];
      const created = createProfile({
        name: host || 'Quick profile',
        os: 'android-mobile',
        startUrl: q,
      });
      setProfiles((current) => [created, ...current]);
      setSearch('');
      void handleLaunch(created);
    }
  }

  function proxyStatusOf(profile: Profile): string {
    if (profile.locationMode === 'spoof-only') return 'Spoof-Only';
    if (profile.proxy.protocol !== 'none' && profile.proxy.host) {
      return `${profile.proxy.protocol.toUpperCase()} ${profile.proxy.host}:${profile.proxy.port}`;
    }
    return 'Proxy not set';
  }

  return (
    <div className="mx-auto flex min-h-dvh w-full max-w-xl flex-col bg-ink">
      {/* Fenix top bar: emblem + wordmark, Proxies and Cloud Sync icons */}
      <header className="sticky top-0 z-30 bg-panel">
        <div className="flex items-center gap-1 px-2 py-2">
          <FirefoxEmblem />
          <h1 className="min-w-0 flex-1 truncate px-1 text-[20px] font-bold leading-none text-[#FBFBFE]">
            Firefox
          </h1>
          <button
            type="button"
            onClick={() => setTab('proxies')}
            className={`rounded-full p-2 transition active:bg-input ${tab === 'proxies' ? 'text-[#80EBFF]' : 'text-[#CFCFD8]'}`}
            title="Proxies"
            aria-label="Proxies"
          >
            <Globe size={20} strokeWidth={1.75} />
          </button>
          <button
            type="button"
            onClick={() => setTab('sync')}
            className={`relative rounded-full p-2 transition active:bg-input ${tab === 'sync' ? 'text-[#80EBFF]' : 'text-[#CFCFD8]'}`}
            title={sync.lastSyncStatus ? `sync-data: ${sync.lastSyncStatus}` : 'Cloud Sync'}
            aria-label="Cloud Sync"
          >
            <Cloud size={20} strokeWidth={1.75} />
            {syncConfigured && (
              <span className="absolute right-1.5 top-1.5 h-2 w-2 rounded-full bg-[#3FE1B0]" aria-hidden="true" />
            )}
          </button>
        </div>
      </header>

      {toast && (
        <div className="fixed bottom-24 left-1/2 z-[60] flex w-[92%] max-w-md -translate-x-1/2 items-center gap-3 rounded-lg bg-panel px-4 py-3 text-sm text-[#FBFBFE]" role="status">
          <span className="min-w-0 flex-1">{toast}</span>
          <button type="button" className="shrink-0 font-semibold text-[#80EBFF]" onClick={() => setToast('')}>
            OK
          </button>
        </div>
      )}

      <main className="flex-1 px-3 pb-24 pt-3">
        {tab === 'profiles' && (
          <section>
            <h2 className="px-1 pb-2 text-[15px] font-semibold text-[#FBFBFE]">Containers</h2>

            <div className="divide-y divide-[#38383D] overflow-hidden rounded-xl bg-panel">
              {filteredProfiles.length === 0 ? (
                <div className="px-4 py-10 text-center">
                  <p className="text-[15px] font-medium text-[#FBFBFE]">
                    {profiles.length === 0 ? 'No containers yet' : 'No matching containers'}
                  </p>
                  <p className="mx-auto mt-1 max-w-xs text-[12px] leading-relaxed text-[#8F8F9D]">
                    {profiles.length === 0
                      ? 'Add a container with its own country, proxy and fingerprint — fully isolated from the others.'
                      : 'Try a different search.'}
                  </p>
                  {profiles.length !== 0 && (
                    <button type="button" className="mt-3 text-[14px] font-medium text-[#80EBFF]" onClick={() => setSearch('')}>
                      Clear search
                    </button>
                  )}
                </div>
              ) : (
                filteredProfiles.map((rawProfile) => {
                  const profile = migrateProfile(rawProfile).profile;
                  const country = profile.country;
                  const launching = launchingId === profile.id;
                  return (
                    <div
                      key={profile.id}
                      role="button"
                      tabIndex={0}
                      className="flex cursor-pointer items-center gap-3 px-3 py-3 outline-none transition active:bg-[#363540]"
                      onClick={() => void handleLaunch(profile)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          void handleLaunch(profile);
                        }
                      }}
                      aria-label={`Open profile ${profile.name}`}
                    >
                      <span
                        className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-[18px] leading-none"
                        style={{ backgroundColor: `${profile.containerColor}26` }}
                        aria-hidden="true"
                      >
                        <span aria-hidden="true">{country.flag}</span>
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-[15px] font-medium leading-snug text-[#FBFBFE]">
                          {profile.name}
                          {launching ? <span className="text-[#8F8F9D]"> · Opening…</span> : null}
                        </p>
                        <p className="truncate text-[12px] leading-snug text-[#8F8F9D]">
                          {country.city}, {country.countryName} • {osLabel(profile.os)} • {proxyStatusOf(profile)}
                        </p>
                      </div>
                      <button
                        type="button"
                        className="shrink-0 rounded-full p-2 text-[#CFCFD8] transition active:bg-input"
                        onClick={(e) => {
                          e.stopPropagation();
                          setActionDeleteConfirm(false);
                          setActionProfile(profile);
                        }}
                        aria-label={`More actions for ${profile.name}`}
                      >
                        <MoreVertical size={18} strokeWidth={1.75} />
                      </button>
                    </div>
                  );
                })
              )}
            </div>

            <button
              type="button"
              className="mt-3 inline-flex items-center gap-1 px-1 text-[14px] font-medium text-[#80EBFF] transition active:opacity-70"
              onClick={() => openCreate()}
            >
              <Plus size={16} strokeWidth={1.75} /> Add container
            </button>
          </section>
        )}

        {tab === 'proxies' && (
          <section className="space-y-4">
            <div className="fx-card p-4">
              <h2 className="text-[15px] font-semibold text-[#FBFBFE]">Add proxy</h2>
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
                <Plus size={16} strokeWidth={1.75} /> Save proxy
              </button>
            </div>

            <div className="fx-card p-4">
              <h2 className="text-[15px] font-semibold text-[#FBFBFE]">Bulk import</h2>
              <p className="mt-1 text-[12px] text-[#8F8F9D]">One per line: <code className="text-[#80EBFF]">host:port:user:pass</code></p>
              <textarea
                className="input mt-2 min-h-24 font-mono text-xs"
                value={bulkText}
                onChange={(e) => setBulkText(e.target.value)}
                placeholder={'proxy1.example.com:8080:user:pass\nproxy2.example.com:3128::'}
                aria-label="Bulk import proxies"
              />
              <button type="button" className="btn-ghost mt-2 w-full" onClick={handleBulkImport}>
                <Upload size={15} strokeWidth={1.75} /> Import proxies
              </button>
            </div>

            <div>
              <h2 className="mb-2 px-1 text-[15px] font-semibold text-[#FBFBFE]">Saved proxies ({proxies.length})</h2>
              {proxies.length === 0 ? (
                <div className="fx-card px-5 py-8 text-center text-sm text-[#8F8F9D]">
                  <Server size={24} strokeWidth={1.75} className="mx-auto text-[#8F8F9D]" />
                  <p className="mt-2">No saved proxies yet. Add one above, then link it from any profile’s Proxy tab.</p>
                </div>
              ) : (
                <div className="space-y-2">
                  {proxies.map((proxy) => (
                    <div key={proxy.id} className="flex items-center gap-2 rounded-xl bg-panel px-3 py-2.5">
                      <Server size={16} strokeWidth={1.75} className="shrink-0 text-[#CFCFD8]" />
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-medium text-[#FBFBFE]">{proxy.label}</p>
                        <p className="truncate text-[12px] text-[#8F8F9D]">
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
                        <Trash2 size={15} strokeWidth={1.75} />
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
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-input text-[#CFCFD8]">
                  <Cloud size={20} strokeWidth={1.75} />
                </div>
                <div>
                  <h2 className="text-[15px] font-semibold text-[#FBFBFE]">Encrypted GitHub sync</h2>
                  <p className="text-[12px] leading-relaxed text-[#8F8F9D]">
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
                    <KeyRound size={15} strokeWidth={1.75} className="absolute left-3 top-1/2 -translate-y-1/2 text-[#8F8F9D]" />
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
                      {showToken ? <EyeOff size={17} strokeWidth={1.75} /> : <Eye size={17} strokeWidth={1.75} />}
                    </button>
                  </div>
                  <p className="mt-1 text-[12px] text-[#8F8F9D]">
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
                    <GitBranch size={15} strokeWidth={1.75} className="absolute left-3 top-1/2 -translate-y-1/2 text-[#8F8F9D]" />
                    <input id="s-branch" className="input pl-9" value={sync.branch} onChange={(e) => updateSync({ branch: e.target.value })} placeholder="sync-data" autoCapitalize="off" autoCorrect="off" />
                  </div>
                  <p className="mt-1 text-[12px] text-[#8F8F9D]">Created automatically from main the first time you push.</p>
                </div>

                <div>
                  <label className="label" htmlFor="s-master">Master encryption password</label>
                  <div className="relative">
                    <ShieldCheck size={15} strokeWidth={1.75} className="absolute left-3 top-1/2 -translate-y-1/2 text-[#8F8F9D]" />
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
                      {showMaster ? <EyeOff size={17} strokeWidth={1.75} /> : <Eye size={17} strokeWidth={1.75} />}
                    </button>
                  </div>
                  <p className="mt-1 text-[12px] text-[#8F8F9D]">
                    Never sent anywhere. If you lose it, the encrypted bundles on GitHub cannot be recovered.
                  </p>
                </div>

                <button
                  type="button"
                  role="switch"
                  aria-checked={sync.autoSync}
                  onClick={() => updateSync({ autoSync: !sync.autoSync })}
                  className="flex w-full items-center gap-3 rounded-lg bg-input px-3 py-2.5 text-left"
                >
                  <span className={`flex h-6 w-11 shrink-0 items-center rounded-full px-0.5 transition ${sync.autoSync ? 'justify-end bg-accent' : 'justify-start bg-[#4a4a52]'}`}>
                    <span className="h-5 w-5 rounded-full bg-white" />
                  </span>
                  <span className="flex-1">
                    <span className="block text-sm font-medium text-[#FBFBFE]">Auto-sync on save</span>
                    <span className="block text-[12px] text-[#8F8F9D]">Push a profile’s encrypted bundle whenever it is created or edited.</span>
                  </span>
                  {sync.autoSync && <Check size={16} strokeWidth={1.75} className="text-[#80EBFF]" />}
                </button>

                <p className="text-[12px] text-[#8F8F9D]">
                  Last sync: {formatTime(sync.lastSyncAt)}
                  {sync.lastSyncStatus ? ` — ${sync.lastSyncStatus}` : ''}
                </p>
              </div>

              <div className="mt-3 grid grid-cols-2 gap-2">
                <button type="button" className="btn-ghost" disabled={busySync !== null} onClick={() => void handleTestConnection()}>
                  {busySync === 'test' ? 'Testing…' : 'Test connection'}
                </button>
                <button type="button" className="btn-ghost" disabled={busySync !== null} onClick={() => void handleEnsureBranch()}>
                  <GitBranch size={14} strokeWidth={1.75} /> Ensure {branchName} branch
                </button>
                <button type="button" className="btn-primary" disabled={busySync !== null || profiles.length === 0} onClick={() => void handlePushAll()}>
                  <Upload size={15} strokeWidth={1.75} /> {busySync === 'push' ? 'Pushing…' : 'Push All'}
                </button>
                <button type="button" className="btn-primary" disabled={busySync !== null} onClick={() => void handlePullAll()}>
                  <Download size={15} strokeWidth={1.75} /> {busySync === 'pull' ? 'Pulling…' : 'Pull All'}
                </button>
              </div>
            </div>

            <div className="fx-card p-4">
              <div className="flex items-center justify-between">
                <h2 className="flex items-center gap-2 text-[15px] font-semibold text-[#FBFBFE]"><RefreshCw size={15} strokeWidth={1.75} className="text-[#CFCFD8]" /> Sync log</h2>
                <button type="button" className="btn-ghost" onClick={() => setSyncLog([])} disabled={!syncLog.length}>
                  <X size={13} strokeWidth={1.75} /> Clear
                </button>
              </div>
              {syncLog.length === 0 ? (
                <p className="mt-2 text-xs text-[#8F8F9D]">Push/pull results and diagnostics will appear here.</p>
              ) : (
                <pre className="mt-2 max-h-72 overflow-y-auto whitespace-pre-wrap break-words rounded-lg bg-ink p-3 font-mono text-[11px] leading-relaxed text-[#FBFBFE]">
                  {syncLog.join('\n')}
                </pre>
              )}
            </div>
          </section>
        )}
      </main>

      {/* Fenix docked bottom bar: search pill, container counter, menu */}
      <nav
        className="fixed inset-x-0 bottom-0 z-40 border-t border-[#38383D] bg-panel"
        style={{ paddingBottom: 'env(safe-area-inset-bottom)' }}
        aria-label="Address and navigation bar"
      >
        <div className="mx-auto flex w-full max-w-xl items-center gap-2 px-3 py-2">
          <div className="address-bar flex-1">
            <Search size={18} strokeWidth={1.75} className="shrink-0 text-[#8F8F9D]" />
            <input
              className="address-input"
              placeholder="Search containers or enter URL"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                if (tab !== 'profiles') setTab('profiles');
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') handleSearchSubmit();
              }}
              aria-label="Search containers or enter URL"
              autoCapitalize="off"
              autoCorrect="off"
            />
            {search && (
              <button
                type="button"
                className="shrink-0 text-[#8F8F9D] transition hover:text-[#FBFBFE]"
                onClick={() => setSearch('')}
                aria-label="Clear search"
              >
                <X size={15} strokeWidth={1.75} />
              </button>
            )}
          </div>
          <button
            type="button"
            onClick={() => setTab('profiles')}
            aria-label={`${profiles.length} containers`}
            title="Containers"
            className="p-1 transition active:opacity-70"
          >
            <span className="tab-count" aria-hidden="true">
              {profiles.length > 99 ? '99' : profiles.length}
            </span>
          </button>
          <button
            type="button"
            onClick={() => setBarMenuOpen(true)}
            className="p-1.5 text-[#CFCFD8] transition active:opacity-70"
            aria-label="Menu"
          >
            <MoreVertical size={20} strokeWidth={1.75} />
          </button>
        </div>
      </nav>

      {/* Container actions sheet */}
      {actionProfile && (
        <SheetShell onClose={() => setActionProfile(null)}>
          <div className="px-4 pb-1 pt-2">
            <p className="truncate text-[16px] font-semibold text-[#FBFBFE]">{actionProfile.name}</p>
            <p className="truncate text-[12px] text-[#8F8F9D]">
              {actionProfile.country.flag} {actionProfile.country.city}, {actionProfile.country.countryName} •{' '}
              {osLabel(actionProfile.os)} • {proxyStatusOf(actionProfile)}
            </p>
          </div>
          {actionDeleteConfirm ? (
            <div className="px-4 py-3">
              <p className="text-sm text-[#FBFBFE]">
                Delete “{actionProfile.name}” and its isolated browser data?
              </p>
              <div className="mt-3 flex gap-2">
                <button type="button" className="btn-ghost flex-1" onClick={() => setActionDeleteConfirm(false)}>
                  Cancel
                </button>
                <button
                  type="button"
                  className="btn-danger flex-1"
                  onClick={() => {
                    const target = actionProfile;
                    setActionProfile(null);
                    setActionDeleteConfirm(false);
                    void handleDelete(target);
                  }}
                >
                  <Trash2 size={15} strokeWidth={1.75} /> Delete
                </button>
              </div>
            </div>
          ) : (
            <div className="py-1">
              {(
                [
                  {
                    label: 'Open Profile',
                    icon: <Play size={18} strokeWidth={1.75} className="text-[#CFCFD8]" />,
                    action: () => {
                      const target = actionProfile;
                      setActionProfile(null);
                      void handleLaunch(target);
                    },
                  },
                  {
                    label: 'Change Country',
                    icon: <Globe size={18} strokeWidth={1.75} className="text-[#CFCFD8]" />,
                    action: () => openEdit(actionProfile, 'container'),
                  },
                  {
                    label: 'Edit Fingerprint',
                    icon: <Shield size={18} strokeWidth={1.75} className="text-[#A470FF]" />,
                    action: () => openEdit(actionProfile, 'fingerprint'),
                  },
                  {
                    label: 'Edit Proxy',
                    icon: <Server size={18} strokeWidth={1.75} className="text-[#CFCFD8]" />,
                    action: () => openEdit(actionProfile, 'proxy'),
                  },
                  {
                    label: 'Clone',
                    icon: <Copy size={18} strokeWidth={1.75} className="text-[#CFCFD8]" />,
                    action: () => {
                      handleClone(actionProfile);
                      setActionProfile(null);
                    },
                  },
                  {
                    label: 'Delete',
                    icon: <Trash2 size={18} strokeWidth={1.75} className="text-[#CFCFD8]" />,
                    action: () => setActionDeleteConfirm(true),
                  },
                ]
              ).map((item) => (
                <button
                  key={item.label}
                  type="button"
                  onClick={() => {
                    if (item.label !== 'Open Profile' && item.label !== 'Clone' && item.label !== 'Delete') {
                      setActionProfile(null);
                    }
                    item.action();
                  }}
                  className="flex w-full items-center gap-3 px-4 py-3 text-left text-[14px] text-[#FBFBFE] transition active:bg-[#363540]"
                >
                  <span className="shrink-0">{item.icon}</span>
                  {item.label}
                </button>
              ))}
            </div>
          )}
        </SheetShell>
      )}

      {/* Bottom-bar menu sheet */}
      {barMenuOpen && (
        <SheetShell onClose={() => setBarMenuOpen(false)}>
          <div className="py-1">
            <button
              type="button"
              onClick={() => {
                setBarMenuOpen(false);
                openCreate();
              }}
              className="flex w-full items-center gap-3 px-4 py-3 text-left text-[14px] text-[#FBFBFE] transition active:bg-[#363540]"
            >
              <Plus size={18} strokeWidth={1.75} className="text-[#CFCFD8]" /> New Profile
            </button>
            <button
              type="button"
              onClick={() => {
                setBarMenuOpen(false);
                setTab('proxies');
              }}
              className="flex w-full items-center gap-3 px-4 py-3 text-left text-[14px] text-[#FBFBFE] transition active:bg-[#363540]"
            >
              <Globe size={18} strokeWidth={1.75} className="text-[#CFCFD8]" /> Proxies
            </button>
            <button
              type="button"
              onClick={() => {
                setBarMenuOpen(false);
                setTab('sync');
              }}
              className="flex w-full items-center gap-3 px-4 py-3 text-left text-[14px] text-[#FBFBFE] transition active:bg-[#363540]"
            >
              <Cloud size={18} strokeWidth={1.75} className="text-[#CFCFD8]" /> Cloud Sync
            </button>
          </div>
        </SheetShell>
      )}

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
