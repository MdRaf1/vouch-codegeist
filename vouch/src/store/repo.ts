import { kvs } from '@forge/kvs';
import {
  buildRequestSummary,
  extractFailedCodesFromRun,
  projectFromIssueKey,
  type RequestSummary,
} from '../domain/engagement';
import type { Proposal } from '../domain/proposals';
import type { CheckRun, FileRecord, RequestMeta, Settings } from '../domain/types';
import {
  REQUESTS_INDEX_KEY,
  SETTINGS_KEY,
  fileKey,
  filesIndexKey,
  hashPageKey,
  hashPagesCountKey,
  latestRunKey,
  pageKey,
  proposalsKey,
  requestKey,
  runKey,
  runsIndexKey,
  summaryKey,
} from './keys';

export const MAX_PAGE_BYTES = 200 * 1024;
export const MAX_RUNS_HISTORY = 10;
export const MAX_PROPOSALS_PER_REQUEST = 20;

export interface KvsLike {
  get<T>(key: string): Promise<T | undefined>;
  set(key: string, value: unknown): Promise<void>;
}

function capPageText(text: string): string {
  if (Buffer.byteLength(text, 'utf8') <= MAX_PAGE_BYTES) {
    return text;
  }
  return Buffer.from(text, 'utf8').subarray(0, MAX_PAGE_BYTES).toString('utf8');
}

export interface VouchRepo {
  getSettings(): Promise<Settings | null>;
  saveSettings(settings: Settings): Promise<void>;
  getRequest(issueKey: string): Promise<RequestMeta | null>;
  saveRequest(meta: RequestMeta): Promise<void>;
  listRequests(): Promise<RequestMeta[]>;
  listRequestSummaries(project: string): Promise<RequestSummary[]>;
  listProjects(): Promise<string[]>;
  listFiles(issueKey: string): Promise<FileRecord[]>;
  saveFile(file: FileRecord): Promise<void>;
  savePages(attachmentId: string, pages: string[]): Promise<void>;
  loadPages(attachmentId: string, pageCount: number): Promise<string[] | null>;
  savePagesByHash(sha256: string, pages: string[]): Promise<void>;
  loadPagesByHash(sha256: string): Promise<string[] | null>;
  getLatestRun(issueKey: string): Promise<CheckRun | null>;
  listRuns(issueKey: string, limit?: number): Promise<CheckRun[]>;
  saveRun(run: CheckRun): Promise<'saved' | 'stale'>;
  listProposals(issueKey: string): Promise<Proposal[]>;
  saveProposal(proposal: Proposal): Promise<void>;
}

export interface RepoOptions {
  now?: () => string;
}

export function createRepo(client: KvsLike, opts?: RepoOptions): VouchRepo {
  const nowIso = opts?.now ?? (() => new Date().toISOString());
  async function listRunsInternal(issueKey: string, limit = MAX_RUNS_HISTORY): Promise<CheckRun[]> {
    if (limit <= 0) return [];
    const seqs = await client.get<number[]>(runsIndexKey(issueKey));
    if (Array.isArray(seqs) && seqs.length > 0) {
      const uniqueSorted = Array.from(
        new Set(seqs.filter((s): s is number => typeof s === 'number' && Number.isFinite(s)))
      )
        .sort((a, b) => b - a)
        .slice(0, limit);
      const runs: CheckRun[] = [];
      for (const seq of uniqueSorted) {
        const run = await client.get<CheckRun>(runKey(issueKey, seq));
        if (run) {
          runs.push(run);
        }
      }
      return runs;
    }
    const latest = await client.get<CheckRun>(latestRunKey(issueKey));
    return latest ? [latest] : [];
  }

  return {
    async getSettings(): Promise<Settings | null> {
      const value = await client.get<Settings>(SETTINGS_KEY);
      return value ?? null;
    },

    async saveSettings(settings: Settings): Promise<void> {
      await client.set(SETTINGS_KEY, settings);
    },

    async getRequest(issueKey: string): Promise<RequestMeta | null> {
      const value = await client.get<RequestMeta>(requestKey(issueKey));
      return value ?? null;
    },

    async saveRequest(meta: RequestMeta): Promise<void> {
      await client.set(requestKey(meta.issueKey), meta);
      const index = (await client.get<string[]>(REQUESTS_INDEX_KEY)) ?? [];
      if (!index.includes(meta.issueKey)) {
        await client.set(REQUESTS_INDEX_KEY, [...index, meta.issueKey]);
      }

      const existing = await client.get<RequestSummary>(summaryKey(meta.issueKey));
      if (existing) {
        const acceptedAt = meta.snapshot?.acceptedAt ?? null;
        const updated: RequestSummary = {
          ...existing,
          project: projectFromIssueKey(meta.issueKey),
          ref: meta.ref,
          area: meta.area,
          kind: meta.kind,
          title: meta.title,
          owner: meta.owner?.trim() ? meta.owner.trim() : null,
          dueDate: meta.dueDate?.trim() ? meta.dueDate.trim() : null,
          status: meta.status,
          createdAt: meta.createdAt?.trim() || existing.createdAt || acceptedAt || '',
          acceptedAt,
        };
        await client.set(summaryKey(meta.issueKey), updated);
      } else {
        const runs = await listRunsInternal(meta.issueKey);
        const built = buildRequestSummary(meta, runs);
        const summary: RequestSummary = built.createdAt ? built : { ...built, createdAt: nowIso() };
        await client.set(summaryKey(meta.issueKey), summary);
      }
    },

    async listRequests(): Promise<RequestMeta[]> {
      const keys = (await client.get<string[]>(REQUESTS_INDEX_KEY)) ?? [];
      const results: RequestMeta[] = [];
      for (const issueKey of keys) {
        const meta = await client.get<RequestMeta>(requestKey(issueKey));
        if (meta) {
          results.push(meta);
        }
      }
      return results;
    },

    async listRequestSummaries(project: string): Promise<RequestSummary[]> {
      const targetProject = project.trim().toUpperCase();
      if (!targetProject) return [];
      const keys = (await client.get<string[]>(REQUESTS_INDEX_KEY)) ?? [];
      const summaries: RequestSummary[] = [];
      for (const issueKey of keys) {
        if (projectFromIssueKey(issueKey) !== targetProject) {
          continue;
        }
        const stored = await client.get<RequestSummary>(summaryKey(issueKey));
        if (stored) {
          summaries.push(stored);
          continue;
        }
        const meta = await client.get<RequestMeta>(requestKey(issueKey));
        if (meta) {
          const runs = await listRunsInternal(issueKey);
          summaries.push(buildRequestSummary(meta, runs));
        }
      }
      return summaries;
    },

    async listProjects(): Promise<string[]> {
      const projects = new Set<string>();
      const keys = (await client.get<string[]>(REQUESTS_INDEX_KEY)) ?? [];
      for (const issueKey of keys) {
        const proj = projectFromIssueKey(issueKey);
        if (proj) projects.add(proj);
      }
      const settings = await client.get<Settings>(SETTINGS_KEY);
      const settingsProj = settings?.projectKey?.trim().toUpperCase();
      if (settingsProj) {
        projects.add(settingsProj);
      }
      return Array.from(projects).sort((a, b) => a.localeCompare(b));
    },

    async listFiles(issueKey: string): Promise<FileRecord[]> {
      const ids = (await client.get<string[]>(filesIndexKey(issueKey))) ?? [];
      const files: FileRecord[] = [];
      for (const attachmentId of ids) {
        const record = await client.get<FileRecord>(fileKey(attachmentId));
        if (record) {
          files.push(record);
        }
      }
      return files;
    },

    async saveFile(file: FileRecord): Promise<void> {
      await client.set(fileKey(file.attachmentId), file);
      const idxKey = filesIndexKey(file.issueKey);
      const ids = (await client.get<string[]>(idxKey)) ?? [];
      if (!ids.includes(file.attachmentId)) {
        await client.set(idxKey, [...ids, file.attachmentId]);
      }
    },

    async savePages(attachmentId: string, pages: string[]): Promise<void> {
      for (let i = 0; i < pages.length; i += 1) {
        await client.set(pageKey(attachmentId, i + 1), capPageText(pages[i]));
      }
    },

    async loadPages(attachmentId: string, pageCount: number): Promise<string[] | null> {
      if (pageCount <= 0) return [];
      const pages: string[] = [];
      for (let i = 1; i <= pageCount; i += 1) {
        const text = await client.get<string>(pageKey(attachmentId, i));
        if (text === undefined) return null;
        pages.push(text);
      }
      return pages;
    },

    async savePagesByHash(sha256: string, pages: string[]): Promise<void> {
      for (let i = 0; i < pages.length; i += 1) {
        await client.set(hashPageKey(sha256, i + 1), capPageText(pages[i]));
      }
      await client.set(hashPagesCountKey(sha256), pages.length);
    },

    async loadPagesByHash(sha256: string): Promise<string[] | null> {
      const count = await client.get<number>(hashPagesCountKey(sha256));
      if (typeof count !== 'number') return null;
      if (count <= 0) return [];
      const pages: string[] = [];
      for (let i = 1; i <= count; i += 1) {
        const text = await client.get<string>(hashPageKey(sha256, i));
        if (text === undefined) return null;
        pages.push(text);
      }
      return pages;
    },

    async getLatestRun(issueKey: string): Promise<CheckRun | null> {
      const value = await client.get<CheckRun>(latestRunKey(issueKey));
      return value ?? null;
    },

    listRuns: listRunsInternal,

    async saveRun(run: CheckRun): Promise<'saved' | 'stale'> {
      const latest = await client.get<CheckRun>(latestRunKey(run.issueKey));
      if (latest && run.seq < latest.seq) {
        return 'stale';
      }
      await client.set(runKey(run.issueKey, run.seq), run);
      await client.set(latestRunKey(run.issueKey), run);
      const existingSeqs = (await client.get<number[]>(runsIndexKey(run.issueKey))) ?? [];
      const nextSeqs = Array.from(
        new Set([
          ...existingSeqs.filter((s): s is number => typeof s === 'number' && Number.isFinite(s)),
          run.seq,
        ])
      )
        .sort((a, b) => b - a)
        .slice(0, MAX_RUNS_HISTORY);
      await client.set(runsIndexKey(run.issueKey), nextSeqs);

      const meta = await client.get<RequestMeta>(requestKey(run.issueKey));
      if (meta) {
        const existingSummary = await client.get<RequestSummary>(summaryKey(run.issueKey));
        if (!existingSummary || (latest && run.seq === latest.seq)) {
          const runs = await listRunsInternal(run.issueKey);
          await client.set(summaryKey(run.issueKey), buildRequestSummary(meta, runs));
        } else {
          const isSubmit = run.trigger === 'submit';
          const isFailedSubmit = isSubmit && run.overall === 'fail';
          const everFailedCodes = isFailedSubmit
            ? Array.from(new Set([...existingSummary.everFailedCodes, ...extractFailedCodesFromRun(run)]))
            : existingSummary.everFailedCodes;
          const updated: RequestSummary = {
            ...existingSummary,
            createdAt: existingSummary.createdAt || run.at,
            submitRuns: existingSummary.submitRuns + (isSubmit ? 1 : 0),
            failedSubmitRuns: existingSummary.failedSubmitRuns + (isFailedSubmit ? 1 : 0),
            firstSubmitOverall:
              existingSummary.firstSubmitOverall ?? (isSubmit ? run.overall : null),
            everFailedCodes,
            lastCheckedAt: run.at,
          };
          await client.set(summaryKey(run.issueKey), updated);
        }
      }

      return 'saved';
    },
    async listProposals(issueKey: string): Promise<Proposal[]> {
      return (await client.get<Proposal[]>(proposalsKey(issueKey))) ?? [];
    },

    async saveProposal(proposal: Proposal): Promise<void> {
      const key = proposalsKey(proposal.issueKey);
      const existing = (await client.get<Proposal[]>(key)) ?? [];
      const idx = existing.findIndex((p) => p.id === proposal.id);
      const next = idx >= 0
        ? existing.map((p, i) => (i === idx ? proposal : p))
        : [...existing, proposal];

      if (next.length > MAX_PROPOSALS_PER_REQUEST) {
        const dropCount = next.length - MAX_PROPOSALS_PER_REQUEST;
        const indexed = next.map((p, i) => ({ p, i }));
        indexed.sort((a, b) => {
          const aRej = a.p.state === 'rejected' ? 0 : 1;
          const bRej = b.p.state === 'rejected' ? 0 : 1;
          if (aRej !== bRej) return aRej - bRej;
          const aTime = a.p.state === 'rejected' ? (a.p.decidedAt ?? a.p.at) : a.p.at;
          const bTime = b.p.state === 'rejected' ? (b.p.decidedAt ?? b.p.at) : b.p.at;
          const cmp = aTime.localeCompare(bTime);
          return cmp !== 0 ? cmp : a.i - b.i;
        });
        const toDrop = new Set(indexed.slice(0, dropCount).map((entry) => entry.i));
        await client.set(key, next.filter((_, i) => !toDrop.has(i)));
        return;
      }

      await client.set(key, next);
    },
  };
}

const defaultRepo = createRepo(kvs);

export const getSettings = defaultRepo.getSettings;
export const saveSettings = defaultRepo.saveSettings;
export const getRequest = defaultRepo.getRequest;
export const saveRequest = defaultRepo.saveRequest;
export const listRequests = defaultRepo.listRequests;
export const listRequestSummaries = defaultRepo.listRequestSummaries;
export const listProjects = defaultRepo.listProjects;
export const listFiles = defaultRepo.listFiles;
export const saveFile = defaultRepo.saveFile;
export const savePages = defaultRepo.savePages;
export const loadPages = defaultRepo.loadPages;
export const savePagesByHash = defaultRepo.savePagesByHash;
export const loadPagesByHash = defaultRepo.loadPagesByHash;
export const getLatestRun = defaultRepo.getLatestRun;
export const listRuns = defaultRepo.listRuns;
export const saveRun = defaultRepo.saveRun;
export const listProposals = defaultRepo.listProposals;
export const saveProposal = defaultRepo.saveProposal;
