import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Cloud,
  Copy,
  Download,
  Eye,
  EyeOff,
  Flame,
  GitBranch,
  KeyRound,
  LayoutGrid,
  Lock,
  Mic,
  Monitor,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  Search,
  Server,
  ShieldCheck,
  Smartphone,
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
import ProfileSheet from './components/ProfileSheet';

type Tab = 'profiles' | 'proxies' | 'sync';

interface SheetState {
  profile: Profile;
  key: number;
}

function formatTime(ts?: number): string {
  if (!ts) return 'never';
  return new Date(ts).toLocaleString();
}

function OsIcon({ os }: { os: Profile['os'] }) {
  return os === 'android-mobile' ? <Smartphone size={12} /> : <Monitor size={12} />;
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

  function openCreate(prefill?: Partial<Profile>) {
    const draft = createProfile({
      name: 'New profile',
      os: 'android-mobile',
      startUrl: 'https://www.google.com',
      ...prefill,
    });
    setSheet({ profile: { ...draft, id: `draft_${newId('p')}` }, key: Date.now() });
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
    // Native isolated storage first, then the local record.
    try {
      await deleteProfileData(profile.id);
    } catch (err) {
      log(`Native data deletion failed for "${profile.name}": ${err instanceof Error ? err.message : String(err)}`);
    }
    setProfiles((current) => current.filter((p) => p.id !== profile.id));
    showToast(`Profile "${profile.name}" deleted.`);
    // Best-effort: also remove the encrypted remote bundle if sync is set up.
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
        const remote = { ...bundle.profile, lastSyncedAt: Date.now() };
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
      return [p.name, p.startUrl, p.proxy.host, p.tags.join(' '), osLabel(p.os), p.fingerprint.platform]
        .join(' ')
        .toLowerCase()
        .includes(q);
    });
  }, [profiles, search, osFilter]);

  const syncConfigured = Boolean(sync.token.trim() && sync.repo.trim() && sync.masterPassword);

  return (
    <div className="mx-auto flex min-h-dvh w-full max-w-xl flex-col bg-ink">
      {/* Firefox-style toolbar */}
      <header className="sticky top-0 z-30 bg-panel shadow-tab">
        <div className="flex items-center gap-2.5 px-3 pb-2.5 pt-3">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-[#ff8a3d] via-accent to-[#e22865] text-white shadow-tab" aria-hidden="true">
            <Flame size={19} strokeWidth={2.4} />
          </div>
          <div className="min-w-0 flex-1">
            <h1 className="truncate text-[15px] font-bold leading-tight text-[#fbfbfe]">Firefox MultiProfile</h1>
            <p className="truncate text-[11px] leading-tight text-fxtextdim">
              {isNative() ? 'Android app' : 'Web preview'} · {syncConfigured ? 'Sync on' : 'Local only'}
            </p>
          </div>
          <button
            type="button"
            onClick={() => setTab('sync')}
            className="relative flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-fxtextdim transition hover:bg-panel2 hover:text-[#fbfbfe]"
            title={sync.lastSyncStatus ? `Last sync: ${sync.lastSyncStatus}` : 'Cloud sync settings'}
            aria-label="Cloud sync settings"
          >
            <Cloud size={19} />
            <span className={`absolute right-1.5 top-1.5 h-2 w-2 rounded-full ${syncConfigured ? 'bg-accent' : 'bg-[#8f8f9a]'}`} />
          </button>
          <button
            type="button"
            onClick={() => setTab('profiles')}
            className="flex h-9 items-center gap-1.5 rounded-full px-1.5 text-[#fbfbfe] transition hover:bg-panel2"
            title={`${profiles.length} open tabs (profiles)`}
            aria-label={`${profiles.length} tabs. Go to profiles`}
          >
            <span className="tab-count" aria-hidden="true">{profiles.length > 99 ? '99' : profiles.length}</span>
          </button>
        </div>
      </header>

      {toast && (
        <div className="fixed bottom-24 left-1/2 z-[60] flex w-[92%] max-w-md -translate-x-1/2 items-center gap-3 rounded-lg bg-[#32313f] px-4 py-3 text-sm text-[#fbfbfe] shadow-sheet" role="status">
          <span className="min-w-0 flex-1">{toast}</span>
          <button type="button" className="shrink-0 font-bold text-accent" onClick={() => setToast('')}>
            OK
          </button>
        </div>
      )}

      <main className="flex-1 px-4 pb-28 pt-4">
        {tab === 'profiles' && (
          <section>
            {/* Firefox address bar */}
            <div className="flex items-center gap-2">
              <div className="address-bar flex-1">
                <Search size={17} className="shrink-0 text-fxtextdim" />
                <input
                  className="address-input"
                  placeholder="Search tabs or type a profile name"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  aria-label="Search tabs (profiles)"
                />
                <button
                  type="button"
                  className="shrink-0 text-fxtextdim transition hover:text-[#fbfbfe]"
                  onClick={() => showToast('Voice search is not available for tab search.')}
                  aria-label="Voice search (not available)"
                >
                  <Mic size={16} />
                </button>
              </div>
              <button
                type="button"
                className="btn-primary shrink-0 !rounded-full !px-3.5"
                onClick={() => openCreate()}
                aria-label="New tab (profile)"
              >
                <Plus size={16} strokeWidth={2.6} /> <span className="hidden sm:inline">New tab</span>
              </button>
            </div>

            {/* Firefox "Collections" row: filter tabs by identity */}
            <div className="mt-3 flex gap-2 overflow-x-auto pb-1" role="group" aria-label="Filter tabs by operating system">
              {(
                [
                  { id: 'all' as const, label: 'All tabs' },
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
                      ? 'border-accent bg-accent text-[#1c1b22]'
                      : 'border-line bg-panel2 text-fxtextdim hover:text-[#fbfbfe]'
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>

            {/* Tabs tray header, Firefox style */}
            <div className="mb-2 mt-3 flex items-end justify-between">
              <h2 className="text-sm font-bold text-[#fbfbfe]">
                Tabs{' '}
                <span className="ml-1 rounded-md bg-panel2 px-1.5 py-0.5 text-[11px] font-bold text-fxtextdim">
                  {filteredProfiles.length}
                </span>
              </h2>
              <p className="text-[11px] text-fxtextdim">
                {profiles.length} profile{profiles.length === 1 ? '' : 's'} · isolated cookies, cache &amp; storage
              </p>
            </div>

            {filteredProfiles.length === 0 ? (
              <div className="fx-card px-5 py-10 text-center">
                <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-full bg-panel2 text-fxtextdim" aria-hidden="true">
                  <LayoutGrid size={28} />
                </div>
                <h2 className="mt-4 font-bold text-[#fbfbfe]">
                  {profiles.length === 0 ? 'No tabs open' : 'No matching tabs'}
                </h2>
                <p className="mx-auto mt-1 max-w-xs text-xs leading-relaxed text-fxtextdim">
                  {profiles.length === 0
                    ? 'Open a new tab to create a profile with its own proxy and fingerprint, fully isolated from every other tab.'
                    : 'Try a different search, or clear the collection filter above.'}
                </p>
                {profiles.length === 0 ? (
                  <button type="button" className="btn-primary mt-4" onClick={() => openCreate()}>
                    <Plus size={16} strokeWidth={2.6} /> New tab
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
                {filteredProfiles.map((profile) => {
                  const hasProxy = profile.proxy.protocol !== 'none' && Boolean(profile.proxy.host);
                  const confirming = confirmDeleteId === profile.id;
                  return (
                    <article key={profile.id} className="fx-card overflow-hidden">
                      {/* Firefox tab card: site tile, title, domain, close */}
                      <div className="flex items-start gap-3 p-3.5 pb-2.5">
                        <div
                          className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-lg font-bold text-white shadow-tab ${
                            profile.os === 'android-mobile'
                              ? 'bg-gradient-to-br from-[#ff8a3d] to-[#e22865]'
                              : profile.os === 'windows'
                                ? 'bg-gradient-to-br from-[#0060df] to-[#00a8cc]'
                                : 'bg-gradient-to-br from-[#9059ff] to-[#00a8cc]'
                          }`}
                          aria-hidden="true"
                        >
                          {(profile.name.trim().charAt(0) || '?').toUpperCase()}
                        </div>
                        <div className="min-w-0 flex-1 pt-0.5">
                          <h3 className="truncate text-[15px] font-bold leading-snug text-[#fbfbfe]">{profile.name}</h3>
                          <p className="flex items-center gap-1 truncate text-xs text-fxtextdim" title={profile.startUrl}>
                            {profile.startUrl.startsWith('https') && <Lock size={11} className="shrink-0 text-[#7ee2a8]" />}
                            <span className="truncate">{profile.startUrl.replace(/^https?:\/\//, '')}</span>
                          </p>
                        </div>
                        {!confirming && (
                          <button
                            type="button"
                            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-fxtextdim transition hover:bg-panel2 hover:text-[#fbfbfe]"
                            onClick={() => setConfirmDeleteId(profile.id)}
                            aria-label={`Close tab ${profile.name} (delete profile)`}
                          >
                            <X size={16} />
                          </button>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5 px-3.5">
                        <span className="chip" title="Operating system identity">
                          <OsIcon os={profile.os} /> {osLabel(profile.os)}
                        </span>
                        <span
                          className="chip"
                          title={hasProxy ? `Routes via ${profile.proxy.protocol.toUpperCase()} ${profile.proxy.host}:${profile.proxy.port}` : 'Direct connection, no proxy'}
                        >
                          <span className={`h-1.5 w-1.5 rounded-full ${hasProxy ? 'bg-[#7ee2a8]' : 'bg-[#8f8f9a]'}`} />
                          {hasProxy
                            ? `${profile.proxy.protocol.toUpperCase()} · ${profile.proxy.host}:${profile.proxy.port}`
                            : 'Direct'}
                        </span>
                        <span className="chip" title="Fingerprint platform / screen">
                          {profile.fingerprint.platform} · {profile.fingerprint.screenWidth}×
                          {profile.fingerprint.screenHeight}
                        </span>
                        {profile.tags.map((t) => (
                          <span key={t} className="chip !bg-[#3a2b1f] text-[#ffb37a]">
                            #{t}
                          </span>
                        ))}
                      </div>

                      <p className="px-3.5 pt-2 text-[10px] text-[#8f8f9a]">
                        Updated {formatTime(profile.updatedAt)}
                        {profile.lastLaunchedAt ? ` · Last launched ${formatTime(profile.lastLaunchedAt)}` : ''}
                        {profile.lastSyncedAt ? ` · Synced ${formatTime(profile.lastSyncedAt)}` : ''}
                      </p>

                      {confirming ? (
                        <div className="m-3.5 mt-3 flex items-center gap-2 rounded-lg border border-[#5a2b2b] bg-[#3a2222] p-2.5">
                          <p className="flex-1 text-xs text-[#ffb4b4]">
                            Close this tab and delete “{profile.name}” + its isolated data?
                          </p>
                          <button type="button" className="btn-ghost" onClick={() => setConfirmDeleteId(null)}>
                            Cancel
                          </button>
                          <button type="button" className="btn-danger" onClick={() => void handleDelete(profile)}>
                            <Trash2 size={14} /> Delete
                          </button>
                        </div>
                      ) : (
                        <div className="m-3.5 mt-3 flex gap-2">
                          <button
                            type="button"
                            className="btn-primary flex-1"
                            disabled={launchingId === profile.id}
                            onClick={() => void handleLaunch(profile)}
                          >
                            <Play size={16} /> {launchingId === profile.id ? 'Opening…' : 'Open tab'}
                          </button>
                          <button
                            type="button"
                            className="btn-ghost !px-2.5"
                            onClick={() => setSheet({ profile, key: Date.now() })}
                            aria-label={`Edit tab ${profile.name}`}
                            title="Edit profile"
                          >
                            <Pencil size={15} />
                          </button>
                          <button
                            type="button"
                            className="btn-ghost !px-2.5"
                            onClick={() => handleClone(profile)}
                            aria-label={`Duplicate tab ${profile.name}`}
                            title="Duplicate tab"
                          >
                            <Copy size={15} />
                          </button>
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
              <h2 className="font-bold">Add proxy</h2>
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
              <h2 className="font-bold">Bulk import</h2>
              <p className="mt-1 text-[11px] text-fxtextdim">One per line: <code className="text-orange-300">host:port:user:pass</code></p>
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
              <h2 className="mb-2 font-bold">Saved proxies ({proxies.length})</h2>
              {proxies.length === 0 ? (
                <div className="rounded-3xl border border-dashed border-line bg-panel px-5 py-8 text-center text-sm text-fxtextdim">
                  <Server size={26} className="mx-auto text-[#8f8f9a]" />
                  <p className="mt-2">No saved proxies yet. Add one above, then link it from any profile’s Proxy tab.</p>
                </div>
              ) : (
                <div className="space-y-2">
                  {proxies.map((proxy) => (
                    <div key={proxy.id} className="flex items-center gap-2 rounded-2xl border border-line bg-panel px-3 py-2.5">
                      <Server size={16} className="shrink-0 text-orange-400" />
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-semibold">{proxy.label}</p>
                        <p className="truncate text-[11px] text-fxtextdim">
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
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-orange-500/15 text-orange-400">
                  <Cloud size={20} />
                </div>
                <div>
                  <h2 className="font-bold">Encrypted GitHub sync</h2>
                  <p className="text-[11px] leading-relaxed text-fxtextdim">
                    Profiles, fingerprints, proxies and session cookies are encrypted on-device with
                    AES-256-GCM (PBKDF2) and stored as <code className="text-orange-300">profiles/&#123;id&#125;.enc</code> on
                    the <code className="text-orange-300">sync-data</code> branch of your repository. GitHub only ever sees ciphertext.
                  </p>
                </div>
              </div>

              <div className="mt-4 space-y-3">
                <div>
                  <label className="label" htmlFor="s-token">GitHub Personal Access Token</label>
                  <div className="relative">
                    <KeyRound size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-[#8f8f9a]" />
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
                    <button type="button" className="absolute right-2 top-1/2 -translate-y-1/2 text-fxtextdim" onClick={() => setShowToken((v) => !v)} aria-label={showToken ? 'Hide token' : 'Show token'}>
                      {showToken ? <EyeOff size={17} /> : <Eye size={17} />}
                    </button>
                  </div>
                  <p className="mt-1 text-[10px] text-[#8f8f9a]">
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
                    <GitBranch size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-[#8f8f9a]" />
                    <input id="s-branch" className="input pl-9" value={sync.branch} onChange={(e) => updateSync({ branch: e.target.value })} placeholder="sync-data" autoCapitalize="off" autoCorrect="off" />
                  </div>
                  <p className="mt-1 text-[10px] text-[#8f8f9a]">Created automatically from main the first time you push.</p>
                </div>

                <div>
                  <label className="label" htmlFor="s-master">Master encryption password</label>
                  <div className="relative">
                    <ShieldCheck size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-[#8f8f9a]" />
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
                    <button type="button" className="absolute right-2 top-1/2 -translate-y-1/2 text-fxtextdim" onClick={() => setShowMaster((v) => !v)} aria-label={showMaster ? 'Hide master password' : 'Show master password'}>
                      {showMaster ? <EyeOff size={17} /> : <Eye size={17} />}
                    </button>
                  </div>
                  <p className="mt-1 text-[10px] text-[#8f8f9a]">
                    Never sent anywhere. If you lose it, the encrypted bundles on GitHub cannot be recovered.
                  </p>
                </div>

                <button
                  type="button"
                  role="switch"
                  aria-checked={sync.autoSync}
                  onClick={() => updateSync({ autoSync: !sync.autoSync })}
                  className="flex w-full items-center gap-3 rounded-2xl border border-line bg-panel2 px-3 py-2.5 text-left"
                >
                  <span className={`flex h-6 w-11 shrink-0 items-center rounded-full px-0.5 transition ${sync.autoSync ? 'justify-end bg-orange-500' : 'justify-start bg-[#4a4a52]'}`}>
                    <span className="h-5 w-5 rounded-full bg-white" />
                  </span>
                  <span className="flex-1">
                    <span className="block text-sm font-semibold">Auto-sync on save</span>
                    <span className="block text-[11px] text-fxtextdim">Push a profile’s encrypted bundle whenever it is created or edited.</span>
                  </span>
                  {sync.autoSync && <Check size={16} className="text-orange-400" />}
                </button>

                <p className="text-[11px] text-[#8f8f9a]">
                  Last sync: {formatTime(sync.lastSyncAt)}
                  {sync.lastSyncStatus ? ` — ${sync.lastSyncStatus}` : ''}
                </p>
              </div>

              <div className="mt-3 grid grid-cols-2 gap-2">
                <button type="button" className="btn-ghost" disabled={busySync !== null} onClick={() => void handleTestConnection()}>
                  {busySync === 'test' ? 'Testing…' : 'Test connection'}
                </button>
                <button type="button" className="btn-ghost" disabled={busySync !== null} onClick={() => void handleEnsureBranch()}>
                  <GitBranch size={14} /> Ensure {sync.branch || 'sync-data'} branch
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
                <h2 className="flex items-center gap-2 font-bold"><RefreshCw size={15} className="text-orange-400" /> Sync log</h2>
                <button type="button" className="btn-ghost" onClick={() => setSyncLog([])} disabled={!syncLog.length}>
                  <X size={13} /> Clear
                </button>
              </div>
              {syncLog.length === 0 ? (
                <p className="mt-2 text-xs text-[#8f8f9a]">Push/pull results and diagnostics will appear here.</p>
              ) : (
                <pre className="mt-2 max-h-72 overflow-y-auto whitespace-pre-wrap break-words rounded-2xl border border-line bg-black/40 p-3 font-mono text-[11px] leading-relaxed text-[#fbfbfe]">
                  {syncLog.join('\n')}
                </pre>
              )}
            </div>
          </section>
        )}
      </main>

      {/* Firefox-style bottom toolbar */}
      <nav
        className="fixed inset-x-0 bottom-0 z-40 bg-panel shadow-[0_-1px_0_rgba(251,251,254,0.08)]"
        style={{ paddingBottom: 'env(safe-area-inset-bottom)' }}
        aria-label="Browser toolbar"
      >
        <div className="mx-auto grid w-full max-w-xl grid-cols-3 px-2 py-1.5">
          <button
            type="button"
            onClick={() => setTab('profiles')}
            aria-current={tab === 'profiles' ? 'page' : undefined}
            className={`flex flex-col items-center gap-1 rounded-lg py-1.5 text-[11px] font-semibold transition ${
              tab === 'profiles' ? 'text-accent' : 'text-fxtextdim hover:text-[#fbfbfe]'
            }`}
          >
            <span className={`tab-count ${tab === 'profiles' ? '!border-accent text-accent' : ''}`} aria-hidden="true">
              {profiles.length > 99 ? '99' : profiles.length}
            </span>
            Tabs
          </button>
          <button
            type="button"
            onClick={() => setTab('proxies')}
            aria-current={tab === 'proxies' ? 'page' : undefined}
            className={`flex flex-col items-center gap-1 rounded-lg py-1.5 text-[11px] font-semibold transition ${
              tab === 'proxies' ? 'text-accent' : 'text-fxtextdim hover:text-[#fbfbfe]'
            }`}
          >
            <Server size={20} />
            Proxies
          </button>
          <button
            type="button"
            onClick={() => setTab('sync')}
            aria-current={tab === 'sync' ? 'page' : undefined}
            className={`relative flex flex-col items-center gap-1 rounded-lg py-1.5 text-[11px] font-semibold transition ${
              tab === 'sync' ? 'text-accent' : 'text-fxtextdim hover:text-[#fbfbfe]'
            }`}
          >
            <Cloud size={20} />
            Sync
            {syncConfigured && <span className="absolute right-[calc(50%-18px)] top-1 h-1.5 w-1.5 rounded-full bg-accent" />}
          </button>
        </div>
      </nav>

      {sheet && (
        <ProfileSheet
          key={sheet.key}
          initial={sheet.profile}
          savedProxies={proxies}
          onSave={handleSaveProfile}
          onClose={() => setSheet(null)}
        />
      )}
    </div>
  );
}
