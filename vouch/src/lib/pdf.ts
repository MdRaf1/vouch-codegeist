import { getDocument } from 'unpdf/pdfjs';

const MIN_READABLE_TOKENS = 3;
const HAS_ALNUM = /[\p{L}\p{N}]/u;
const SCANNER_WATERMARK_RE =
  /\b(?:scanned\s+(?:by|with)|camscanner|adobe\s+scan)\b/gi;
const PAGE_MARKER_RE = /\bpage\s+\d+\s*(?:of|\/)\s*\d+\b/gi;

export async function extractPdfPages(bytes: Uint8Array): Promise<string[]> {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const loadingTask = getDocument({
    data: copy,
    useSystemFonts: true,
  });
  const pdf = await loadingTask.promise;
  try {
    const pages: string[] = [];
    for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber += 1) {
      const page = await pdf.getPage(pageNumber);
      const content = await page.getTextContent();
      const text = content.items
        .filter((item): item is Extract<typeof item, { str: string }> => 'str' in item)
        .map((item) => item.str + (item.hasEOL ? '\n' : ''))
        .join('');
      pages.push(text);
    }
    return pages;
  } finally {
    await loadingTask.destroy();
  }
}

export function looksScanned(pageText: string): boolean {
  const cleaned = pageText
    .replace(SCANNER_WATERMARK_RE, ' ')
    .replace(PAGE_MARKER_RE, ' ')
    .trim();
  if (!cleaned) {
    return true;
  }
  const tokens = cleaned.split(/\s+/);
  let meaningful = 0;
  for (const token of tokens) {
    if (token.length >= 2 && HAS_ALNUM.test(token)) {
      meaningful += 1;
      if (meaningful >= MIN_READABLE_TOKENS) {
        return false;
      }
    }
  }
  return true;
}
