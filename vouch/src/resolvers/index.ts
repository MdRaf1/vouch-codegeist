import Resolver from '@forge/resolver';
import { extractPdfPages } from '../lib/pdf';
import { loadResult, type SpikeResult } from '../lib/store';
import { FIXTURE_INVOICE_BASE64 } from '../spike/fixtureInvoice';

const resolver = new Resolver();

resolver.define('parseFixture', async () => {
  const bytes = new Uint8Array(Buffer.from(FIXTURE_INVOICE_BASE64, 'base64'));
  const pages = await extractPdfPages(bytes);
  return { pages: pages.length };
});

export async function getSpikeResult(
  req: { context?: { extension?: { request?: { key?: unknown } } } },
  load: (issueKey: string) => Promise<SpikeResult | undefined> = loadResult
): Promise<SpikeResult | null> {
  const issueKey = req.context?.extension?.request?.key;
  if (typeof issueKey !== 'string' || !issueKey) {
    return null;
  }
  const result = await load(issueKey);
  return result ?? null;
}

resolver.define('getSpikeResult', (req) => getSpikeResult(req));

export const handler = resolver.getDefinitions();
