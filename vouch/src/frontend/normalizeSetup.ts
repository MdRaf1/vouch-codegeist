export interface SetupFormState {
  projectKey: string;
  requestTypeName: string;
  entityName: string;
  periodStart: string;
  periodEnd: string;
}

export interface NormalizedLoadDemoResult {
  created: string[];
  skipped: string[];
  error?: string;
}

const DEFAULT_SETUP_FORM: SetupFormState = {
  projectKey: 'VCH',
  requestTypeName: 'Questions for finance',
  entityName: 'Acme Trading Ltd',
  periodStart: '2026-01-01',
  periodEnd: '2026-12-31',
};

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
    entityName: nonEmptyString(record.entityName, DEFAULT_SETUP_FORM.entityName),
    periodStart: nonEmptyString(record.periodStart, DEFAULT_SETUP_FORM.periodStart),
    periodEnd: nonEmptyString(record.periodEnd, DEFAULT_SETUP_FORM.periodEnd),
  };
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
