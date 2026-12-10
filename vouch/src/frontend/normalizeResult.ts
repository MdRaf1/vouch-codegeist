import type { SpikeResult } from '../lib/store';

export function normalizeResult(raw: unknown): SpikeResult | null {
  const candidate =
    raw && typeof raw === 'object' && 'body' in raw
      ? (raw as { body?: unknown }).body
      : raw;

  if (!candidate || typeof candidate !== 'object') {
    return null;
  }

  const record = candidate as Partial<SpikeResult>;
  if (!Array.isArray(record.files)) {
    return null;
  }

  return candidate as SpikeResult;
}
