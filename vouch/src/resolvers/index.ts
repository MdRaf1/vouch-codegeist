import Resolver from '@forge/resolver';
import { extractPdfPages } from '../lib/pdf';
import { FIXTURE_INVOICE_BASE64 } from '../spike/fixtureInvoice';

const resolver = new Resolver();

resolver.define('parseFixture', async () => {
  const bytes = new Uint8Array(Buffer.from(FIXTURE_INVOICE_BASE64, 'base64'));
  const pages = await extractPdfPages(bytes);
  return { pages: pages.length };
});

export const handler = resolver.getDefinitions();
