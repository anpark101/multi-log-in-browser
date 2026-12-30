import type { CookieRecord, Profile, SyncBundle } from '../types';
import { base64ToUtf8, decryptText, encryptText, utf8ToBase64 } from './crypto';

export interface SyncConfig {
  token: string;
  repo: string; // owner/repo
  branch: string; // defaults to sync-data
}

export interface PushPullResult {
  profileId: string;
  ok: boolean;
  error?: string;
}

interface GitHubRefResponse {
  ref: string;
  object: { sha: string; type: string };
}

interface GitHubContentResponse {
  name: string;
  path: string;
  sha: string;
  content?: string;
  encoding?: string;
}

const API_BASE = 'https://api.github.com';

export function parseRepo(repo: string): { owner: string; name: string } {
  const trimmed = repo.trim().replace(/^https?:\/\/github\.com\//, '').replace(/\.git$/, '').replace(/\/$/, '');
  const match = trimmed.match(/^([\w.-]+)\/([\w.-]+)$/);
  if (!match) {
    throw new Error('Repository must be in the form "owner/repo".');
  }
  return { owner: match[1], name: match[2] };
}

/**
 * Encrypted profile sync against the `sync-data` branch of the user's own
 * GitHub repository, using only the Contents + Git Refs REST APIs.
 *
 * Remote layout:  profiles/{profileId}.enc   (AES-GCM envelope JSON, base64
 * transported by the Contents API)
 */
export class GitHubSyncService {
  private readonly token: string;
  private readonly owner: string;
  private readonly name: string;
  readonly branch: string;

  constructor(config: SyncConfig) {
    this.token = config.token.trim();
    const { owner, name } = parseRepo(config.repo);
    this.owner = owner;
    this.name = name;
    this.branch = (config.branch.trim() || 'sync-data').replace(/^refs\/heads\//, '');
    if (!this.token) throw new Error('GitHub Personal Access Token is empty.');
  }

  private async api(path: string, init: RequestInit = {}): Promise<Response> {
    return fetch(`${API_BASE}/repos/${this.owner}/${this.name}${path}`, {
      ...init,
      headers: {
        Accept: 'application/vnd.github+json',
        Authorization: `Bearer ${this.token}`,
        'X-GitHub-Api-Version': '2022-11-28',
        ...(init.headers ?? {}),
      },
    });
  }

  private async errorMessage(res: Response): Promise<string> {
    try {
      const body = (await res.json()) as { message?: string };
      return body.message ? `${res.status} ${body.message}` : `${res.status} ${res.statusText}`;
    } catch {
      return `${res.status} ${res.statusText}`;
    }
  }

  /** Verify token + repository access. Returns the repo full name. */
  async testConnection(): Promise<string> {
    const res = await this.api('');
    if (!res.ok) throw new Error(await this.errorMessage(res));
    const body = (await res.json()) as { full_name?: string };
    return body.full_name ?? `${this.owner}/${this.name}`;
  }

  private async getRefSha(branch: string): Promise<string | null> {
    const res = await this.api(`/git/ref/heads/${encodeURIComponent(branch)}`);
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(await this.errorMessage(res));
    const body = (await res.json()) as GitHubRefResponse;
    return body.object.sha;
  }

  /**
   * Ensure the sync branch exists. When it does not, create it pointing at
   * the latest commit of `main` (falling back to `master`).
   */
  async ensureBranch(): Promise<string> {
    const existing = await this.getRefSha(this.branch);
    if (existing) return existing;

    let baseSha = await this.getRefSha('main');
    if (!baseSha) baseSha = await this.getRefSha('master');
    if (!baseSha) {
      throw new Error('Could not find a "main" (or "master") branch to create the sync branch from.');
    }

    const res = await this.api('/git/refs', {
      method: 'POST',
      body: JSON.stringify({ ref: `refs/heads/${this.branch}`, sha: baseSha }),
    });
    if (res.ok) return baseSha;
    // 422 = reference already exists (created concurrently) — re-read it.
    if (res.status === 422) {
      const raced = await this.getRefSha(this.branch);
      if (raced) return raced;
    }
    throw new Error(await this.errorMessage(res));
  }

  private profilePath(profileId: string): string {
    const safe = profileId.replace(/[^A-Za-z0-9._-]/g, '_');
    return `profiles/${safe}.enc`;
  }

  async listRemoteProfileIds(): Promise<string[]> {
    await this.ensureBranch();
    const res = await this.api(`/contents/profiles?ref=${encodeURIComponent(this.branch)}`);
    if (res.status === 404) return [];
    if (!res.ok) throw new Error(await this.errorMessage(res));
    const body = (await res.json()) as GitHubContentResponse | GitHubContentResponse[];
    if (!Array.isArray(body)) return [];
    return body
      .map((f) => f.name)
      .filter((n) => n.endsWith('.enc'))
      .map((n) => n.slice(0, -'.enc'.length));
  }

  private async getFileSha(path: string): Promise<string | undefined> {
    const res = await this.api(`/contents/${path}?ref=${encodeURIComponent(this.branch)}`);
    if (res.status === 404) return undefined;
    if (!res.ok) throw new Error(await this.errorMessage(res));
    const body = (await res.json()) as GitHubContentResponse;
    return body.sha;
  }

  private async putFile(path: string, contentText: string, message: string): Promise<void> {
    const sha = await this.getFileSha(path);
    const res = await this.api(`/contents/${path}`, {
      method: 'PUT',
      body: JSON.stringify({
        message,
        content: utf8ToBase64(contentText),
        branch: this.branch,
        ...(sha ? { sha } : {}),
      }),
    });
    if (!res.ok) throw new Error(await this.errorMessage(res));
  }

  /** Push one profile (+ its cookies) as an encrypted bundle. */
  async pushProfile(profile: Profile, cookies: CookieRecord[], masterPassword: string): Promise<void> {
    if (!masterPassword) throw new Error('Master encryption password is empty.');
    await this.ensureBranch();
    const bundle: SyncBundle = {
      version: 1,
      exportedAt: Date.now(),
      profile: { ...profile, updatedAt: profile.updatedAt },
      cookies,
    };
    const envelope = await encryptText(JSON.stringify(bundle), masterPassword);
    await this.putFile(
      this.profilePath(profile.id),
      envelope,
      `Sync profile "${profile.name}" (${profile.id}) at ${new Date(bundle.exportedAt).toISOString()}`,
    );
  }

  /** Pull + decrypt one profile bundle from the sync branch. */
  async pullProfile(profileId: string, masterPassword: string): Promise<SyncBundle> {
    if (!masterPassword) throw new Error('Master encryption password is empty.');
    await this.ensureBranch();
    const path = this.profilePath(profileId);
    const res = await this.api(`/contents/${path}?ref=${encodeURIComponent(this.branch)}`);
    if (!res.ok) throw new Error(await this.errorMessage(res));
    const body = (await res.json()) as GitHubContentResponse;
    if (!body.content) throw new Error(`Remote file ${path} has no content.`);
    const envelope = base64ToUtf8(body.content);
    const plaintext = await decryptText(envelope, masterPassword);
    const bundle = JSON.parse(plaintext) as SyncBundle;
    if (bundle.version !== 1 || !bundle.profile?.id) {
      throw new Error('Decrypted bundle has an unsupported format.');
    }
    return bundle;
  }

  async deleteRemoteProfile(profileId: string): Promise<void> {
    await this.ensureBranch();
    const path = this.profilePath(profileId);
    const sha = await this.getFileSha(path);
    if (!sha) return;
    const res = await this.api(`/contents/${path}`, {
      method: 'DELETE',
      body: JSON.stringify({
        message: `Delete synced profile ${profileId}`,
        branch: this.branch,
        sha,
      }),
    });
    if (!res.ok) throw new Error(await this.errorMessage(res));
  }

  /** Push every profile; `getCookies` supplies live session cookies. */
  async pushAll(
    profiles: Profile[],
    masterPassword: string,
    getCookies: (profileId: string) => Promise<CookieRecord[]>,
  ): Promise<PushPullResult[]> {
    const results: PushPullResult[] = [];
    for (const profile of profiles) {
      try {
        const cookies = await getCookies(profile.id).catch(() => [] as CookieRecord[]);
        await this.pushProfile(profile, cookies, masterPassword);
        results.push({ profileId: profile.id, ok: true });
      } catch (err) {
        results.push({ profileId: profile.id, ok: false, error: err instanceof Error ? err.message : String(err) });
      }
    }
    return results;
  }

  /** Pull every remote profile bundle, decrypting with the master password. */
  async pullAll(masterPassword: string): Promise<SyncBundle[]> {
    const ids = await this.listRemoteProfileIds();
    const bundles: SyncBundle[] = [];
    for (const id of ids) {
      bundles.push(await this.pullProfile(id, masterPassword));
    }
    return bundles;
  }
}
