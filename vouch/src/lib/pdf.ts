import { getDocument } from 'unpdf/pdfjs';

const MIN_READABLE_TOKENS = 30;
const HAS_ALNUM = /[\p{L}\p{N}]/u;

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
  const tokens = pageText.trim().split(/\s+/);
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
