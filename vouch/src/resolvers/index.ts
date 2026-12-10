import Resolver from '@forge/resolver';
import { createDemoRequest } from '../lib/demo';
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

resolver.define('createDemoRequest', async (req) => {
  const accountId = typeof req.context?.accountId === 'string' ? req.context.accountId : '';
  const summary =
    typeof req.payload?.summary === 'string' && req.payload.summary.trim()
      ? req.payload.summary.trim()
      : 'Vouch demo audit request';
  const description =
    typeof req.payload?.description === 'string' && req.payload.description.trim()
      ? req.payload.description.trim()
      : 'Demo request created from Vouch setup. Reply with a PDF attachment to run Vouch check.';
  try {
    return await createDemoRequest(summary, description, accountId);
  } catch (err: unknown) {
    return { error: err instanceof Error ? err.message : String(err) };
  }
});

export const handler = resolver.getDefinitions();
