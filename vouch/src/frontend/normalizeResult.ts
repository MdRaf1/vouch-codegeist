export type SpikeFileResult = {
  id: string;
  name: string;
  pages: number;
  scanned: boolean;
};

export type SpikeResult = {
  issueKey: string;
  files: SpikeFileResult[];
  checkedAt: string;
};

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
