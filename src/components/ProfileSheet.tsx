import { useMemo, useState } from 'react';
import {
  ChevronDown,
  Dices,
  Eye,
  EyeOff,
  Globe,
  Monitor,
  Smartphone,
  FlaskConical,
  X,
} from 'lucide-react';
import type { OsType, Profile, ProxyProtocol, ProxyTestResult, SavedProxy } from '../types';
import { osLabel } from '../types';
import { generateFingerprint, randomizeFingerprint } from '../services/fingerprintGenerator';
import { normalizeUrl } from '../services/store';
import { testProxy } from '../native/AntiDetectBrowser';

type SheetTab = 'general' | 'proxy' | 'fingerprint';

interface Props {
  initial: Profile;
  savedProxies: SavedProxy[];
  onSave: (profile: Profile) => void;
  onClose: () => void;
}

export default function ProfileSheet({ initial, savedProxies, onSave, onClose }: Props) {
  const [draft, setDraft] = useState<Profile>(initial);
  const [tagsText, setTagsText] = useState(initial.tags.join(', '));
  const [tab, setTab] = useState<SheetTab>('general');
  const [showProxyPass, setShowProxyPass] = useState(false);
  const [showFpDetails, setShowFpDetails] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<ProxyTestResult | null>(null);
  const [error, setError] = useState<string>('');

  const isNew = useMemo(() => draft.id.startsWith('draft_'), [draft.id]);

  function update(patch: Partial<Profile>) {
    setDraft((d) => ({ ...d, ...patch, updatedAt: Date.now() }));
  }

  function changeOs(os: OsType) {
    if (os === draft.os) return;
    update({ os, fingerprint: generateFingerprint(os) });
  }

  function handleSave() {
    if (!draft.name.trim()) {
      setError('Profile name is required.');
      setTab('general');
      return;
    }
    if (draft.proxy.protocol !== 'none') {
      if (!draft.proxy.host.trim()) {
        setError('Proxy host is required when a proxy protocol is selected.');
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
    onSave({
      ...draft,
      name: draft.name.trim(),
      startUrl: normalizeUrl(draft.startUrl),
      tags,
      proxy:
        draft.proxy.protocol === 'none'
          ? { protocol: 'none', host: '', port: 0, username: '', password: '' }
          : { ...draft.proxy, host: draft.proxy.host.trim() },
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

  function applySavedProxy(id: string) {
    if (!id) {
      update({ proxy: { protocol: 'none', host: '', port: 0, username: '', password: '' } });
      return;
    }
    if (id === 'custom') {
      update({ proxy: { ...draft.proxy, savedProxyId: undefined } });
      return;
    }
    const saved = savedProxies.find((p) => p.id === id);
    if (!saved) return;
    update({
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

  const fp = draft.fingerprint;
  const tabs: Array<{ id: SheetTab; label: string }> = [
    { id: 'general', label: 'General' },
    { id: 'proxy', label: 'Proxy' },
    { id: 'fingerprint', label: 'Fingerprint' },
  ];

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/70 sm:items-center" role="dialog" aria-modal="true">
      <button type="button" aria-label="Close" className="absolute inset-0 cursor-default" onClick={onClose} />
      <div className="relative flex max-h-[92dvh] w-full max-w-lg flex-col overflow-hidden rounded-t-3xl border border-line bg-panel shadow-sheet sm:rounded-3xl">
        {/* Firefox bottom-sheet grab handle */}
        <div className="flex justify-center pt-2" aria-hidden="true">
          <span className="h-1 w-10 rounded-full bg-[#4a4a52]" />
        </div>
        <div className="flex items-center justify-between border-b border-line px-4 py-3">
          <div>
            <h2 className="text-base font-bold">{isNew ? 'New profile' : 'Edit profile'}</h2>
            <p className="text-xs text-fxtextdim">{osLabel(draft.os)} · isolated storage + fingerprint</p>
          </div>
          <button type="button" onClick={onClose} className="rounded-full border border-line bg-panel2 p-2 text-[#fbfbfe]" aria-label="Close sheet">
            <X size={16} />
          </button>
        </div>

        <div className="flex gap-1 border-b border-line px-3 pt-2" role="tablist">
          {tabs.map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={tab === t.id}
              onClick={() => setTab(t.id)}
              className={`rounded-t-xl px-3 py-2 text-sm font-semibold ${tab === t.id ? 'bg-panel2 text-orange-400' : 'text-fxtextdim'}`}
            >
              {t.label}
            </button>
          ))}
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4">
          {error && (
            <div className="mb-3 rounded-xl border border-red-800 bg-red-950/60 px-3 py-2 text-xs text-red-300" role="alert">
              {error}
            </div>
          )}

          {tab === 'general' && (
            <div className="space-y-4">
              <div>
                <label className="label" htmlFor="p-name">Profile name</label>
                <input
                  id="p-name"
                  className="input"
                  value={draft.name}
                  onChange={(e) => update({ name: e.target.value })}
                  placeholder="e.g. Main account"
                  autoFocus={!isNew || true}
                />
              </div>

              <div>
                <span className="label">Operating system identity</span>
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
                      className={`flex flex-col items-center gap-1 rounded-xl border px-2 py-3 text-xs font-semibold ${
                        draft.os === id ? 'border-orange-500 bg-orange-500/10 text-orange-300' : 'border-line bg-panel2 text-[#fbfbfe]'
                      }`}
                    >
                      <Icon size={18} />
                      {label}
                    </button>
                  ))}
                </div>
                <p className="mt-1 text-[11px] text-[#8f8f9a]">
                  Switching OS generates a matching fingerprint (UA, platform, WebGL, screen).
                </p>
              </div>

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

              <div className="rounded-xl border border-line bg-panel2 px-3 py-2 text-[11px] leading-relaxed text-fxtextdim">
                <span className="font-semibold text-[#fbfbfe]">Platform:</span> {fp.platform} ·{' '}
                {fp.screenWidth}×{fp.screenHeight} · DPR {fp.devicePixelRatio} · TZ {fp.timezone}
              </div>
            </div>
          )}

          {tab === 'proxy' && (
            <div className="space-y-4">
              <div>
                <label className="label" htmlFor="p-saved-proxy">Saved proxy</label>
                <select
                  id="p-saved-proxy"
                  className="input"
                  value={draft.proxy.savedProxyId ?? (draft.proxy.protocol === 'none' ? '' : 'custom')}
                  onChange={(e) => applySavedProxy(e.target.value)}
                >
                  <option value="">No proxy (direct connection)</option>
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
                  onChange={(e) =>
                    update({
                      proxy: { ...draft.proxy, protocol: e.target.value as ProxyProtocol, savedProxyId: undefined },
                    })
                  }
                >
                  <option value="none">None (direct)</option>
                  <option value="http">HTTP</option>
                  <option value="https">HTTPS</option>
                  <option value="socks5">SOCKS5</option>
                  <option value="socks4">SOCKS4</option>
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
                        placeholder="8080"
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
                        className="absolute right-2 top-1/2 -translate-y-1/2 text-fxtextdim"
                        onClick={() => setShowProxyPass((v) => !v)}
                        aria-label={showProxyPass ? 'Hide proxy password' : 'Show proxy password'}
                      >
                        {showProxyPass ? <EyeOff size={17} /> : <Eye size={17} />}
                      </button>
                    </div>
                  </div>
                  <p className="text-[11px] leading-relaxed text-[#8f8f9a]">
                    Credentials are passed to the native browser for HTTP-auth challenges and SOCKS
                    handshakes. They are stored only on this device (and inside the encrypted sync bundle).
                  </p>
                </>
              )}

              <button type="button" className="btn-ghost w-full" onClick={handleTestProxy} disabled={testing || draft.proxy.protocol === 'none'}>
                <FlaskConical size={15} /> {testing ? 'Testing proxy…' : 'Test Proxy'}
              </button>
              {testResult && (
                <div
                  className={`rounded-xl border px-3 py-2 text-xs ${
                    testResult.reachable ? 'border-orange-800 bg-orange-950/50 text-orange-300' : 'border-red-800 bg-red-950/60 text-red-300'
                  }`}
                  role="status"
                >
                  {testResult.message}
                  {testResult.latencyMs > 0 && <span className="text-fxtextdim"> · {testResult.latencyMs} ms</span>}
                </div>
              )}
            </div>
          )}

          {tab === 'fingerprint' && (
            <div className="space-y-4">
              <div className="flex items-center gap-2 rounded-xl border border-line bg-panel2 px-3 py-2">
                <Globe size={16} className="shrink-0 text-orange-400" />
                <div className="min-w-0">
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-fxtextdim">User-Agent</p>
                  <p className="truncate text-xs text-[#fbfbfe]" title={fp.userAgent}>{fp.userAgent}</p>
                </div>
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
                  ['Seed', String(fp.seed)],
                ].map(([k, v]) => (
                  <div key={k} className="rounded-xl border border-line bg-panel2 px-3 py-2">
                    <p className="text-[10px] font-semibold uppercase tracking-wider text-[#8f8f9a]">{k}</p>
                    <p className="mt-0.5 truncate font-medium text-[#fbfbfe]" title={v}>{v}</p>
                  </div>
                ))}
              </div>

              <div className="rounded-xl border border-line bg-panel2 px-3 py-2 text-xs">
                <p className="text-[10px] font-semibold uppercase tracking-wider text-[#8f8f9a]">WebGL</p>
                <p className="mt-0.5 text-[#fbfbfe]">{fp.webglVendor}</p>
                <p className="mt-0.5 break-words text-fxtextdim">{fp.webglRenderer}</p>
              </div>

              <button
                type="button"
                className="btn-ghost w-full"
                onClick={() => update({ fingerprint: randomizeFingerprint(draft.os) })}
              >
                <Dices size={15} /> Randomize Fingerprint
              </button>
              <p className="text-[11px] leading-relaxed text-[#8f8f9a]">
                Canvas, audio and WebGL noise are derived deterministically from the seed above, so
                this identity stays stable for the life of the profile.
              </p>

              <button
                type="button"
                className="flex w-full items-center justify-between rounded-xl border border-line bg-panel2 px-3 py-2.5 text-sm font-semibold text-[#fbfbfe]"
                onClick={() => setShowFpDetails((v) => !v)}
                aria-expanded={showFpDetails}
              >
                Inspect spoof script
                <ChevronDown size={16} className={`transition-transform ${showFpDetails ? 'rotate-180' : ''}`} />
              </button>
              {showFpDetails && (
                <pre className="max-h-64 overflow-auto whitespace-pre-wrap break-all rounded-xl border border-line bg-black/50 p-3 text-[10px] leading-relaxed text-orange-200/90">
                  {`navigator.userAgent = "${fp.userAgent}"
navigator.platform = "${fp.platform}"
navigator.hardwareConcurrency = ${fp.hardwareConcurrency}
navigator.deviceMemory = ${fp.deviceMemory}
navigator.languages = ${JSON.stringify(fp.languages)}
navigator.webdriver = false
screen = ${fp.screenWidth}x${fp.screenHeight} @${fp.devicePixelRatio}x, ${fp.colorDepth}-bit
WebGL vendor = "${fp.webglVendor}"
WebGL renderer = "${fp.webglRenderer}"
timezone = "${fp.timezone}" (Intl + getTimezoneOffset)
canvas/audio noise seed = ${fp.seed}
WebRTC: host/mDNS candidates filtered, iceTransportPolicy=relay`}
                </pre>
              )}
            </div>
          )}
        </div>

        <div className="flex gap-2 border-t border-line px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
          <button type="button" className="btn-ghost flex-1" onClick={onClose}>Cancel</button>
          <button type="button" className="btn-primary flex-[2]" onClick={handleSave}>
            {isNew ? 'Create profile' : 'Save profile'}
          </button>
        </div>
      </div>
    </div>
  );
}
