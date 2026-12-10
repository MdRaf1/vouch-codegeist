import api, { route } from '@forge/api';
import type {
  CheckRun,
  FileRecord,
  RequestMeta,
  Settings,
  Snapshot,
  Trigger,
} from '../domain/types';
import { toAuditorView, type AuditorView } from '../frontend/auditorViewModel';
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
  saveRequest,
} from '../store/repo';
import { enqueue } from '../worker/onEvent';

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

function readNote(payload: unknown): string {
  if (!payload || typeof payload !== 'object') {
    return '';
  }
  const value = (payload as Record<string, unknown>).note;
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

export function createAuditorHandlers(deps: AuditorDeps) {
  const nowIso = deps.nowIso ?? (() => new Date().toISOString());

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
      const [files, run] = await Promise.all([
        deps.listFiles(issueKey),
        deps.getLatestRun(issueKey),
      ]);
      return toAuditorView(meta, files, run);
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

      const fileHashes: Record<string, string> = {};
      for (const file of files) {
        if (file.state === 'active') {
          fileHashes[file.attachmentId] = file.sha256;
        }
      }

      const snapshot: Snapshot = {
        runId: run.id,
        seq: run.seq,
        acceptedBy: readAccountId(req),
        acceptedAt: nowIso(),
        fileHashes,
      };

      const updated: RequestMeta = {
        ...meta,
        status: 'accepted',
        snapshot,
        changedAfterSubmit: false,
      };
      await deps.saveRequest(updated);
      await trySetStatus(deps, issueKey, settings?.statusMap?.accepted);
      return toAuditorView(updated, files, run);
    },

    async sendBack(req: AuditorRequest): Promise<AuditorView | AuditorErrorResult> {
      const issueKey = await authorize(req);
      if (!issueKey) {
        return { error: 'not allowed' };
      }
      const trimmedNote = readNote(req.payload);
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

      const { snapshot: _prevSnapshot, ...rest } = meta;
      const updated: RequestMeta = {
        ...rest,
        status: 'needs_changes',
        changedAfterSubmit: false,
      };
      await deps.saveRequest(updated);
      await trySetStatus(deps, issueKey, settings?.statusMap?.needs_changes);
      return toAuditorView(updated, files, run);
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
  getSettings,
  enqueue,
  setStatus,
  postCustomerComment,
});
