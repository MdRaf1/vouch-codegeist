import { expect, test } from 'vitest';
import type { FileRecord } from '../src/domain/types';
import { handleGetRequestSummary, type RovoActionDeps } from '../src/rovo/actions';

function makeFile(overrides: Partial<FileRecord>): FileRecord {
  return {
    attachmentId: '1',
    issueKey: 'VCH-2',
    displayName: 'invoice.pdf',
    sha256: 'abc',
    mime: 'application/pdf',
    size: 1000,
    state: 'active',
    uploadedAt: '2026-12-10T06:13:28.000Z',
    parse: {
      pageCount: 2,
      scannedPages: [],
      docs: [],
      parsedAt: '2026-12-10T06:13:28.000Z',
    },
    ...overrides,
  };
}

test('returns active file and page counts when calling user can view the issue', async () => {
  const stored: FileRecord[] = [
    makeFile({ attachmentId: '1', displayName: 'invoice.pdf', parse: { pageCount: 2, scannedPages: [], docs: [], parsedAt: '2026-12-10T06:13:28.000Z' } }),
    makeFile({ attachmentId: '2', displayName: 'scan.pdf', parse: { pageCount: 1, scannedPages: [1], docs: [], parsedAt: '2026-12-10T06:13:28.000Z' } }),
    makeFile({ attachmentId: '3', displayName: 'old.pdf', state: 'withdrawn', parse: { pageCount: 5, scannedPages: [], docs: [], parsedAt: '2026-12-10T06:13:28.000Z' } }),
  ];

  let requestedKey: string | undefined;
  const deps: RovoActionDeps = {
    requestJiraAsUser: async (issueKey) => {
      requestedKey = issueKey;
      return { status: 200 };
    },
    listFiles: async (issueKey) => (issueKey === 'VCH-2' ? stored : []),
  };

  const out = await handleGetRequestSummary({ issueKey: ' VCH-2 ' }, deps);

  expect(requestedKey).toBe('VCH-2');
  expect(out).toEqual({ issueKey: 'VCH-2', files: 2, pages: 3 });
  expect(Object.keys(out).sort()).toEqual(['files', 'issueKey', 'pages']);
});

test('returns zero counts when calling user can view the issue but nothing is stored yet', async () => {
  const deps: RovoActionDeps = {
    requestJiraAsUser: async () => ({ status: 200 }),
    listFiles: async () => [],
  };

  const out = await handleGetRequestSummary({ issueKey: 'VCH-9' }, deps);

  expect(out).toEqual({ issueKey: 'VCH-9', files: 0, pages: 0 });
});

test('negative check: returns error without touching storage when user has no access (404/403)', async () => {
  for (const status of [403, 404]) {
    let storageTouched = false;
    const deps: RovoActionDeps = {
      requestJiraAsUser: async () => ({ status }),
      listFiles: async () => {
        storageTouched = true;
        return [makeFile({ issueKey: 'SECRET-1' })];
      },
    };

    const out = await handleGetRequestSummary({ issueKey: 'SECRET-1' }, deps);

    expect(out).toEqual({ error: 'not found or no access' });
    expect(storageTouched).toBe(false);
  }
});

test('returns error without calling Jira or storage when issueKey is missing or blank', async () => {
  let jiraCalled = false;
  let storageCalled = false;
  const deps: RovoActionDeps = {
    requestJiraAsUser: async () => {
      jiraCalled = true;
      return { status: 200 };
    },
    listFiles: async () => {
      storageCalled = true;
      return [];
    },
  };

  expect(await handleGetRequestSummary({}, deps)).toEqual({ error: 'not found or no access' });
  expect(await handleGetRequestSummary({ issueKey: '   ' }, deps)).toEqual({
    error: 'not found or no access',
  });
  expect(jiraCalled).toBe(false);
  expect(storageCalled).toBe(false);
});
