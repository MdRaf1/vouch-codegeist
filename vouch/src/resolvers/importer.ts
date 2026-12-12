import api, { route } from '@forge/api';
import {
  parseRequestList,
  type ImportError,
  type ImportLine,
  type ImportRow,
} from '../domain/importParse';
import { formatDisplayDate } from '../domain/messages';
import type { RequestKind, RequestMeta, SampleLine, Settings } from '../domain/types';
import { pickDefaultRequestType } from '../domain/requestTypes';
import { DEFAULT_DATE_ORDER } from '../lib/demo';
import type { RouteRequester } from '../lib/jsm';
import { getSettings, listRequests, saveRequest } from '../store/repo';

export interface ImporterRequest {
  context?: {
    accountId?: unknown;
    extension?: {
      project?: {
        key?: unknown;
      };
    };
  };
  payload?: unknown;
}

export interface ImporterErrorResult {
  error: string;
}

export interface PreviewRequestRow {
  ref: string;
  area: string;
  kind: RequestKind;
  title: string;
  dueDate?: string;
  owner?: string;
  lineCount: number;
  alreadyExists: boolean;
}

export interface PreviewImportResult {
  requests: PreviewRequestRow[];
  totalLines: number;
  errors: ImportError[];
}

export interface RunImportResult {
  created: string[];
  skipped: string[];
  errors: ImportError[];
}

export interface CreateImportRequestInput {
  projectKey: string;
  serviceDeskId: string;
  requestTypeId: string;
  summary: string;
  description: string;
  dueDate?: string;
  accountId: string;
}

export interface ImporterDeps {
  canImport: (projectKey: string) => Promise<boolean>;
  getSettings: () => Promise<Settings | null>;
  listRequests: () => Promise<RequestMeta[]>;
  saveRequest: (meta: RequestMeta) => Promise<void>;
  createRequest: (input: CreateImportRequestInput) => Promise<{ issueKey: string }>;
}

export async function canImport(
  projectKey: string,
  requestJiraAsUser: RouteRequester = (target, init) => api.asUser().requestJira(target, init)
): Promise<boolean> {
  const key = projectKey.trim();
  if (!key) {
    return false;
  }
  try {
    const res = await requestJiraAsUser(
      route`/rest/api/3/mypermissions?projectKey=${key}&permissions=CREATE_ISSUES,TRANSITION_ISSUES`
    );
    if (!res.ok) {
      return false;
    }
    const data = (await res.json()) as {
      permissions?: {
        CREATE_ISSUES?: { havePermission?: unknown };
        TRANSITION_ISSUES?: { havePermission?: unknown };
      };
    };
    return Boolean(
      data?.permissions?.CREATE_ISSUES?.havePermission &&
        data?.permissions?.TRANSITION_ISSUES?.havePermission
    );
  } catch {
    return false;
  }
}

function readProjectKey(req: ImporterRequest): string | null {
  const key = req.context?.extension?.project?.key;
  return typeof key === 'string' && key.trim() ? key.trim() : null;
}

function readAccountId(req: ImporterRequest): string {
  const accountId = req.context?.accountId;
  return typeof accountId === 'string' && accountId.trim() ? accountId.trim() : '';
}

function readText(payload: unknown): string {
  if (!payload || typeof payload !== 'object') {
    return '';
  }
  const value = (payload as Record<string, unknown>).text;
  return typeof value === 'string' ? value : '';
}

function buildDescription(row: ImportRow, lineCount: number, settings: Settings): string {
  const areaPart = row.area ? ` (${row.area})` : '';
  const header = `Audit request ${row.ref}${areaPart} for ${settings.entityName} (${formatDisplayDate(settings.periodStart)} to ${formatDisplayDate(settings.periodEnd)}).`;
  if (row.kind === 'sample') {
    return `${header} Please attach supporting PDF documents for the ${lineCount} requested sample items.`;
  }
  if (row.kind === 'schedule') {
    const asAt = row.schedule?.asAt || settings.periodEnd;
    return `${header} Please attach the schedule and system report as at ${formatDisplayDate(asAt)}.`;
  }
  const start = row.document?.periodStart || settings.periodStart;
  const end = row.document?.periodEnd || settings.periodEnd;
  return `${header} Please attach the supporting statement covering ${formatDisplayDate(start)} to ${formatDisplayDate(end)}.`;
}

async function resolveServiceDeskIds(
  projectKey: string,
  serviceDeskId: string,
  requestTypeId: string
): Promise<{ serviceDeskId: string; requestTypeId: string }> {
  if (serviceDeskId && requestTypeId) {
    return { serviceDeskId, requestTypeId };
  }
  const desksRes = await api.asUser().requestJira(route`/rest/servicedeskapi/servicedesk?limit=50`);
  if (!desksRes.ok) {
    throw new Error(`Failed to list service desks (${desksRes.status}): ${await desksRes.text()}`);
  }
  const desksData = (await desksRes.json()) as {
    values?: Array<{ id?: string; projectKey?: string }>;
  };
  const desk = (desksData.values ?? []).find(
    (d) => d.projectKey?.toUpperCase() === projectKey.toUpperCase()
  );
  if (!desk?.id) {
    throw new Error(`Service desk not found for project ${projectKey}`);
  }
  const resolvedDeskId = String(desk.id);
  const typesRes = await api
    .asUser()
    .requestJira(route`/rest/servicedeskapi/servicedesk/${resolvedDeskId}/requesttype?limit=50`);
  if (!typesRes.ok) {
    throw new Error(
      `Failed to list request types for service desk ${resolvedDeskId} (${typesRes.status}): ${await typesRes.text()}`
    );
  }
  const typesData = (await typesRes.json()) as {
    values?: Array<{ id?: string; name?: string }>;
  };
  const validTypes = (typesData.values ?? [])
    .filter((t): t is { id: string; name: string } => Boolean(t.id && t.name && t.name.trim()))
    .map((t) => ({ id: String(t.id), name: t.name.trim() }));
  const reqType = pickDefaultRequestType(validTypes);
  if (!reqType?.id) {
    throw new Error(`No request type found in service desk ${resolvedDeskId}`);
  }
  return {
    serviceDeskId: resolvedDeskId,
    requestTypeId: String(reqType.id),
  };
}

async function defaultCreateRequest(
  input: CreateImportRequestInput
): Promise<{ issueKey: string }> {
  if (!input.accountId) {
    throw new Error('Missing calling user accountId for raiseOnBehalfOf');
  }
  const { serviceDeskId, requestTypeId } = await resolveServiceDeskIds(
    input.projectKey,
    input.serviceDeskId,
    input.requestTypeId
  );

  let availableFieldIds: Set<string> | null = null;
  try {
    const fieldsRes = await api
      .asUser()
      .requestJira(
        route`/rest/servicedeskapi/servicedesk/${serviceDeskId}/requesttype/${requestTypeId}/field`
      );
    if (fieldsRes.ok) {
      const fieldsData = (await fieldsRes.json()) as {
        requestTypeFields?: Array<{ fieldId?: string }>;
      };
      const ids = (fieldsData.requestTypeFields ?? [])
        .map((f) => f.fieldId?.trim() ?? '')
        .filter((id) => id.length > 0);
      if (ids.length > 0) {
        availableFieldIds = new Set(ids);
      }
    }
  } catch {
    // Best-effort field inspection
  }

  const requestFieldValues: Record<string, string> = {
    summary: input.summary,
  };
  if (!availableFieldIds || availableFieldIds.has('description')) {
    requestFieldValues.description = input.description;
  }
  if (input.dueDate && (!availableFieldIds || availableFieldIds.has('duedate'))) {
    requestFieldValues.duedate = input.dueDate;
  }

  const res = await api.asUser().requestJira(route`/rest/servicedeskapi/request`, {
    method: 'POST',
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      serviceDeskId,
      requestTypeId,
      requestFieldValues,
      raiseOnBehalfOf: input.accountId,
    }),
  });
  if (!res.ok) {
    throw new Error(`Failed to create request (${res.status}): ${await res.text()}`);
  }
  const data = (await res.json()) as { issueKey?: string };
  if (!data.issueKey) {
    throw new Error('Created request response missing issueKey');
  }
  return { issueKey: data.issueKey };
}

export function createImporterHandlers(deps: ImporterDeps) {
  async function authorize(
    req: ImporterRequest,
    settings: Settings | null
  ): Promise<boolean> {
    const contextKey = readProjectKey(req);
    const targetKey = settings?.projectKey?.trim() || null;
    const keys = new Set<string>();
    if (targetKey) keys.add(targetKey);
    if (contextKey) keys.add(contextKey);
    if (keys.size === 0) {
      return false;
    }
    for (const key of keys) {
      const allowed = await deps.canImport(key);
      if (!allowed) {
        return false;
      }
    }
    return true;
  }

  return {
    async previewImport(
      req: ImporterRequest
    ): Promise<PreviewImportResult | ImporterErrorResult> {
      const settings = await deps.getSettings();
      const allowed = await authorize(req, settings);
      if (!allowed) {
        return { error: 'not allowed' };
      }

      const text = readText(req.payload);
      const dateOrder = settings?.dateOrder ?? DEFAULT_DATE_ORDER;
      const parsed = parseRequestList(text, dateOrder);

      const existing = await deps.listRequests();
      const existingRefs = new Set(existing.map((r) => r.ref));

      const lineCountByRef = new Map<string, number>();
      for (const line of parsed.lines) {
        lineCountByRef.set(line.ref, (lineCountByRef.get(line.ref) ?? 0) + 1);
      }

      const requests: PreviewRequestRow[] = parsed.requests.map((row) => ({
        ref: row.ref,
        area: row.area,
        kind: row.kind,
        title: row.title,
        ...(row.dueDate ? { dueDate: row.dueDate } : {}),
        ...(row.owner ? { owner: row.owner } : {}),
        lineCount: lineCountByRef.get(row.ref) ?? 0,
        alreadyExists: existingRefs.has(row.ref),
      }));

      return {
        requests,
        totalLines: parsed.lines.length,
        errors: parsed.errors,
      };
    },

    async runImport(
      req: ImporterRequest
    ): Promise<RunImportResult | ImporterErrorResult> {
      const settings = await deps.getSettings();
      const allowed = await authorize(req, settings);
      if (!allowed) {
        return { error: 'not allowed' };
      }
      if (!settings || !settings.projectKey.trim()) {
        return { error: 'Run Vouch setup first.' };
      }

      const text = readText(req.payload);
      const parsed = parseRequestList(text, settings.dateOrder);
      if (parsed.errors.length > 0) {
        return { created: [], skipped: [], errors: parsed.errors };
      }
      if (parsed.requests.length === 0) {
        return { created: [], skipped: [], errors: [] };
      }

      const existing = await deps.listRequests();
      const existingRefs = new Set(existing.map((r) => r.ref));

      const linesByRef = new Map<string, ImportLine[]>();
      for (const line of parsed.lines) {
        const list = linesByRef.get(line.ref) ?? [];
        list.push(line);
        linesByRef.set(line.ref, list);
      }

      const accountId = readAccountId(req);
      const created: string[] = [];
      const skipped: string[] = [];

      for (const row of parsed.requests) {
        if (existingRefs.has(row.ref)) {
          skipped.push(row.ref);
          continue;
        }

        const rawLines = linesByRef.get(row.ref) ?? [];
        const sampleLines: SampleLine[] = rawLines.map((l) => ({
          id: l.id,
          docNumber: l.docNumber,
          date: l.date,
          amountMinor: l.amountMinor,
          ...(l.counterparty ? { counterparty: l.counterparty } : {}),
        }));

        const summary = `${row.ref} — ${row.title}`;
        const description = buildDescription(row, sampleLines.length, settings);

        const createdReq = await deps.createRequest({
          projectKey: settings.projectKey,
          serviceDeskId: settings.serviceDeskId,
          requestTypeId: settings.requestTypeId,
          summary,
          description,
          ...(row.dueDate ? { dueDate: row.dueDate } : {}),
          accountId,
        });

        const meta: RequestMeta = {
          issueKey: createdReq.issueKey,
          ref: row.ref,
          area: row.area,
          kind: row.kind,
          title: row.title,
          sampleLines,
          status: 'requested',
          ...(row.owner ? { owner: row.owner } : {}),
          ...(row.dueDate ? { dueDate: row.dueDate } : {}),
          ...(row.kind === 'schedule'
            ? {
                schedule: {
                  ...(row.schedule ?? {}),
                  asAt: row.schedule?.asAt || settings.periodEnd,
                },
              }
            : {}),
          ...(row.document
            ? {
                document: {
                  entityName: settings.entityName,
                  ...row.document,
                  periodStart: row.document.periodStart || settings.periodStart,
                  periodEnd: row.document.periodEnd || settings.periodEnd,
                },
              }
            : {}),
        };

        await deps.saveRequest(meta);
        existingRefs.add(row.ref);
        created.push(createdReq.issueKey);
      }

      return { created, skipped, errors: [] };
    },
  };
}

export const defaultImporterHandlers = createImporterHandlers({
  canImport,
  getSettings,
  listRequests,
  saveRequest,
  createRequest: defaultCreateRequest,
});
