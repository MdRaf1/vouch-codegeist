import api, { route } from '@forge/api';
import { extractDocumentEvidence } from '../domain/documentChecks';
import { extractScheduleEvidence } from '../domain/scheduleChecks';
import type {
  CheckRun,
  FileRecord,
  Override,
  RequestMeta,
  Settings,
  Snapshot,
  Trigger,
} from '../domain/types';
import {
  toAuditorView,
  type AuditorView,
  type DocumentEvidence,
  type ScheduleEvidence,
} from '../frontend/auditorViewModel';
import {
  postCustomerComment,
  setStatus,
  type PostCommentOptions,
  type RouteRequester,
} from '../lib/jsm';
import {
  getLatestRun,
  getRequest,
  getSettings,
  listFiles,
  listRuns,
  loadPages,
  loadPagesByHash,
  saveRequest,
} from '../store/repo';
import { enqueue } from '../worker/onEvent';

const MIN_OVERRIDE_REASON_LENGTH = 10;

export interface AuditorRequest {
  context?: {
    accountId?: unknown;
    extension?: {
      issue?: {
        key?: unknown;
      };
    };
  };
  payload?: unknown;
}

export interface AuditorErrorResult {
  error: string;
}

export interface AuditorDeps {
  canAudit: (issueKey: string) => Promise<boolean>;
  getRequest: (issueKey: string) => Promise<RequestMeta | null>;
  saveRequest: (meta: RequestMeta) => Promise<void>;
  listFiles: (issueKey: string) => Promise<FileRecord[]>;
  getLatestRun: (issueKey: string) => Promise<CheckRun | null>;
  listRuns?: (issueKey: string, limit?: number) => Promise<CheckRun[]>;
  loadPages?: (attachmentId: string, pageCount: number) => Promise<string[] | null>;
  loadPagesByHash?: (sha256: string) => Promise<string[] | null>;
  getSettings: () => Promise<Settings | null>;
  enqueue: (issueKey: string, trigger: Trigger) => Promise<unknown>;
  setStatus: (issueKey: string, targetStatusName: string) => Promise<'done' | 'no-match'>;
  postCustomerComment: (
    issueKey: string,
    text: string,
    opts?: PostCommentOptions
  ) => Promise<{ ok: boolean; status: number }>;
  nowIso?: () => string;
}

export async function canAudit(
  issueKey: string,
  requestJiraAsUser: RouteRequester = (target, init) => api.asUser().requestJira(target, init)
): Promise<boolean> {
  const key = issueKey.trim();
  if (!key) {
    return false;
  }
  try {
    const res = await requestJiraAsUser(
      route`/rest/api/3/mypermissions?issueKey=${key}&permissions=TRANSITION_ISSUES`
    );
    if (!res.ok) {
      return false;
    }
    const data = (await res.json()) as {
      permissions?: {
        TRANSITION_ISSUES?: {
          havePermission?: unknown;
        };
      };
    };
    return Boolean(data?.permissions?.TRANSITION_ISSUES?.havePermission);
  } catch {
    return false;
  }
}

function readIssueKey(req: AuditorRequest): string | null {
  const key = req.context?.extension?.issue?.key;
  return typeof key === 'string' && key.trim() ? key.trim() : null;
}

function readAccountId(req: AuditorRequest): string {
  const accountId = req.context?.accountId;
  return typeof accountId === 'string' && accountId.trim() ? accountId.trim() : 'unknown';
}

function readPayloadString(payload: unknown, key: string): string {
  if (!payload || typeof payload !== 'object') {
    return '';
  }
  const value = (payload as Record<string, unknown>)[key];
  return typeof value === 'string' ? value.trim() : '';
}

async function trySetStatus(
  deps: Pick<AuditorDeps, 'setStatus'>,
  issueKey: string,
  targetStatus: string | undefined
): Promise<void> {
  if (!targetStatus || !targetStatus.trim()) {
    return;
  }
  try {
    await deps.setStatus(issueKey, targetStatus.trim());
  } catch (err: unknown) {
    console.warn(`[auditor] best-effort setStatus(${issueKey}, "${targetStatus}") failed:`, err);
  }
}

function buildActiveFileHashes(files: FileRecord[]): Record<string, string> {
  const fileHashes: Record<string, string> = {};
  for (const file of files) {
    if (file.state === 'active') {
      fileHashes[file.attachmentId] = file.sha256;
    }
  }
  return fileHashes;
}

async function loadPagesForActiveFiles(
  deps: Pick<AuditorDeps, 'loadPages' | 'loadPagesByHash'>,
  files: FileRecord[]
): Promise<Record<string, string[]>> {
  const pagesByFile: Record<string, string[]> = {};
  if (!deps.loadPages && !deps.loadPagesByHash) {
    return pagesByFile;
  }
  for (const file of files) {
    if (file.state !== 'active') continue;
    let pages: string[] | null = null;
    const pageCount = file.parse?.pageCount ?? 0;
    if (deps.loadPages && pageCount > 0) {
      pages = await deps.loadPages(file.attachmentId, pageCount);
    }
    if (!pages && deps.loadPagesByHash && file.sha256) {
      pages = await deps.loadPagesByHash(file.sha256);
    }
    if (pages) {
      pagesByFile[file.attachmentId] = pages;
    }
  }
  return pagesByFile;
}

async function buildAuditorView(
  deps: Pick<AuditorDeps, 'loadPages' | 'loadPagesByHash'>,
  meta: RequestMeta,
  files: FileRecord[],
  run: CheckRun | null,
  runs: CheckRun[],
  settings: Settings | null
): Promise<AuditorView> {
  let scheduleEvidence: ScheduleEvidence | null = null;
  let documentEvidence: DocumentEvidence | null = null;

  if (meta.kind === 'schedule' || meta.kind === 'document') {
    const pagesByFile = await loadPagesForActiveFiles(deps, files);
    if (meta.kind === 'schedule') {
      scheduleEvidence = extractScheduleEvidence(meta, files, pagesByFile, settings);
    } else {
      documentEvidence = extractDocumentEvidence(meta, files, pagesByFile, settings);
    }
  }

  return toAuditorView(meta, files, run, {
    runs,
    scheduleEvidence,
    documentEvidence,
  });
}

export function createAuditorHandlers(deps: AuditorDeps) {
  const nowIso = deps.nowIso ?? (() => new Date().toISOString());

  async function loadRuns(issueKey: string, latestRun: CheckRun | null): Promise<CheckRun[]> {
    if (deps.listRuns) {
      return deps.listRuns(issueKey, 10);
    }
    return latestRun ? [latestRun] : [];
  }

  async function authorize(req: AuditorRequest): Promise<string | null> {
    const issueKey = readIssueKey(req);
    if (!issueKey) {
      return null;
    }
    const allowed = await deps.canAudit(issueKey);
    return allowed ? issueKey : null;
  }

  return {
    async getAuditorView(req: AuditorRequest): Promise<AuditorView | AuditorErrorResult> {
      const issueKey = await authorize(req);
      if (!issueKey) {
        return { error: 'not allowed' };
      }
      const meta = await deps.getRequest(issueKey);
      if (!meta) {
        return toAuditorView(null, [], null);
      }
      const [files, run, settings] = await Promise.all([
        deps.listFiles(issueKey),
        deps.getLatestRun(issueKey),
        meta.kind === 'schedule' || meta.kind === 'document'
          ? deps.getSettings()
          : Promise.resolve(null),
      ]);
      const runs = await loadRuns(issueKey, run);
      return buildAuditorView(deps, meta, files, run, runs, settings);
    },

    async acceptEvidence(req: AuditorRequest): Promise<AuditorView | AuditorErrorResult> {
      const issueKey = await authorize(req);
      if (!issueKey) {
        return { error: 'not allowed' };
      }
      const [meta, files, run, settings] = await Promise.all([
        deps.getRequest(issueKey),
        deps.listFiles(issueKey),
        deps.getLatestRun(issueKey),
        deps.getSettings(),
      ]);
      if (!meta) {
        return { error: 'Not a Vouch request' };
      }
      if (!run || run.overall === 'fail') {
        return { error: 'Resolve failed checks first (override comes later)' };
      }

      const snapshot: Snapshot = {
        runId: run.id,
        seq: run.seq,
        acceptedBy: readAccountId(req),
        acceptedAt: nowIso(),
        fileHashes: buildActiveFileHashes(files),
      };

      const { reopened: _prevReopened, ...rest } = meta;
      const updated: RequestMeta = {
        ...rest,
        status: 'accepted',
        snapshot,
        changedAfterSubmit: false,
      };
      await deps.saveRequest(updated);
      await trySetStatus(deps, issueKey, settings?.statusMap?.accepted);
      const runs = await loadRuns(issueKey, run);
      return buildAuditorView(deps, updated, files, run, runs, settings);
    },

    async overrideAndAccept(req: AuditorRequest): Promise<AuditorView | AuditorErrorResult> {
      const issueKey = await authorize(req);
      if (!issueKey) {
        return { error: 'not allowed' };
      }
      const trimmedReason = readPayloadString(req.payload, 'reason');
      if (trimmedReason.length < MIN_OVERRIDE_REASON_LENGTH) {
        return { error: 'Write a reason of at least 10 characters' };
      }
      const [meta, files, run, settings] = await Promise.all([
        deps.getRequest(issueKey),
        deps.listFiles(issueKey),
        deps.getLatestRun(issueKey),
        deps.getSettings(),
      ]);
      if (!meta) {
        return { error: 'Not a Vouch request' };
      }
      if (!run) {
        return { error: 'No check run yet.' };
      }
      if (run.overall !== 'fail') {
        return { error: 'Nothing to override. Use Accept' };
      }

      const acceptedBy = readAccountId(req);
      const acceptedAt = nowIso();
      const snapshot: Snapshot = {
        runId: run.id,
        seq: run.seq,
        acceptedBy,
        acceptedAt,
        fileHashes: buildActiveFileHashes(files),
      };
      const failedChecks = run.results
        .filter((r) => r.verdict === 'fail')
        .map((r) => r.check);
      const override: Override = {
        runId: run.id,
        by: acceptedBy,
        at: acceptedAt,
        reason: trimmedReason,
        checks: failedChecks,
      };

      const { reopened: _prevReopened, ...rest } = meta;
      const updated: RequestMeta = {
        ...rest,
        status: 'accepted',
        snapshot,
        overrides: [...(meta.overrides ?? []), override],
        changedAfterSubmit: false,
      };
      await deps.saveRequest(updated);
      await trySetStatus(deps, issueKey, settings?.statusMap?.accepted);
      const runs = await loadRuns(issueKey, run);
      return buildAuditorView(deps, updated, files, run, runs, settings);
    },

    async sendBack(req: AuditorRequest): Promise<AuditorView | AuditorErrorResult> {
      const issueKey = await authorize(req);
      if (!issueKey) {
        return { error: 'not allowed' };
      }
      const trimmedNote = readPayloadString(req.payload, 'note');
      if (!trimmedNote) {
        return { error: 'Add a note for the client' };
      }
      const [meta, files, run, settings] = await Promise.all([
        deps.getRequest(issueKey),
        deps.listFiles(issueKey),
        deps.getLatestRun(issueKey),
        deps.getSettings(),
      ]);
      if (!meta) {
        return { error: 'Not a Vouch request' };
      }

      const commentRes = await deps.postCustomerComment(issueKey, trimmedNote, { asUser: true });
      if (!commentRes.ok) {
        return { error: `Failed to post comment (${commentRes.status})` };
      }

      const { snapshot: _prevSnapshot, reopened: _prevReopened, ...rest } = meta;
      const updated: RequestMeta = {
        ...rest,
        status: 'needs_changes',
        changedAfterSubmit: false,
      };
      await deps.saveRequest(updated);
      await trySetStatus(deps, issueKey, settings?.statusMap?.needs_changes);
      const runs = await loadRuns(issueKey, run);
      return buildAuditorView(deps, updated, files, run, runs, settings);
    },

    async recheck(req: AuditorRequest): Promise<{ ok: true } | AuditorErrorResult> {
      const issueKey = await authorize(req);
      if (!issueKey) {
        return { error: 'not allowed' };
      }
      await deps.enqueue(issueKey, 'recheck');
      return { ok: true };
    },
  };
}

export const defaultAuditorHandlers = createAuditorHandlers({
  canAudit,
  getRequest,
  saveRequest,
  listFiles,
  getLatestRun,
  listRuns,
  loadPages,
  loadPagesByHash,
  getSettings,
  enqueue,
  setStatus,
  postCustomerComment,
});
