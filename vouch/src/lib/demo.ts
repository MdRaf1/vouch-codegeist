import api, { route } from '@forge/api';
import { DEMO_ENGAGEMENT } from '../demo/demoData';
import { formatDisplayDate } from '../domain/messages';
import type { DateOrder, RequestMeta, Settings, VouchStatus } from '../domain/types';
import {
  getSettings,
  listRequests,
  saveRequest,
  saveSettings,
  type VouchRepo,
} from '../store/repo';

export const DEFAULT_PROJECT_KEY = 'VCH';
export const DEFAULT_REQUEST_TYPE_NAME = 'Questions for finance';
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

export interface LoadDemoEngagementResult {
  created: string[];
  skipped: string[];
}

export interface LoadDemoEngagementDeps {
  accountId: string;
  repo: Pick<VouchRepo, 'getSettings' | 'saveSettings' | 'listRequests' | 'saveRequest'>;
  requestJira: (path: string, init?: DemoRequestInit) => Promise<DemoJiraResponse>;
  projectKey?: string;
  requestTypeName?: string;
  entityName?: string;
  periodStart?: string;
  periodEnd?: string;
  now?: () => Date;
}

type ServiceDeskList = {
  values?: Array<{ id?: string; projectKey?: string }>;
};

type RequestTypeList = {
  values?: Array<{ id?: string; name?: string }>;
};

type RequestTypeFieldList = {
  requestTypeFields?: Array<{ fieldId?: string; name?: string; required?: boolean }>;
};

type CreatedRequestResponse = {
  issueKey?: string;
  _links?: { web?: string };
};

function nonEmpty(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

function formatDatePlusDays(base: Date, days: number): string {
  const target = new Date(base.getTime() + days * 24 * 60 * 60 * 1000);
  return target.toISOString().slice(0, 10);
}

function createAsUserRequestJira(): (
  path: string,
  init?: DemoRequestInit
) => Promise<DemoJiraResponse> {
  return (path, init) => {
    if (path === '/rest/servicedeskapi/servicedesk') {
      return api.asUser().requestJira(route`/rest/servicedeskapi/servicedesk`, init);
    }
    if (path === '/rest/servicedeskapi/request') {
      return api.asUser().requestJira(route`/rest/servicedeskapi/request`, init);
    }
    const fieldMatch =
      /^\/rest\/servicedeskapi\/servicedesk\/([^/]+)\/requesttype\/([^/]+)\/field$/.exec(path);
    if (fieldMatch) {
      const [, serviceDeskId, requestTypeId] = fieldMatch;
      return api
        .asUser()
        .requestJira(
          route`/rest/servicedeskapi/servicedesk/${serviceDeskId}/requesttype/${requestTypeId}/field`,
          init
        );
    }
    const typeMatch = /^\/rest\/servicedeskapi\/servicedesk\/([^/]+)\/requesttype$/.exec(path);
    if (typeMatch) {
      const serviceDeskId = typeMatch[1];
      return api
        .asUser()
        .requestJira(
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
): Promise<{ serviceDeskId: string; requestTypeId: string }> {
  const desksRes = await requestJira('/rest/servicedeskapi/servicedesk');
  if (!desksRes.ok) {
    throw new Error(`Failed to list service desks (${desksRes.status}): ${await desksRes.text()}`);
  }
  const desksData = (await desksRes.json()) as ServiceDeskList;
  const desk = (desksData.values ?? []).find((d) => d.projectKey === projectKey);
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
  const reqType = (typesData.values ?? []).find((t) => t.name === requestTypeName);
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
  const unsupportedRequired = (fieldsData.requestTypeFields ?? [])
    .filter((f) => f.required === true && !ALLOWED_REQUIRED_FIELDS.has(f.fieldId ?? ''))
    .map((f) => (f.name && f.name.trim() ? f.name.trim() : f.fieldId ?? 'unknown'));

  if (unsupportedRequired.length > 0) {
    throw new Error(
      `Demo request type needs fields Vouch can't fill: ${unsupportedRequired.join(', ')}`
    );
  }

  return {
    serviceDeskId: String(desk.id),
    requestTypeId: String(reqType.id),
  };
}

async function postServiceDeskRequest(
  serviceDeskId: string,
  requestTypeId: string,
  summary: string,
  description: string,
  dueDate: string,
  accountId: string,
  requestJira: (path: string, init?: DemoRequestInit) => Promise<DemoJiraResponse>
): Promise<DemoRequestResult> {
  const createRes = await requestJira('/rest/servicedeskapi/request', {
    method: 'POST',
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      serviceDeskId,
      requestTypeId,
      requestFieldValues: {
        summary,
        description,
        duedate: dueDate,
      },
      raiseOnBehalfOf: accountId,
    }),
  });
  if (!createRes.ok) {
    throw new Error(
      `Failed to create demo request (${createRes.status}): ${await createRes.text()}`
    );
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

  const projectKey = deps.projectKey ?? DEFAULT_PROJECT_KEY;
  const requestTypeName = deps.requestTypeName ?? DEFAULT_REQUEST_TYPE_NAME;
  const now = deps.now ?? (() => new Date());

  const { serviceDeskId, requestTypeId } = await resolveServiceDeskAndRequestType(
    projectKey,
    requestTypeName,
    deps.requestJira
  );

  return postServiceDeskRequest(
    serviceDeskId,
    requestTypeId,
    summary,
    description,
    formatDatePlusDays(now(), DUE_DATE_OFFSET_DAYS),
    deps.accountId,
    deps.requestJira
  );
}

export async function getSetupWithDeps(
  repo: Pick<VouchRepo, 'getSettings'>
): Promise<SetupData> {
  const saved = await repo.getSettings();
  return {
    projectKey: nonEmpty(saved?.projectKey) ?? DEFAULT_PROJECT_KEY,
    requestTypeName: DEFAULT_REQUEST_TYPE_NAME,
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
  const nextSettings: Settings = {
    projectKey: nonEmpty(input.projectKey) ?? current.projectKey,
    serviceDeskId: input.serviceDeskId ?? current.serviceDeskId,
    requestTypeId: input.requestTypeId ?? current.requestTypeId,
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
    requestTypeName: nonEmpty(input.requestTypeName) ?? current.requestTypeName,
  };
}

export async function loadDemoEngagementWithDeps(
  deps: LoadDemoEngagementDeps
): Promise<LoadDemoEngagementResult> {
  const savedSettings = await deps.repo.getSettings();
  const projectKey =
    nonEmpty(deps.projectKey) ?? nonEmpty(savedSettings?.projectKey) ?? DEFAULT_PROJECT_KEY;
  const requestTypeName = nonEmpty(deps.requestTypeName) ?? DEFAULT_REQUEST_TYPE_NAME;
  const entityName =
    nonEmpty(deps.entityName) ?? nonEmpty(savedSettings?.entityName) ?? DEMO_ENGAGEMENT.entityName;
  const periodStart =
    nonEmpty(deps.periodStart) ??
    nonEmpty(savedSettings?.periodStart) ??
    DEMO_ENGAGEMENT.periodStart;
  const periodEnd =
    nonEmpty(deps.periodEnd) ?? nonEmpty(savedSettings?.periodEnd) ?? DEMO_ENGAGEMENT.periodEnd;
  const now = deps.now ?? (() => new Date());

  const existingRequests = await deps.repo.listRequests();
  const existingRefs = new Set(existingRequests.map((r) => r.ref));

  const skipped: string[] = [];
  const toCreate = DEMO_ENGAGEMENT.requests.filter((demoReq) => {
    if (existingRefs.has(demoReq.ref)) {
      skipped.push(demoReq.ref);
      return false;
    }
    return true;
  });

  let serviceDeskId = savedSettings?.serviceDeskId ?? '';
  let requestTypeId = savedSettings?.requestTypeId ?? '';
  const created: string[] = [];

  if (toCreate.length > 0) {
    if (!deps.accountId) {
      throw new Error('Missing calling user accountId for raiseOnBehalfOf');
    }

    const resolved = await resolveServiceDeskAndRequestType(
      projectKey,
      requestTypeName,
      deps.requestJira
    );
    serviceDeskId = resolved.serviceDeskId;
    requestTypeId = resolved.requestTypeId;

    const dueDate = formatDatePlusDays(now(), DUE_DATE_OFFSET_DAYS);

    for (const demoReq of toCreate) {
      const summary = `${demoReq.ref} — ${demoReq.title}`;
      const periodLabel = `${formatDisplayDate(periodStart)} to ${formatDisplayDate(periodEnd)}`;
      const description =
        demoReq.kind === 'sample'
          ? `Audit request ${demoReq.ref} (${demoReq.area}) for ${entityName} (${periodLabel}). ` +
            `Please attach supporting PDF documents for the ${demoReq.sampleLines.length} requested sample items.`
          : demoReq.kind === 'schedule'
            ? `Audit request ${demoReq.ref} (${demoReq.area}) for ${entityName} (${periodLabel}). ` +
              `Please attach the schedule and system report as at ${formatDisplayDate(demoReq.schedule?.asAt ?? periodEnd)}.`
            : `Audit request ${demoReq.ref} (${demoReq.area}) for ${entityName} (${periodLabel}). ` +
              `Please attach the supporting statement covering ${formatDisplayDate(demoReq.document?.periodStart ?? periodStart)} to ${formatDisplayDate(demoReq.document?.periodEnd ?? periodEnd)}.`;

      const createdReq = await postServiceDeskRequest(
        serviceDeskId,
        requestTypeId,
        summary,
        description,
        dueDate,
        deps.accountId,
        deps.requestJira
      );

      const meta: RequestMeta = {
        issueKey: createdReq.issueKey,
        ref: demoReq.ref,
        area: demoReq.area,
        kind: demoReq.kind,
        title: demoReq.title,
        sampleLines: demoReq.sampleLines,
        ...(demoReq.schedule ? { schedule: demoReq.schedule } : {}),
        ...(demoReq.document ? { document: demoReq.document } : {}),
        status: 'requested',
      };
      await deps.repo.saveRequest(meta);
      created.push(createdReq.issueKey);
    }
  }

  const settingsToSave: Settings = {
    projectKey,
    serviceDeskId,
    requestTypeId,
    entityName,
    periodStart,
    periodEnd,
    currency: DEFAULT_CURRENCY,
    amountToleranceMinor: DEFAULT_AMOUNT_TOLERANCE_MINOR,
    dateOrder: DEFAULT_DATE_ORDER,
    statusMap: {
      ...DEFAULT_STATUS_MAP,
      ...(savedSettings?.statusMap ?? {}),
    },
  };
  await deps.repo.saveSettings(settingsToSave);

  return { created, skipped };
}

const defaultRepoSlice: Pick<
  VouchRepo,
  'getSettings' | 'saveSettings' | 'listRequests' | 'saveRequest'
> = {
  getSettings,
  saveSettings,
  listRequests,
  saveRequest,
};

export async function getSetup(): Promise<SetupData> {
  return getSetupWithDeps(defaultRepoSlice);
}

export async function saveSetup(input: SetupInput): Promise<SetupData> {
  return saveSetupWithDeps(input, defaultRepoSlice);
}

export async function loadDemoEngagement(
  accountId: string,
  overrides: Pick<
    SetupInput,
    'projectKey' | 'requestTypeName' | 'entityName' | 'periodStart' | 'periodEnd'
  > = {}
): Promise<LoadDemoEngagementResult> {
  return loadDemoEngagementWithDeps({
    accountId,
    repo: defaultRepoSlice,
    requestJira: createAsUserRequestJira(),
    ...overrides,
  });
}
