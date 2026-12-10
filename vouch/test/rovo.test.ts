import { expect, test } from 'vitest';
import { handleGetRequestSummary, type RovoActionDeps } from '../src/rovo/actions';
import type { SpikeResult } from '../src/lib/store';

test('returns file and page counts when calling user can view the issue', async () => {
  const stored: SpikeResult = {
    issueKey: 'VCH-2',
    checkedAt: '2026-12-10T06:13:28.000Z',
    files: [
      { id: '1', name: 'invoice.pdf', pages: 2, scanned: false },
      { id: '2', name: 'scan.pdf', pages: 1, scanned: true },
    ],
  };

  let requestedKey: string | undefined;
  const deps: RovoActionDeps = {
    requestJiraAsUser: async (issueKey) => {
      requestedKey = issueKey;
      return { status: 200 };
    },
    loadResult: async (issueKey) => (issueKey === 'VCH-2' ? stored : undefined),
  };

  const out = await handleGetRequestSummary({ issueKey: ' VCH-2 ' }, deps);

  expect(requestedKey).toBe('VCH-2');
  expect(out).toEqual({ issueKey: 'VCH-2', files: 2, pages: 3 });
  expect(Object.keys(out).sort()).toEqual(['files', 'issueKey', 'pages']);
});

test('returns zero counts when calling user can view the issue but nothing is stored yet', async () => {
  const deps: RovoActionDeps = {
    requestJiraAsUser: async () => ({ status: 200 }),
    loadResult: async () => undefined,
  };

  const out = await handleGetRequestSummary({ issueKey: 'VCH-9' }, deps);

  expect(out).toEqual({ issueKey: 'VCH-9', files: 0, pages: 0 });
});

test('negative check: returns error without touching storage when user has no access (404/403)', async () => {
  for (const status of [403, 404]) {
    let storageTouched = false;
    const deps: RovoActionDeps = {
      requestJiraAsUser: async () => ({ status }),
      loadResult: async () => {
        storageTouched = true;
        return {
          issueKey: 'SECRET-1',
          checkedAt: '2026-12-10T06:13:28.000Z',
          files: [{ id: '1', name: 'secret.pdf', pages: 5, scanned: false }],
        };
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
    loadResult: async () => {
      storageCalled = true;
      return undefined;
    },
  };

  expect(await handleGetRequestSummary({}, deps)).toEqual({ error: 'not found or no access' });
  expect(await handleGetRequestSummary({ issueKey: '   ' }, deps)).toEqual({
    error: 'not found or no access',
  });
  expect(jiraCalled).toBe(false);
  expect(storageCalled).toBe(false);
});
