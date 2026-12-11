import { parseAmount, parseDate } from './parse';
import type { DateOrder, RequestKind } from './types';

export type ProposalState = 'proposed' | 'confirmed' | 'rejected';

export interface ProposedFields {
  // sample
  docNumber?: string;
  date?: string;
  amount?: number;
  line?: string;
  // schedule
  role?: 'schedule' | 'report';
  total?: number;
  asAt?: string;
  runDate?: string;
  reportName?: string;
  // document
  entityName?: string;
  accountRef?: string;
  periodStart?: string;
  periodEnd?: string;
}

export interface Proposal {
  id: string;
  issueKey: string;
  fileId: string;
  fileName: string;
  sha256: string;
  fields: ProposedFields;
  askedBy: string;
  at: string;
  state: ProposalState;
  decidedBy?: string;
  decidedAt?: string;
}

const ALLOWED_KEYS: Record<RequestKind, readonly (keyof ProposedFields)[]> = {
  sample: ['docNumber', 'date', 'amount', 'line'],
  schedule: ['role', 'total', 'asAt', 'runDate', 'reportName'],
  document: ['entityName', 'accountRef', 'periodStart', 'periodEnd'],
};

const EXAMPLE_BY_KIND: Record<RequestKind, string> = {
  sample: '{"docNumber":"INV-001","date":"2026-12-31","amount":"1250.00"}',
  schedule: '{"role":"schedule","total":"12500.00","asAt":"2026-12-31"}',
  document: '{"entityName":"Acme Ltd","periodStart":"2026-01-01","periodEnd":"2026-12-31"}',
};

const AMOUNT_KEYS = new Set<keyof ProposedFields>(['amount', 'total']);
const DATE_KEYS = new Set<keyof ProposedFields>(['date', 'asAt', 'runDate', 'periodStart', 'periodEnd']);

function formatRawValue(value: unknown): string {
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return JSON.stringify(value);
}

export function validateProposal(
  kind: RequestKind,
  raw: string,
  dateOrder: DateOrder = 'DMY'
): { fields: ProposedFields } | { error: string } {
  const jsonObjectError = {
    error: `fields must be a JSON object, for example ${EXAMPLE_BY_KIND[kind]}.`,
  };

  if (typeof raw !== 'string' || !raw.trim()) {
    return jsonObjectError;
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return jsonObjectError;
  }

  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    return jsonObjectError;
  }

  const entries = Object.entries(parsed as Record<string, unknown>);
  if (entries.length === 0) {
    return jsonObjectError;
  }

  const allowed = ALLOWED_KEYS[kind];
  const allowedSet = new Set<string>(allowed);
  const fields: ProposedFields = {};

  for (const [k, v] of entries) {
    if (!allowedSet.has(k)) {
      return {
        error: `Unknown field ${k}. Allowed for ${kind} requests: ${allowed.join(', ')}.`,
      };
    }

    const key = k as keyof ProposedFields;

    if (AMOUNT_KEYS.has(key)) {
      let amountMinor: number | null = null;
      if (typeof v === 'string') {
        amountMinor = parseAmount(v);
      } else if (typeof v === 'number' && Number.isFinite(v)) {
        amountMinor = parseAmount(String(v));
      }
      if (amountMinor === null) {
        return { error: `Couldn't read ${k} = ${formatRawValue(v)} as an amount.` };
      }
      if (key === 'amount') {
        fields.amount = amountMinor;
      } else {
        fields.total = amountMinor;
      }
      continue;
    }

    if (DATE_KEYS.has(key)) {
      const parsedDate = typeof v === 'string' ? parseDate(v, dateOrder) : null;
      if (!parsedDate) {
        return { error: `Couldn't read ${k} = ${formatRawValue(v)} as a date.` };
      }
      if (key === 'date') fields.date = parsedDate.iso;
      else if (key === 'asAt') fields.asAt = parsedDate.iso;
      else if (key === 'runDate') fields.runDate = parsedDate.iso;
      else if (key === 'periodStart') fields.periodStart = parsedDate.iso;
      else if (key === 'periodEnd') fields.periodEnd = parsedDate.iso;
      continue;
    }

    if (key === 'role') {
      const normalized = typeof v === 'string' ? v.trim().toLowerCase() : '';
      if (normalized !== 'schedule' && normalized !== 'report') {
        return {
          error: `Invalid role = ${formatRawValue(v)}. Allowed values are schedule or report.`,
        };
      }
      fields.role = normalized;
      continue;
    }

    if (typeof v !== 'string' || !v.trim()) {
      return { error: `${k} must be a non-empty string.` };
    }
    const trimmed = v.trim();
    if (key === 'docNumber') fields.docNumber = trimmed;
    else if (key === 'line') fields.line = trimmed;
    else if (key === 'reportName') fields.reportName = trimmed;
    else if (key === 'entityName') fields.entityName = trimmed;
    else if (key === 'accountRef') fields.accountRef = trimmed;
  }

  return { fields };
}
