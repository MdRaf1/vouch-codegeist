import api, { route } from '@forge/api';
import { Queue } from '@forge/events';
import { kvs } from '@forge/kvs';
import { DEMO_ENGAGEMENT, resolveDemoDueDate, type DemoRequest } from '../demo/demoData';
import { getDemoFile } from '../demo/demoFiles';
import { projectFromIssueKey } from '../domain/engagement';
import { formatDisplayDate } from '../domain/messages';
import { pickDefaultRequestType, type ServiceDeskRequestType } from '../domain/requestTypes';
import type {
  DateOrder,
  FileRecord,
  Override,
  RequestMeta,
  Settings,
  Snapshot,
  VouchStatus,
} from '../domain/types';
import { demoProgressKey } from '../store/keys';
import {
  getLatestRun,
  getRequest,
  getSettings,
  listFiles,
  listRequests,
  loadPages,
  loadPagesByHash,
  saveFile,
  savePages,
  savePagesByHash,
  saveRequest,
  saveRun,
  saveSettings,
  type KvsLike,
  type VouchRepo,
} from '../store/repo';
import { QUEUE_KEY } from '../worker/onEvent';
import { processJob, type CheckJob } from '../worker/pipeline';
import { attachFile, type UploadedAttachment } from './attach';
import {
  downloadAttachment,
  listAttachments,
  postCustomerComment,
  setStatus,
} from './jsm';

export { pickDefaultRequestType, type ServiceDeskRequestType };
export const DEFAULT_CURRENCY = 'BDT';
export const DEFAULT_AMOUNT_TOLERANCE_MINOR = 100;
export const DEFAULT_DATE_ORDER: DateOrder = 'DMY';
export const DEFAULT_STATUS_MAP: Partial<Record<VouchStatus, string>> = {
  submitted: 'Pending',
  ready_review: 'Pending',
  ready_manual: 'Pending',
  needs_changes: 'In Progress',
  accepted: 'Done',
};

const ALLOWED_REQUIRED_FIELDS = new Set(['summary', 'description', 'duedate']);
const DUE_DATE_OFFSET_DAYS = 7;
const RUNNING_STALE_MS = 15 * 60 * 1000;

export type DemoProgressState = 'idle' | 'running' | 'done' | 'failed';

export interface DemoProgress {
  state: DemoProgressState;
  created: number;
  total: number;
  current?: string;
  problems: string[];
  updatedAt?: string;
}

export type DemoLoadJob = {
  type: 'demo-load';
  projectKey: string;
  requestTypeName: string;
  entityName: string;
  periodStart: string;
  periodEnd: string;
  accountId: string;
}

export interface AdminServiceProject {
  projectKey: string;
  projectName: string;
  serviceDeskId: string;
}

export interface DemoJiraResponse {
  ok: boolean;
  status: number;
  json(): Promise<unknown>;
  text(): Promise<string>;
}

export type DemoRequestInit = {
  method?: string;
  headers?: Record<string, string>;
  body?: string;
};

export interface DemoRequestDeps {
  accountId: string;
  projectKey?: string;
  requestTypeName?: string;
  now?: () => Date;
  requestJira: (path: string, init?: DemoRequestInit) => Promise<DemoJiraResponse>;
}

export type DemoRequestResult = {
  issueKey: string;
  portalUrl: string;
};

export interface SetupData extends Settings {
  requestTypeName: string;
}

export interface SetupInput {
  projectKey?: string;
  requestTypeName?: string;
  serviceDeskId?: string;
  requestTypeId?: string;
  entityName?: string;
  periodStart?: string;
  periodEnd?: string;
  currency?: string;
  amountToleranceMinor?: number;
  dateOrder?: DateOrder;
  statusMap?: Partial<Record<VouchStatus, string>>;
}

export interface StartDemoLoadDeps {
  accountId: string;
  projectKey?: string;
  requestTypeName?: string;
  entityName?: string;
  periodStart?: string;
  periodEnd?: string;
  kvs: KvsLike;
  repo: Pick<VouchRepo, 'getSettings' | 'listRequests'>;
  enqueueDemoLoad: (job: DemoLoadJob) => Promise<void>;
  now?: () => Date;
}

export interface RunDemoLoadDeps {
  kvs: KvsLike;
  repo: Pick<
    VouchRepo,
    | 'getSettings'
    | 'saveSettings'
    | 'listRequests'
    | 'getRequest'
    | 'saveRequest'
    | 'listFiles'
    | 'getLatestRun'
  >;
  requestJira: (path: string, init?: DemoRequestInit) => Promise<DemoJiraResponse>;
  attachFile: (
    issueKey: string,
    filename: string,
    bytes: Uint8Array,
    mime: string
  ) => Promise<UploadedAttachment>;
  runPipeline: (job: CheckJob) => Promise<'saved' | 'stale' | 'ignored'>;
  setStatus: (issueKey: string, targetStatusName: string) => Promise<'done' | 'already' | 'no-match'>;
  now?: () => Date;
}

type ServiceDeskList = {
  values?: Array<{ id?: string; projectKey?: string; projectName?: string }>;
};

type RequestTypeList = {
  values?: Array<{ id?: string; name?: string }>;
};

type RequestTypeFieldList = {
  canRaiseOnBehalfOf?: boolean;
  requestTypeFields?: Array<{ fieldId?: string; name?: string; required?: boolean }>;
};

type CreatedRequestResponse = {
  issueKey?: string;
  _links?: { web?: string };
};

type MyPermissionsResponse = {
  permissions?: Record<string, { havePermission?: unknown } | undefined>;
};

function nonEmpty(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

function formatDatePlusDays(base: Date, days: number): string {
  const target = new Date(base.getTime() + days * 24 * 60 * 60 * 1000);
  return target.toISOString().slice(0, 10);
}

function createRouteRequestJira(
  mode: 'asUser' | 'asApp'
): (path: string, init?: DemoRequestInit) => Promise<DemoJiraResponse> {
  const caller = () => (mode === 'asApp' ? api.asApp() : api.asUser());
  return (path, init) => {
    if (path === '/rest/servicedeskapi/servicedesk') {
      return caller().requestJira(route`/rest/servicedeskapi/servicedesk`, init);
    }
    if (path === '/rest/servicedeskapi/servicedesk?limit=50') {
      return caller().requestJira(route`/rest/servicedeskapi/servicedesk?limit=50`, init);
    }
    if (path === '/rest/servicedeskapi/request') {
      return caller().requestJira(route`/rest/servicedeskapi/request`, init);
    }
    const permMatch = /^\/rest\/api\/3\/mypermissions\?projectKey=([^&]+)&permissions=ADMINISTER_PROJECTS$/.exec(
      path
    );
    if (permMatch) {
      const projectKey = decodeURIComponent(permMatch[1]);
      return caller().requestJira(
        route`/rest/api/3/mypermissions?projectKey=${projectKey}&permissions=ADMINISTER_PROJECTS`,
        init
      );
    }
    const fieldMatch =
      /^\/rest\/servicedeskapi\/servicedesk\/([^/]+)\/requesttype\/([^/]+)\/field$/.exec(path);
    if (fieldMatch) {
      const [, serviceDeskId, requestTypeId] = fieldMatch;
      return caller().requestJira(
        route`/rest/servicedeskapi/servicedesk/${serviceDeskId}/requesttype/${requestTypeId}/field`,
        init
      );
    }
    const typeLimitMatch =
      /^\/rest\/servicedeskapi\/servicedesk\/([^/]+)\/requesttype\?limit=50$/.exec(path);
    if (typeLimitMatch) {
      const serviceDeskId = typeLimitMatch[1];
      return caller().requestJira(
        route`/rest/servicedeskapi/servicedesk/${serviceDeskId}/requesttype?limit=50`,
        init
      );
    }
    const typeMatch = /^\/rest\/servicedeskapi\/servicedesk\/([^/]+)\/requesttype$/.exec(path);
    if (typeMatch) {
      const serviceDeskId = typeMatch[1];
      return caller().requestJira(
        route`/rest/servicedeskapi/servicedesk/${serviceDeskId}/requesttype`,
        init
      );
    }
    throw new Error(`Unsupported JSM path: ${path}`);
  };
}

async function resolveServiceDeskAndRequestType(
  projectKey: string,
  requestTypeName: string,
  requestJira: (path: string, init?: DemoRequestInit) => Promise<DemoJiraResponse>
): Promise<{
  serviceDeskId: string;
  requestTypeId: string;
  availableFieldIds: Set<string>;
  canRaiseOnBehalfOf: boolean;
}> {
  const desksRes = await requestJira('/rest/servicedeskapi/servicedesk');
  if (!desksRes.ok) {
    throw new Error(`Failed to list service desks (${desksRes.status}): ${await desksRes.text()}`);
  }
  const desksData = (await desksRes.json()) as ServiceDeskList;
  const desk = (desksData.values ?? []).find(
    (d) => d.projectKey?.toUpperCase() === projectKey.toUpperCase()
  );
  if (!desk?.id) {
    throw new Error(`Service desk not found for project ${projectKey}`);
  }

  const typesRes = await requestJira(`/rest/servicedeskapi/servicedesk/${desk.id}/requesttype`);
  if (!typesRes.ok) {
    throw new Error(
      `Failed to list request types for service desk ${desk.id} (${typesRes.status}): ${await typesRes.text()}`
    );
  }
  const typesData = (await typesRes.json()) as RequestTypeList;
  const values = typesData.values ?? [];
  const trimmedTypeName = requestTypeName.trim();
  const reqType =
    values.find((t) => t.name === trimmedTypeName) ??
    values.find((t) => t.name?.trim().toLowerCase() === trimmedTypeName.toLowerCase());
  if (!reqType?.id) {
    throw new Error(`Request type "${requestTypeName}" not found in service desk ${desk.id}`);
  }

  const fieldsRes = await requestJira(
    `/rest/servicedeskapi/servicedesk/${desk.id}/requesttype/${reqType.id}/field`
  );
  if (!fieldsRes.ok) {
    throw new Error(
      `Failed to list request type fields for ${desk.id}/${reqType.id} (${fieldsRes.status}): ${await fieldsRes.text()}`
    );
  }
  const fieldsData = (await fieldsRes.json()) as RequestTypeFieldList;
  const requestTypeFields = fieldsData.requestTypeFields ?? [];
  const unsupportedRequired = requestTypeFields
    .filter((f) => f.required === true && !ALLOWED_REQUIRED_FIELDS.has(f.fieldId ?? ''))
    .map((f) => (f.name && f.name.trim() ? f.name.trim() : f.fieldId ?? 'unknown'));

  if (unsupportedRequired.length > 0) {
    throw new Error(
      `Demo request type needs fields Vouch can't fill: ${unsupportedRequired.join(', ')}`
    );
  }

  const availableFieldIds = new Set(
    requestTypeFields
      .map((f) => f.fieldId?.trim() ?? '')
      .filter((id) => id.length > 0)
  );

  return {
    serviceDeskId: String(desk.id),
    requestTypeId: String(reqType.id),
    availableFieldIds,
    canRaiseOnBehalfOf: fieldsData.canRaiseOnBehalfOf !== false,
  };
}

async function postServiceDeskRequest(
  serviceDeskId: string,
  requestTypeId: string,
  summary: string,
  description: string,
  dueDate: string,
  accountId: string,
  requestJira: (path: string, init?: DemoRequestInit) => Promise<DemoJiraResponse>,
  options?: {
    availableFieldIds?: ReadonlySet<string>;
    canRaiseOnBehalfOf?: boolean;
  }
): Promise<DemoRequestResult> {
  const fieldIds = options?.availableFieldIds;
  const hasFieldSchema = Boolean(fieldIds && fieldIds.size > 0);
  const requestFieldValues: Record<string, string> = { summary };
  if (!hasFieldSchema || fieldIds!.has('description')) {
    requestFieldValues.description = description;
  }
  if (dueDate && (!hasFieldSchema || fieldIds!.has('duedate'))) {
    requestFieldValues.duedate = dueDate;
  }

  const sendCreate = async (includeBehalf: boolean): Promise<DemoJiraResponse> => {
    const payload: Record<string, unknown> = {
      serviceDeskId,
      requestTypeId,
      requestFieldValues,
    };
    if (includeBehalf && accountId) {
      payload.raiseOnBehalfOf = accountId;
    }
    return requestJira('/rest/servicedeskapi/request', {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
    });
  };

  const tryBehalf = options?.canRaiseOnBehalfOf !== false && Boolean(accountId);
  let createRes = await sendCreate(tryBehalf);
  if (!createRes.ok) {
    const errText = await createRes.text();
    if (
      tryBehalf &&
      (createRes.status === 400 || createRes.status === 403) &&
      /raiseOnBehalfOf|behalf/i.test(errText)
    ) {
      console.warn(
        `[demo] raiseOnBehalfOf rejected (${createRes.status}); retrying without raiseOnBehalfOf`
      );
      createRes = await sendCreate(false);
      if (!createRes.ok) {
        throw new Error(
          `Failed to create demo request (${createRes.status}): ${await createRes.text()}`
        );
      }
    } else {
      throw new Error(`Failed to create demo request (${createRes.status}): ${errText}`);
    }
  }

  const created = (await createRes.json()) as CreatedRequestResponse;
  if (!created.issueKey || !created._links?.web) {
    throw new Error('Created request response missing issueKey or _links.web');
  }

  return {
    issueKey: created.issueKey,
    portalUrl: created._links.web,
  };
}

export async function createDemoRequestWithDeps(
  summary: string,
  description: string,
  deps: DemoRequestDeps
): Promise<DemoRequestResult> {
  if (!deps.accountId) {
    throw new Error('Missing calling user accountId for raiseOnBehalfOf');
  }

  const projectKey = nonEmpty(deps.projectKey);
  if (!projectKey) {
    throw new Error('Choose a JSM project first.');
  }
  const requestTypeName = nonEmpty(deps.requestTypeName);
  if (!requestTypeName) {
    throw new Error('Choose a request type first.');
  }
  const now = deps.now ?? (() => new Date());

  const { serviceDeskId, requestTypeId, availableFieldIds, canRaiseOnBehalfOf } =
    await resolveServiceDeskAndRequestType(projectKey, requestTypeName, deps.requestJira);

  return postServiceDeskRequest(
    serviceDeskId,
    requestTypeId,
    summary,
    description,
    formatDatePlusDays(now(), DUE_DATE_OFFSET_DAYS),
    deps.accountId,
    deps.requestJira,
    { availableFieldIds, canRaiseOnBehalfOf }
  );
}

export async function getSetupWithDeps(
  repo: Pick<VouchRepo, 'getSettings'>
): Promise<SetupData> {
  const saved = await repo.getSettings();
  return {
    projectKey: nonEmpty(saved?.projectKey) ?? '',
    requestTypeName: nonEmpty(saved?.requestTypeName) ?? '',
    serviceDeskId: saved?.serviceDeskId ?? '',
    requestTypeId: saved?.requestTypeId ?? '',
    entityName: nonEmpty(saved?.entityName) ?? DEMO_ENGAGEMENT.entityName,
    periodStart: nonEmpty(saved?.periodStart) ?? DEMO_ENGAGEMENT.periodStart,
    periodEnd: nonEmpty(saved?.periodEnd) ?? DEMO_ENGAGEMENT.periodEnd,
    currency: nonEmpty(saved?.currency) ?? DEFAULT_CURRENCY,
    amountToleranceMinor:
      typeof saved?.amountToleranceMinor === 'number' && Number.isFinite(saved.amountToleranceMinor)
        ? saved.amountToleranceMinor
        : DEFAULT_AMOUNT_TOLERANCE_MINOR,
    dateOrder: saved?.dateOrder === 'MDY' ? 'MDY' : DEFAULT_DATE_ORDER,
    statusMap: {
      ...DEFAULT_STATUS_MAP,
      ...(saved?.statusMap ?? {}),
    },
  };
}

export async function saveSetupWithDeps(
  input: SetupInput,
  repo: Pick<VouchRepo, 'getSettings' | 'saveSettings'>
): Promise<SetupData> {
  const current = await getSetupWithDeps(repo);
  const nextProjectKey = (nonEmpty(input.projectKey) ?? current.projectKey).toUpperCase();
  if (!nextProjectKey) {
    throw new Error('Choose a JSM project first.');
  }
  const projectChanged =
    Boolean(current.projectKey) && nextProjectKey !== current.projectKey.toUpperCase();
  const nextRequestTypeName =
    nonEmpty(input.requestTypeName) ?? (projectChanged ? '' : current.requestTypeName);
  const nextServiceDeskId =
    input.serviceDeskId !== undefined
      ? input.serviceDeskId.trim()
      : projectChanged
        ? ''
        : current.serviceDeskId;
  const nextRequestTypeId =
    input.requestTypeId !== undefined
      ? input.requestTypeId.trim()
      : projectChanged
        ? ''
        : current.requestTypeId;

  const nextSettings: Settings = {
    projectKey: nextProjectKey,
    serviceDeskId: nextServiceDeskId,
    requestTypeId: nextRequestTypeId,
    ...(nextRequestTypeName ? { requestTypeName: nextRequestTypeName } : {}),
    entityName: nonEmpty(input.entityName) ?? current.entityName,
    periodStart: nonEmpty(input.periodStart) ?? current.periodStart,
    periodEnd: nonEmpty(input.periodEnd) ?? current.periodEnd,
    currency: nonEmpty(input.currency) ?? current.currency,
    amountToleranceMinor:
      typeof input.amountToleranceMinor === 'number' && Number.isFinite(input.amountToleranceMinor)
        ? input.amountToleranceMinor
        : current.amountToleranceMinor,
    dateOrder:
      input.dateOrder === 'MDY' || input.dateOrder === 'DMY'
        ? input.dateOrder
        : current.dateOrder,
    statusMap: input.statusMap
      ? { ...current.statusMap, ...input.statusMap }
      : current.statusMap,
  };
  await repo.saveSettings(nextSettings);
  return {
    ...nextSettings,
    requestTypeName: nextRequestTypeName,
  };
}

export async function listAdminServiceProjectsWithDeps(
  requestJiraAsUser: (path: string, init?: DemoRequestInit) => Promise<DemoJiraResponse>
): Promise<{ projects: AdminServiceProject[] }> {
  const desksRes = await requestJiraAsUser('/rest/servicedeskapi/servicedesk?limit=50');
  if (!desksRes.ok) {
    throw new Error(
      `Failed to list service desks (${desksRes.status}): ${await desksRes.text()}`
    );
  }
  const desksData = (await desksRes.json()) as ServiceDeskList;
  const desks = (desksData.values ?? []).filter(
    (d): d is { id: string; projectKey: string; projectName?: string } =>
      Boolean(d.id && d.projectKey && d.projectKey.trim())
  );

  const projects: AdminServiceProject[] = [];
  for (const desk of desks) {
    const key = desk.projectKey.trim();
    try {
      const permRes = await requestJiraAsUser(
        `/rest/api/3/mypermissions?projectKey=${encodeURIComponent(key)}&permissions=ADMINISTER_PROJECTS`
      );
      if (!permRes.ok) continue;
      const permData = (await permRes.json()) as MyPermissionsResponse;
      if (permData?.permissions?.ADMINISTER_PROJECTS?.havePermission) {
        projects.push({
          projectKey: key,
          projectName: desk.projectName?.trim() || key,
          serviceDeskId: String(desk.id),
        });
      }
    } catch {
      // Skip projects where permission lookup fails
    }
  }

  projects.sort((a, b) => a.projectKey.localeCompare(b.projectKey));
  return { projects };
}

export async function listProjectRequestTypesWithDeps(
  input: { serviceDeskId?: string; projectKey?: string },
  requestJiraAsUser: (path: string, init?: DemoRequestInit) => Promise<DemoJiraResponse>
): Promise<{ requestTypes: ServiceDeskRequestType[] }> {
  let deskId = nonEmpty(input.serviceDeskId);
  if (!deskId) {
    const projectKey = nonEmpty(input.projectKey);
    if (!projectKey) {
      throw new Error('Missing projectKey or serviceDeskId');
    }
    const desksRes = await requestJiraAsUser('/rest/servicedeskapi/servicedesk?limit=50');
    if (!desksRes.ok) {
      throw new Error(
        `Failed to list service desks (${desksRes.status}): ${await desksRes.text()}`
      );
    }
    const desksData = (await desksRes.json()) as ServiceDeskList;
    const desk = (desksData.values ?? []).find(
      (d) => d.projectKey?.toUpperCase() === projectKey.toUpperCase()
    );
    if (!desk?.id) {
      throw new Error(`Service desk not found for project ${projectKey}`);
    }
    deskId = String(desk.id);
  }

  const typesRes = await requestJiraAsUser(
    `/rest/servicedeskapi/servicedesk/${deskId}/requesttype?limit=50`
  );
  if (!typesRes.ok) {
    throw new Error(
      `Failed to list request types for service desk ${deskId} (${typesRes.status}): ${await typesRes.text()}`
    );
  }
  const typesData = (await typesRes.json()) as RequestTypeList;
  const requestTypes: ServiceDeskRequestType[] = (typesData.values ?? [])
    .filter((t): t is { id: string; name: string } => Boolean(t.id && t.name && t.name.trim()))
    .map((t) => ({ id: String(t.id), name: t.name.trim() }));

  return { requestTypes };
}

export async function getDemoProgressWithDeps(
  projectKey: string,
  store: KvsLike
): Promise<DemoProgress> {
  const saved = await store.get<DemoProgress>(demoProgressKey(projectKey));
  if (!saved) {
    return {
      state: 'idle',
      created: 0,
      total: DEMO_ENGAGEMENT.requests.length,
      problems: [],
    };
  }
  return {
    state: saved.state,
    created: typeof saved.created === 'number' ? saved.created : 0,
    total: typeof saved.total === 'number' ? saved.total : DEMO_ENGAGEMENT.requests.length,
    ...(saved.current ? { current: saved.current } : {}),
    problems: Array.isArray(saved.problems) ? saved.problems : [],
    ...(saved.updatedAt ? { updatedAt: saved.updatedAt } : {}),
  };
}

function isRunningAndFresh(progress: DemoProgress | undefined, nowMs: number): boolean {
  if (!progress || progress.state !== 'running') return false;
  if (!progress.updatedAt) return false;
  const updatedMs = Date.parse(progress.updatedAt);
  if (!Number.isFinite(updatedMs)) return false;
  return nowMs - updatedMs < RUNNING_STALE_MS;
}

export async function startDemoLoadWithDeps(deps: StartDemoLoadDeps): Promise<DemoProgress> {
  if (!deps.accountId) {
    throw new Error('Missing calling user accountId for raiseOnBehalfOf');
  }

  const now = deps.now ?? (() => new Date());
  const nowDate = now();
  const savedSettings = await deps.repo.getSettings();
  const projectKey = (
    nonEmpty(deps.projectKey) ??
    nonEmpty(savedSettings?.projectKey) ??
    ''
  ).toUpperCase();
  if (!projectKey) {
    throw new Error('Choose a JSM project first.');
  }
  const requestTypeName =
    nonEmpty(deps.requestTypeName) ?? nonEmpty(savedSettings?.requestTypeName) ?? '';
  if (!requestTypeName) {
    throw new Error('Choose a request type first.');
  }
  const entityName =
    nonEmpty(deps.entityName) ?? nonEmpty(savedSettings?.entityName) ?? DEMO_ENGAGEMENT.entityName;
  const periodStart =
    nonEmpty(deps.periodStart) ??
    nonEmpty(savedSettings?.periodStart) ??
    DEMO_ENGAGEMENT.periodStart;
  const periodEnd =
    nonEmpty(deps.periodEnd) ?? nonEmpty(savedSettings?.periodEnd) ?? DEMO_ENGAGEMENT.periodEnd;

  const progressKey = demoProgressKey(projectKey);
  const existing = await deps.kvs.get<DemoProgress>(progressKey);
  if (isRunningAndFresh(existing, nowDate.getTime())) {
    return existing!;
  }

  const demoRefs = new Set(DEMO_ENGAGEMENT.requests.map((r) => r.ref));
  const existingReqs = await deps.repo.listRequests();
  const existingCount = existingReqs.filter(
    (r) => projectFromIssueKey(r.issueKey) === projectKey && demoRefs.has(r.ref)
  ).length;

  const initialProgress: DemoProgress = {
    state: 'running',
    created: existingCount,
    total: DEMO_ENGAGEMENT.requests.length,
    current: 'Starting…',
    problems: [],
    updatedAt: nowDate.toISOString(),
  };
  await deps.kvs.set(progressKey, initialProgress);

  await deps.enqueueDemoLoad({
    type: 'demo-load',
    projectKey,
    requestTypeName,
    entityName,
    periodStart,
    periodEnd,
    accountId: deps.accountId,
  });

  return initialProgress;
}

function buildDemoDescription(
  demoReq: DemoRequest,
  entityName: string,
  periodStart: string,
  periodEnd: string
): string {
  const periodLabel = `${formatDisplayDate(periodStart)} to ${formatDisplayDate(periodEnd)}`;
  if (demoReq.kind === 'sample') {
    return (
      `Audit request ${demoReq.ref} (${demoReq.area}) for ${entityName} (${periodLabel}). ` +
      `Please attach supporting PDF documents for the ${demoReq.sampleLines.length} requested sample items.`
    );
  }
  if (demoReq.kind === 'schedule') {
    return (
      `Audit request ${demoReq.ref} (${demoReq.area}) for ${entityName} (${periodLabel}). ` +
      `Please attach the schedule and system report as at ${formatDisplayDate(demoReq.schedule?.asAt ?? periodEnd)}.`
    );
  }
  return (
    `Audit request ${demoReq.ref} (${demoReq.area}) for ${entityName} (${periodLabel}). ` +
    `Please attach the supporting statement covering ${formatDisplayDate(demoReq.document?.periodStart ?? periodStart)} to ${formatDisplayDate(demoReq.document?.periodEnd ?? periodEnd)}.`
  );
}

function buildActiveFileHashes(files: FileRecord[]): Record<string, string> {
  const hashes: Record<string, string> = {};
  for (const file of files) {
    if (file.state === 'active') {
      hashes[file.attachmentId] = file.sha256;
    }
  }
  return hashes;
}

async function trySetStatus(
  setStatusFn: RunDemoLoadDeps['setStatus'],
  issueKey: string,
  targetStatus: string | undefined
): Promise<void> {
  if (!targetStatus?.trim()) return;
  try {
    await setStatusFn(issueKey, targetStatus.trim());
  } catch (err) {
    console.warn(`[demo] setStatus(${issueKey}, "${targetStatus}") failed:`, err);
  }
}

export async function runDemoLoadJob(
  job: DemoLoadJob,
  deps: RunDemoLoadDeps
): Promise<DemoProgress> {
  const now = deps.now ?? (() => new Date());
  const projectKey = job.projectKey.trim().toUpperCase();
  const progressKey = demoProgressKey(projectKey);
  const total = DEMO_ENGAGEMENT.requests.length;
  const problems: string[] = [];
  let created = 0;
  let lastSeq = 0;
  const nextSeq = (): number => {
    const candidate = now().getTime();
    lastSeq = candidate > lastSeq ? candidate : lastSeq + 1;
    return lastSeq;
  };

  const writeProgress = async (state: DemoProgressState, current?: string): Promise<DemoProgress> => {
    const progress: DemoProgress = {
      state,
      created,
      total,
      ...(current ? { current } : {}),
      problems: [...problems],
      updatedAt: now().toISOString(),
    };
    await deps.kvs.set(progressKey, progress);
    return progress;
  };

  try {
    if (!projectKey) {
      throw new Error('Choose a JSM project first.');
    }
    const requestTypeName = nonEmpty(job.requestTypeName);
    if (!requestTypeName) {
      throw new Error('Choose a request type first.');
    }
    const savedSettings = await deps.repo.getSettings();
    const resolved = await resolveServiceDeskAndRequestType(
      projectKey,
      requestTypeName,
      deps.requestJira
    );

    const settingsToSave: Settings = {
      projectKey,
      serviceDeskId: resolved.serviceDeskId,
      requestTypeId: resolved.requestTypeId,
      requestTypeName,
      entityName: job.entityName,
      periodStart: job.periodStart,
      periodEnd: job.periodEnd,
      currency: DEMO_ENGAGEMENT.currency,
      amountToleranceMinor: DEMO_ENGAGEMENT.amountToleranceMinor,
      dateOrder: DEMO_ENGAGEMENT.dateOrder,
      statusMap: {
        ...DEFAULT_STATUS_MAP,
        ...(savedSettings?.statusMap ?? {}),
      },
    };
    await deps.repo.saveSettings(settingsToSave);

    const existingReqs = await deps.repo.listRequests();
    const existingRefsInProject = new Set(
      existingReqs
        .filter((r) => projectFromIssueKey(r.issueKey) === projectKey)
        .map((r) => r.ref)
    );

    const todayIso = now().toISOString().slice(0, 10);

    for (const demoReq of DEMO_ENGAGEMENT.requests) {
      if (existingRefsInProject.has(demoReq.ref)) {
        created += 1;
        await writeProgress('running', `${demoReq.ref} (skipped)`);
        continue;
      }

      await writeProgress('running', demoReq.ref);

      const dueDate = resolveDemoDueDate(demoReq.dueOffsetDays, todayIso);
      const summary = `${demoReq.ref} — ${demoReq.title}`;
      const description = buildDemoDescription(
        demoReq,
        job.entityName,
        job.periodStart,
        job.periodEnd
      );

      const createdReq = await postServiceDeskRequest(
        resolved.serviceDeskId,
        resolved.requestTypeId,
        summary,
        description,
        dueDate,
        job.accountId,
        deps.requestJira,
        {
          availableFieldIds: resolved.availableFieldIds,
          canRaiseOnBehalfOf: resolved.canRaiseOnBehalfOf,
        }
      );

      const initialMeta: RequestMeta = {
        issueKey: createdReq.issueKey,
        ref: demoReq.ref,
        area: demoReq.area,
        kind: demoReq.kind,
        title: demoReq.title,
        owner: demoReq.owner,
        dueDate,
        createdAt: now().toISOString(),
        sampleLines: demoReq.sampleLines,
        ...(demoReq.schedule ? { schedule: demoReq.schedule } : {}),
        ...(demoReq.document ? { document: demoReq.document } : {}),
        status: 'requested',
      };
      await deps.repo.saveRequest(initialMeta);

      // Attach initial files
      for (const filename of demoReq.seed.files) {
        const file = getDemoFile(filename);
        await deps.attachFile(createdReq.issueKey, filename, file.bytes, file.mime);
      }

      // Submit through the real check pipeline
      if (
        demoReq.seed.action === 'submit' ||
        demoReq.seed.action === 'accept' ||
        demoReq.seed.action === 'reopen'
      ) {
        await deps.runPipeline({
          issueKey: createdReq.issueKey,
          seq: nextSeq(),
          trigger: 'submit',
        });

        if (demoReq.seed.bounceTwice) {
          await deps.runPipeline({
            issueKey: createdReq.issueKey,
            seq: nextSeq(),
            trigger: 'submit',
          });
        }
      }

      // Accept (or override & accept) through the same snapshot/override model as auditor.ts
      if (demoReq.seed.action === 'accept' || demoReq.seed.action === 'reopen') {
        const [metaAfterSubmit, files, run] = await Promise.all([
          deps.repo.getRequest(createdReq.issueKey),
          deps.repo.listFiles(createdReq.issueKey),
          deps.repo.getLatestRun(createdReq.issueKey),
        ]);

        if (metaAfterSubmit && run) {
          const acceptedAt = now().toISOString();
          const snapshot: Snapshot = {
            runId: run.id,
            seq: run.seq,
            acceptedBy: job.accountId,
            acceptedAt,
            fileHashes: buildActiveFileHashes(files),
            note: 'Demo data',
          };

          if (demoReq.seed.overrideReason && run.overall === 'fail') {
            const failedChecks = run.results
              .filter((r) => r.verdict === 'fail')
              .map((r) => r.check);
            const override: Override = {
              runId: run.id,
              by: job.accountId,
              at: acceptedAt,
              reason: demoReq.seed.overrideReason,
              checks: failedChecks,
            };
            const { reopened: _prevReopened, ...rest } = metaAfterSubmit;
            await deps.repo.saveRequest({
              ...rest,
              status: 'accepted',
              snapshot,
              overrides: [...(metaAfterSubmit.overrides ?? []), override],
              changedAfterSubmit: false,
            });
            await trySetStatus(deps.setStatus, createdReq.issueKey, settingsToSave.statusMap.accepted);
          } else if (run.overall !== 'fail') {
            const { reopened: _prevReopened, ...rest } = metaAfterSubmit;
            await deps.repo.saveRequest({
              ...rest,
              status: 'accepted',
              snapshot,
              changedAfterSubmit: false,
            });
            await trySetStatus(deps.setStatus, createdReq.issueKey, settingsToSave.statusMap.accepted);
          }
        }
      }

      // Reopen by uploading extra file(s) and running upload trigger through the real pipeline
      if (demoReq.seed.action === 'reopen' && demoReq.seed.extraFiles?.length) {
        for (const extraName of demoReq.seed.extraFiles) {
          const extra = getDemoFile(extraName);
          await deps.attachFile(createdReq.issueKey, extraName, extra.bytes, extra.mime);
        }
        await deps.runPipeline({
          issueKey: createdReq.issueKey,
          seq: nextSeq(),
          trigger: 'upload',
        });
      }

      // Verify actual status against planned target — NEVER force a state
      const finalMeta = await deps.repo.getRequest(createdReq.issueKey);
      if (demoReq.seed.target === 'changed_after_acceptance') {
        if (!finalMeta || finalMeta.status !== 'ready_review' || !finalMeta.reopened) {
          const actual = finalMeta
            ? `${finalMeta.status}${finalMeta.reopened ? ' (reopened)' : ''}`
            : 'missing';
          problems.push(`${demoReq.ref}: expected changed_after_acceptance, got ${actual}`);
        }
      } else {
        const expectedStatus: VouchStatus =
          demoReq.seed.target === 'requested_overdue' ? 'requested' : demoReq.seed.target;
        if (!finalMeta || finalMeta.status !== expectedStatus) {
          problems.push(
            `${demoReq.ref}: expected ${expectedStatus}, got ${finalMeta?.status ?? 'missing'}`
          );
        }
      }

      created += 1;
      await writeProgress('running', demoReq.ref);
    }

    return await writeProgress('done');
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    problems.push(message);
    return await writeProgress('failed');
  }
}

const defaultRepoSlice = {
  getSettings,
  saveSettings,
  listRequests,
  getRequest,
  saveRequest,
  listFiles,
  getLatestRun,
};

const demoQueue = new Queue<DemoLoadJob>({ key: QUEUE_KEY });

export async function getSetup(): Promise<SetupData> {
  return getSetupWithDeps(defaultRepoSlice);
}

export async function saveSetup(input: SetupInput): Promise<SetupData> {
  return saveSetupWithDeps(input, defaultRepoSlice);
}

export async function listAdminServiceProjects(): Promise<{ projects: AdminServiceProject[] }> {
  return listAdminServiceProjectsWithDeps(createRouteRequestJira('asUser'));
}

export async function listProjectRequestTypes(input: {
  serviceDeskId?: string;
  projectKey?: string;
}): Promise<{ requestTypes: ServiceDeskRequestType[] }> {
  return listProjectRequestTypesWithDeps(input, createRouteRequestJira('asUser'));
}

export async function getDemoProgress(projectKey: string): Promise<DemoProgress> {
  return getDemoProgressWithDeps(projectKey, kvs);
}

export async function startDemoLoad(
  accountId: string,
  overrides: Pick<
    SetupInput,
    'projectKey' | 'requestTypeName' | 'entityName' | 'periodStart' | 'periodEnd'
  > = {}
): Promise<DemoProgress> {
  return startDemoLoadWithDeps({
    accountId,
    kvs,
    repo: defaultRepoSlice,
    enqueueDemoLoad: async (job) => {
      await demoQueue.push({
        body: job,
        concurrency: { key: `demo-load:${job.projectKey}`, limit: 1 },
      });
    },
    ...overrides,
  });
}

export async function runDemoLoadJobDefault(job: DemoLoadJob): Promise<DemoProgress> {
  return runDemoLoadJob(job, {
    kvs,
    repo: defaultRepoSlice,
    requestJira: createRouteRequestJira('asApp'),
    attachFile,
    runPipeline: (checkJob) =>
      processJob(checkJob, {
        repo: {
          getSettings,
          getRequest,
          getLatestRun,
          saveRequest,
          listFiles,
          saveFile,
          savePages,
          loadPages,
          savePagesByHash,
          loadPagesByHash,
          saveRun,
        },
        listAttachments,
        downloadAttachment,
        setStatus,
        postCustomerComment,
      }),
    setStatus,
  });
}
