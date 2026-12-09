export type FileKind = 'pdf' | 'sheet' | 'skip';

const MAX_FILE_BYTES = 10 * 1024 * 1024;

const SHEET_MIME_TYPES = new Set([
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.ms-excel',
  'text/csv',
]);

export function classifyFile(name: string, mimeType: string, sizeBytes: number): FileKind {
  if (sizeBytes > MAX_FILE_BYTES) {
    return 'skip';
  }

  const lowerName = name.toLowerCase();
  const lowerMime = mimeType.toLowerCase();

  if (lowerMime === 'application/pdf' || lowerName.endsWith('.pdf')) {
    return 'pdf';
  }

  if (
    SHEET_MIME_TYPES.has(lowerMime) ||
    lowerName.endsWith('.xlsx') ||
    lowerName.endsWith('.xls') ||
    lowerName.endsWith('.csv')
  ) {
    return 'sheet';
  }

  return 'skip';
}
