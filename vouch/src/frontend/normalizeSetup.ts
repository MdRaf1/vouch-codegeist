import {
  pickDefaultRequestType,
  type PreferredRequestType,
  type ServiceDeskRequestType,
} from '../domain/requestTypes';
import type { AdminServiceProject, DemoProgress, DemoProgressState } from '../lib/demo';

export { pickDefaultRequestType, type PreferredRequestType, type ServiceDeskRequestType };

export interface SetupFormState {
  projectKey: string;
  requestTypeName: string;
  serviceDeskId: string;
  requestTypeId: string;
  entityName: string;
  periodStart: string;
  periodEnd: string;
}

export interface NormalizedLoadDemoResult {
  created: string[];
  skipped: string[];
  error?: string;
}

export interface NormalizedDemoProgress extends DemoProgress {
  error?: string;
}

export interface NormalizedProjectRequestTypes {
  requestTypes: ServiceDeskRequestType[];
  error?: string;
}

const DEFAULT_SETUP_FORM: SetupFormState = {
  projectKey: '',
  requestTypeName: '',
  serviceDeskId: '',
  requestTypeId: '',
  entityName: 'Acme Trading Ltd',
  periodStart: '2026-01-01',
  periodEnd: '2026-12-31',
};

const VALID_STATES: ReadonlySet<string> = new Set(['idle', 'running', 'done', 'failed']);

function unwrapBody(raw: unknown): unknown {
  return raw && typeof raw === 'object' && 'body' in raw
    ? (raw as { body?: unknown }).body
    : raw;
}

function nonEmptyString(value: unknown, fallback: string): string {
  return typeof value === 'string' && value.trim() ? value.trim() : fallback;
}

export function normalizeSetup(raw: unknown): SetupFormState {
  const candidate = unwrapBody(raw);
  if (!candidate || typeof candidate !== 'object') {
    return { ...DEFAULT_SETUP_FORM };
  }
  const record = candidate as Record<string, unknown>;
  return {
    projectKey: nonEmptyString(record.projectKey, DEFAULT_SETUP_FORM.projectKey),
    requestTypeName: nonEmptyString(record.requestTypeName, DEFAULT_SETUP_FORM.requestTypeName),
    serviceDeskId: nonEmptyString(record.serviceDeskId, DEFAULT_SETUP_FORM.serviceDeskId),
    requestTypeId: nonEmptyString(record.requestTypeId, DEFAULT_SETUP_FORM.requestTypeId),
    entityName: nonEmptyString(record.entityName, DEFAULT_SETUP_FORM.entityName),
    periodStart: nonEmptyString(record.periodStart, DEFAULT_SETUP_FORM.periodStart),
    periodEnd: nonEmptyString(record.periodEnd, DEFAULT_SETUP_FORM.periodEnd),
  };
}

export function resolveInitialProjectKey(
  savedProjectKey: string,
  projects: readonly AdminServiceProject[]
): string {
  const trimmedSaved = savedProjectKey.trim();
  if (trimmedSaved) {
    return trimmedSaved;
  }
  return projects[0]?.projectKey ?? '';
}

export function extractFormTextValue(raw: unknown): string {
  if (typeof raw === 'string') {
    return raw.trim();
  }
  if (raw && typeof raw === 'object' && 'target' in raw) {
    const target = (raw as { target?: unknown }).target;
    if (target && typeof target === 'object' && 'value' in target) {
      const value = (target as { value?: unknown }).value;
      if (typeof value === 'string') {
        return value.trim();
      }
    }
  }
  return '';
}

export function extractFormDateValue(raw: unknown): string {
  const text = extractFormTextValue(raw);
  const isoMatch = /^(\d{4}-\d{2}-\d{2})/.exec(text);
  return isoMatch ? isoMatch[1] : text;
}

export function normalizeLoadDemoResult(raw: unknown): NormalizedLoadDemoResult {
  const candidate = unwrapBody(raw);
  if (!candidate || typeof candidate !== 'object') {
    return { created: [], skipped: [] };
  }
  const record = candidate as Record<string, unknown>;
  const error =
    typeof record.error === 'string' && record.error.trim() ? record.error.trim() : undefined;
  const created = Array.isArray(record.created)
    ? record.created.filter((item): item is string => typeof item === 'string')
    : [];
  const skipped = Array.isArray(record.skipped)
    ? record.skipped.filter((item): item is string => typeof item === 'string')
    : [];

  return error ? { created, skipped, error } : { created, skipped };
}

export function normalizeDemoProgress(raw: unknown): NormalizedDemoProgress {
  const candidate = unwrapBody(raw);
  if (!candidate || typeof candidate !== 'object') {
    return { state: 'idle', created: 0, total: 36, problems: [] };
  }
  const record = candidate as Record<string, unknown>;
  const error =
    typeof record.error === 'string' && record.error.trim() ? record.error.trim() : undefined;
  const state: DemoProgressState =
    typeof record.state === 'string' && VALID_STATES.has(record.state)
      ? (record.state as DemoProgressState)
      : 'idle';
  const created =
    typeof record.created === 'number' && Number.isFinite(record.created) ? record.created : 0;
  const total =
    typeof record.total === 'number' && Number.isFinite(record.total) ? record.total : 36;
  const current =
    typeof record.current === 'string' && record.current.trim() ? record.current.trim() : undefined;
  const problems = Array.isArray(record.problems)
    ? record.problems.filter((p): p is string => typeof p === 'string' && p.trim().length > 0)
    : [];

  return {
    state,
    created,
    total,
    ...(current ? { current } : {}),
    problems,
    ...(error ? { error } : {}),
  };
}

export function normalizeAdminServiceProjects(raw: unknown): AdminServiceProject[] {
  const candidate = unwrapBody(raw);
  if (!candidate || typeof candidate !== 'object') {
    return [];
  }
  const record = candidate as Record<string, unknown>;
  if (!Array.isArray(record.projects)) {
    return [];
  }
  return record.projects
    .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
    .map((item) => ({
      projectKey: typeof item.projectKey === 'string' ? item.projectKey.trim() : '',
      projectName: typeof item.projectName === 'string' ? item.projectName.trim() : '',
      serviceDeskId: typeof item.serviceDeskId === 'string' ? item.serviceDeskId.trim() : '',
    }))
    .filter((p) => p.projectKey.length > 0);
}

export function normalizeProjectRequestTypes(raw: unknown): NormalizedProjectRequestTypes {
  const candidate = unwrapBody(raw);
  if (!candidate || typeof candidate !== 'object') {
    return { requestTypes: [], error: 'Invalid response while loading request types' };
  }
  const record = candidate as Record<string, unknown>;
  const error =
    typeof record.error === 'string' && record.error.trim() ? record.error.trim() : undefined;
  const requestTypes = Array.isArray(record.requestTypes)
    ? record.requestTypes
        .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
        .map((item) => ({
          id: typeof item.id === 'string' ? item.id.trim() : '',
          name: typeof item.name === 'string' ? item.name.trim() : '',
        }))
        .filter((t) => t.id.length > 0 && t.name.length > 0)
    : [];

  return error ? { requestTypes, error } : { requestTypes };
}
