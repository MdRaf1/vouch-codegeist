import Resolver from '@forge/resolver';
import { RULE_VERSION, runChecks } from '../domain/checks';
import type { CheckRun, FileRecord, RequestMeta, Settings, Trigger } from '../domain/types';
import { toPortalView, type PortalView } from '../frontend/viewModel';
import { canAdministerProject, canBrowseProject } from '../lib/access';
import { DEMO_ENGAGEMENT } from '../demo/demoData';
import {
  getDemoProgress,
  getSetup,
  listAdminServiceProjects,
  listProjectRequestTypes,
  saveSetup,
  startDemoLoad,
  type SetupInput,
} from '../lib/demo';
import {
  getLatestRun,
  getRequest,
  getSettings,
  listFiles,
  loadPages,
  loadPagesByHash,
  saveFile,
  saveRequest,
  saveRun,
} from '../store/repo';
import { enqueue } from '../worker/onEvent';
import { defaultAuditorHandlers } from './auditor';
import { defaultDashboardHandlers } from './dashboard';
import { defaultImporterHandlers } from './importer';
import { defaultRegisterHandlers } from './register';

const resolver = new Resolver();

export interface PortalRequest {
  context?: {
    extension?: {
      request?: {
        key?: unknown;
      };
    };
  };
  payload?: unknown;
}

const DEFAULT_SETTINGS: Settings = {
  projectKey: '',
  serviceDeskId: '',
  requestTypeId: '',
  entityName: '',
  periodStart: '',
  periodEnd: '',
  currency: 'USD',
  amountToleranceMinor: 0,
  dateOrder: 'DMY',
  statusMap: {},
};

export interface PortalDeps {
  getRequest: (issueKey: string) => Promise<RequestMeta | null>;
  saveRequest: (meta: RequestMeta) => Promise<void>;
  listFiles: (issueKey: string) => Promise<FileRecord[]>;
  saveFile: (file: FileRecord) => Promise<void>;
  getLatestRun: (issueKey: string) => Promise<CheckRun | null>;
  enqueue: (issueKey: string, trigger: Trigger) => Promise<unknown>;
  getSettings?: () => Promise<Settings | null>;
  loadPages?: (attachmentId: string, pageCount: number) => Promise<string[] | null>;
  loadPagesByHash?: (sha256: string) => Promise<string[] | null>;
  saveRun?: (run: CheckRun) => Promise<'saved' | 'stale'>;
  now?: () => string;
}

export interface PortalErrorResult {
  error: string;
}

function readOptionalString(payload: unknown, key: string): string | undefined {
  if (!payload || typeof payload !== 'object') {
    return undefined;
  }
  const value = (payload as Record<string, unknown>)[key];
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

function readContextKey(req: PortalRequest): string | null {
  const key = req.context?.extension?.request?.key;
  return typeof key === 'string' && key.trim() ? key.trim() : null;
}

const STUCK_SUBMIT_RETRY_MS = 45_000;

function isStuckSubmitted(meta: RequestMeta, nowMs: number): boolean {
  if (meta.status !== 'submitted') {
    return false;
  }
  if (!meta.submittedAt) {
    return true;
  }
  const submittedMs = Date.parse(meta.submittedAt);
  if (!Number.isFinite(submittedMs)) {
    return true;
  }
  return nowMs - submittedMs >= STUCK_SUBMIT_RETRY_MS;
}

export function createPortalHandlers(deps: PortalDeps) {
  return {
    async getPortalView(req: PortalRequest): Promise<PortalView> {
      const contextKey = readContextKey(req);
      if (!contextKey) {
        return toPortalView(null, [], null);
      }
      const [meta, files, run] = await Promise.all([
        deps.getRequest(contextKey),
        deps.listFiles(contextKey),
        deps.getLatestRun(contextKey),
      ]);
      if (meta && meta.status === 'submitted') {
        const nowIso = deps.now ? deps.now() : new Date().toISOString();
        const nowMs = Date.parse(nowIso);
        if (isStuckSubmitted(meta, Number.isFinite(nowMs) ? nowMs : Date.now())) {
          try {
            const retried: RequestMeta = { ...meta, submittedAt: nowIso };
            await deps.saveRequest(retried);
            await deps.enqueue(contextKey, 'submit');
            return toPortalView(retried, files, run);
          } catch (err) {
            console.warn(`[portal] self-heal re-enqueue for ${contextKey} failed:`, err);
          }
        }
      }
      return toPortalView(meta, files, run);
    },

    async submitForReview(req: PortalRequest): Promise<PortalView | PortalErrorResult> {
      const contextKey = readContextKey(req);
      if (!contextKey) {
        return { error: 'Missing request context' };
      }
      const meta = await deps.getRequest(contextKey);
      if (!meta) {
        return { error: 'Request not found' };
      }
      if (meta.status === 'accepted') {
        return { error: 'This request has already been accepted' };
      }
      const nowIso = deps.now ? deps.now() : new Date().toISOString();
      const updated: RequestMeta = {
        ...meta,
        status: 'submitted',
        submittedAt: nowIso,
        changedAfterSubmit: false,
      };
      await deps.saveRequest(updated);
      await deps.enqueue(contextKey, 'submit');
      const [files, run] = await Promise.all([
        deps.listFiles(contextKey),
        deps.getLatestRun(contextKey),
      ]);
      return toPortalView(updated, files, run);
    },

    async withdrawFile(req: PortalRequest): Promise<PortalView | PortalErrorResult> {
      const contextKey = readContextKey(req);
      if (!contextKey) {
        return { error: 'Missing request context' };
      }
      const meta = await deps.getRequest(contextKey);
      if (meta?.status === 'accepted') {
        return { error: 'This request has already been accepted and cannot be changed.' };
      }
      const attachmentId = readOptionalString(req.payload, 'attachmentId');
      const files = await deps.listFiles(contextKey);
      const target = attachmentId
        ? files.find((f) => f.attachmentId === attachmentId)
        : undefined;
      if (!target) {
        return { error: 'File not found on this request' };
      }
      const updatedFile: FileRecord = { ...target, state: 'withdrawn' };
      await deps.saveFile(updatedFile);
      const updatedFiles = files.map((f) =>
        f.attachmentId === target.attachmentId ? updatedFile : f
      );

      let latestRun = await deps.getLatestRun(contextKey);
      if (meta) {
        const settings = (deps.getSettings ? await deps.getSettings() : null) ?? DEFAULT_SETTINGS;
        const pagesByFile: Record<string, string[]> = {};
        for (const file of updatedFiles) {
          if (file.state !== 'active') continue;
          if (!file.parse || file.parse.error) continue;
          let pages: string[] | null = null;
          if (file.sha256 && deps.loadPagesByHash) {
            pages = await deps.loadPagesByHash(file.sha256);
          }
          if (pages === null && deps.loadPages) {
            pages = await deps.loadPages(file.attachmentId, file.parse.pageCount);
          }
          if (pages !== null) {
            pagesByFile[file.attachmentId] = pages;
          }
        }
        const checked = runChecks(meta, updatedFiles, pagesByFile, settings);
        const at = deps.now ? deps.now() : new Date().toISOString();
        const nowMs = Date.parse(at);
        const baseSeq = Number.isFinite(nowMs) ? nowMs : Date.now();
        const seq = Math.max(baseSeq, (latestRun?.seq ?? 0) + 1);
        const withdrawRun: CheckRun = {
          id: `${contextKey}:${seq}`,
          issueKey: contextKey,
          seq,
          trigger: 'withdraw',
          at,
          ruleVersion: RULE_VERSION,
          files: updatedFiles.map((f) => ({
            attachmentId: f.attachmentId,
            sha256: f.sha256,
            state: f.state,
          })),
          lines: checked.lines,
          results: checked.results,
          warnings: checked.warnings,
          overall: checked.overall,
        };
        if (deps.saveRun) {
          await deps.saveRun(withdrawRun);
        }
        latestRun = withdrawRun;
      }

      await deps.enqueue(contextKey, 'withdraw');
      return toPortalView(meta, updatedFiles, latestRun);
    },
  };
}

const portalHandlers = createPortalHandlers({
  getRequest,
  saveRequest,
  listFiles,
  saveFile,
  getLatestRun,
  enqueue,
  getSettings,
  loadPages,
  loadPagesByHash,
  saveRun,
});

resolver.define('getPortalView', (req) => portalHandlers.getPortalView(req));
resolver.define('submitForReview', (req) => portalHandlers.submitForReview(req));
resolver.define('withdrawFile', (req) => portalHandlers.withdrawFile(req));

resolver.define('getSetup', async () => {
  return getSetup();
});

resolver.define('saveSetup', async (req) => {
  const input: SetupInput = {
    projectKey: readOptionalString(req.payload, 'projectKey'),
    requestTypeName: readOptionalString(req.payload, 'requestTypeName'),
    serviceDeskId: readOptionalString(req.payload, 'serviceDeskId'),
    requestTypeId: readOptionalString(req.payload, 'requestTypeId'),
    entityName: readOptionalString(req.payload, 'entityName'),
    periodStart: readOptionalString(req.payload, 'periodStart'),
    periodEnd: readOptionalString(req.payload, 'periodEnd'),
  };
  try {
    return await saveSetup(input);
  } catch (err: unknown) {
    return { error: err instanceof Error ? err.message : String(err) };
  }
});

resolver.define('listAdminServiceProjects', async () => {
  try {
    return await listAdminServiceProjects();
  } catch (err: unknown) {
    return { projects: [], error: err instanceof Error ? err.message : String(err) };
  }
});

resolver.define('listProjectRequestTypes', async (req) => {
  try {
    const serviceDeskId = readOptionalString(req.payload, 'serviceDeskId');
    const projectKey = readOptionalString(req.payload, 'projectKey');
    if (!serviceDeskId && !projectKey) {
      return { requestTypes: [], error: 'Missing project or service desk' };
    }
    return await listProjectRequestTypes({ serviceDeskId, projectKey });
  } catch (err: unknown) {
    return { requestTypes: [], error: err instanceof Error ? err.message : String(err) };
  }
});

resolver.define('loadDemoEngagement', async (req) => {
  const accountId = typeof req.context?.accountId === 'string' ? req.context.accountId : '';
  const overrides = {
    projectKey: readOptionalString(req.payload, 'projectKey'),
    requestTypeName: readOptionalString(req.payload, 'requestTypeName'),
    entityName: readOptionalString(req.payload, 'entityName'),
    periodStart: readOptionalString(req.payload, 'periodStart'),
    periodEnd: readOptionalString(req.payload, 'periodEnd'),
  };
  try {
    const setup = await getSetup();
    const targetProject = overrides.projectKey ?? setup.projectKey;
    if (!targetProject) {
      return { error: 'Choose a JSM project first.' };
    }
    const [canBrowse, canAdmin] = await Promise.all([
      canBrowseProject(targetProject),
      canAdministerProject(targetProject),
    ]);
    if (!canBrowse || !canAdmin) {
      return { error: 'not found or no access' };
    }
    return await startDemoLoad(accountId, { ...overrides, projectKey: targetProject });
  } catch (err: unknown) {
    return { error: err instanceof Error ? err.message : String(err) };
  }
});

resolver.define('getDemoProgress', async (req) => {
  try {
    const requestedProject = readOptionalString(req.payload, 'projectKey');
    const targetProject = requestedProject ?? (await getSetup()).projectKey;
    if (!targetProject) {
      return {
        state: 'idle' as const,
        created: 0,
        total: DEMO_ENGAGEMENT.requests.length,
        problems: [],
      };
    }
    const allowed = await canBrowseProject(targetProject);
    if (!allowed) {
      return { error: 'Not allowed to access this project' };
    }
    return await getDemoProgress(targetProject);
  } catch (err: unknown) {
    return { error: err instanceof Error ? err.message : String(err) };
  }
});

resolver.define('getAuditorView', (req) => defaultAuditorHandlers.getAuditorView(req));
resolver.define('acceptEvidence', (req) => defaultAuditorHandlers.acceptEvidence(req));
resolver.define('overrideAndAccept', (req) => defaultAuditorHandlers.overrideAndAccept(req));
resolver.define('sendBack', (req) => defaultAuditorHandlers.sendBack(req));
resolver.define('recheck', (req) => defaultAuditorHandlers.recheck(req));
resolver.define('confirmProposal', (req) => defaultAuditorHandlers.confirmProposal(req));
resolver.define('rejectProposal', (req) => defaultAuditorHandlers.rejectProposal(req));

resolver.define('previewImport', (req) => defaultImporterHandlers.previewImport(req));
resolver.define('runImport', (req) => defaultImporterHandlers.runImport(req));

resolver.define('getDashboard', (req) => defaultDashboardHandlers.getDashboard(req));
resolver.define('getRegister', (req) => defaultRegisterHandlers.getRegister(req));

export const handler = resolver.getDefinitions();
