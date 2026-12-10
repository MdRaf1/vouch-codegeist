import Resolver from '@forge/resolver';
import { getSetup, loadDemoEngagement, saveSetup, type SetupInput } from '../lib/demo';
import { extractPdfPages } from '../lib/pdf';
import { loadResult, type SpikeResult } from '../lib/store';
import { FIXTURE_INVOICE_BASE64 } from '../spike/fixtureInvoice';

const resolver = new Resolver();

function readOptionalString(payload: unknown, key: string): string | undefined {
  if (!payload || typeof payload !== 'object') {
    return undefined;
  }
  const value = (payload as Record<string, unknown>)[key];
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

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

resolver.define('getSetup', async () => {
  return getSetup();
});

resolver.define('saveSetup', async (req) => {
  const input: SetupInput = {
    projectKey: readOptionalString(req.payload, 'projectKey'),
    requestTypeName: readOptionalString(req.payload, 'requestTypeName'),
    entityName: readOptionalString(req.payload, 'entityName'),
    periodStart: readOptionalString(req.payload, 'periodStart'),
    periodEnd: readOptionalString(req.payload, 'periodEnd'),
  };
  try {
    return await saveSetup(input);
  } catch (err: unknown) {
    return { error: err instanceof Error ? err.message : String(err) };
  }
});

resolver.define('loadDemoEngagement', async (req) => {
  const accountId = typeof req.context?.accountId === 'string' ? req.context.accountId : '';
  const overrides = {
    projectKey: readOptionalString(req.payload, 'projectKey'),
    requestTypeName: readOptionalString(req.payload, 'requestTypeName'),
    entityName: readOptionalString(req.payload, 'entityName'),
    periodStart: readOptionalString(req.payload, 'periodStart'),
    periodEnd: readOptionalString(req.payload, 'periodEnd'),
  };
  try {
    return await loadDemoEngagement(accountId, overrides);
  } catch (err: unknown) {
    return { error: err instanceof Error ? err.message : String(err) };
  }
});

export const handler = resolver.getDefinitions();
