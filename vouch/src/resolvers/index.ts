import Resolver from '@forge/resolver';
import { extractPdfPages } from '../lib/pdf';
import { loadResult } from '../lib/store';
import { FIXTURE_INVOICE_BASE64 } from '../spike/fixtureInvoice';

const resolver = new Resolver();

resolver.define('parseFixture', async () => {
  const bytes = new Uint8Array(Buffer.from(FIXTURE_INVOICE_BASE64, 'base64'));
  const pages = await extractPdfPages(bytes);
  return { pages: pages.length };
});

resolver.define('getSpikeResult', async (req) => {
  const issueKey = req.context?.extension?.request?.key as string | undefined;
  if (!issueKey) {
    return null;
  }
  const result = await loadResult(issueKey);
  return result ?? null;
});

export const handler = resolver.getDefinitions();
