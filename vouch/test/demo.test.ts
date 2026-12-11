import { expect, test } from 'vitest';
import {
  createDemoRequestWithDeps,
  getSetupWithDeps,
  loadDemoEngagementWithDeps,
  saveSetupWithDeps,
  type DemoRequestDeps,
} from '../src/lib/demo';
import { normalizeLoadDemoResult, normalizeSetup } from '../src/frontend/normalizeSetup';
import { DEMO_ENGAGEMENT } from '../src/demo/demoData';
import { createRepo, type KvsLike } from '../src/store/repo';

function jsonResponse(body: unknown, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
    text: async () => JSON.stringify(body),
  };
}

function makeMemoryKvs(): KvsLike & { data: Map<string, unknown> } {
  const data = new Map<string, unknown>();
  return {
    data,
    async get<T>(key: string): Promise<T | undefined> {
      return data.get(key) as T | undefined;
    },
    async set(key: string, value: unknown): Promise<void> {
      data.set(key, value);
    },
  };
}

test('createDemoRequest inspects fields, sends duedate = today + 7 days, and returns issueKey + portalUrl', async () => {
  const calls: Array<{ path: string; method: string; body?: unknown }> = [];

  const deps: DemoRequestDeps = {
    accountId: 'acc-judge-123',
    now: () => new Date('2026-12-10T12:00:00.000Z'),
    requestJira: async (path, init) => {
      const method = init?.method ?? 'GET';
      const parsedBody = init?.body ? JSON.parse(init.body) : undefined;
      calls.push({ path, method, body: parsedBody });

      if (path === '/rest/servicedeskapi/servicedesk' && method === 'GET') {
        return jsonResponse({
          values: [
            { id: '1', projectKey: 'ITS' },
            { id: '42', projectKey: 'VCH' },
          ],
        });
      }

      if (path === '/rest/servicedeskapi/servicedesk/42/requesttype' && method === 'GET') {
        return jsonResponse({
          values: [
            { id: '100', name: 'General request' },
            { id: '205', name: 'Questions for finance' },
          ],
        });
      }

      if (path === '/rest/servicedeskapi/servicedesk/42/requesttype/205/field' && method === 'GET') {
        return jsonResponse({
          requestTypeFields: [
            { fieldId: 'summary', name: 'Summary', required: true },
            { fieldId: 'description', name: 'Description', required: true },
            { fieldId: 'duedate', name: 'Due date', required: true },
            { fieldId: 'attachment', name: 'Attachment', required: false },
          ],
        });
      }

      if (path === '/rest/servicedeskapi/request' && method === 'POST') {
        return jsonResponse(
          {
            issueKey: 'VCH-7',
            _links: {
              web: 'https://one-atlas-zlxa.atlassian.net/servicedesk/customer/portal/42/VCH-7',
            },
          },
          201
        );
      }

      throw new Error(`Unexpected request: ${method} ${path}`);
    },
  };

  const result = await createDemoRequestWithDeps(
    'Q4 Invoice Evidence',
    'Please upload the Q4 invoice PDF.',
    deps
  );

  expect(result).toEqual({
    issueKey: 'VCH-7',
    portalUrl: 'https://one-atlas-zlxa.atlassian.net/servicedesk/customer/portal/42/VCH-7',
  });

  expect(calls).toEqual([
    { path: '/rest/servicedeskapi/servicedesk', method: 'GET', body: undefined },
    { path: '/rest/servicedeskapi/servicedesk/42/requesttype', method: 'GET', body: undefined },
    {
      path: '/rest/servicedeskapi/servicedesk/42/requesttype/205/field',
      method: 'GET',
      body: undefined,
    },
    {
      path: '/rest/servicedeskapi/request',
      method: 'POST',
      body: {
        serviceDeskId: '42',
        requestTypeId: '205',
        requestFieldValues: {
          summary: 'Q4 Invoice Evidence',
          description: 'Please upload the Q4 invoice PDF.',
          duedate: '2026-12-17',
        },
        raiseOnBehalfOf: 'acc-judge-123',
      },
    },
  ]);
});

test('createDemoRequest throws and does not POST when unsupported required fields exist', async () => {
  let posted = false;

  const deps: DemoRequestDeps = {
    accountId: 'acc-judge-123',
    requestJira: async (path, init) => {
      const method = init?.method ?? 'GET';
      if (path === '/rest/servicedeskapi/servicedesk' && method === 'GET') {
        return jsonResponse({ values: [{ id: '42', projectKey: 'VCH' }] });
      }
      if (path === '/rest/servicedeskapi/servicedesk/42/requesttype' && method === 'GET') {
        return jsonResponse({ values: [{ id: '205', name: 'Questions for finance' }] });
      }
      if (path === '/rest/servicedeskapi/servicedesk/42/requesttype/205/field' && method === 'GET') {
        return jsonResponse({
          requestTypeFields: [
            { fieldId: 'summary', name: 'Summary', required: true },
            { fieldId: 'description', name: 'Description', required: true },
            { fieldId: 'duedate', name: 'Due date', required: true },
            { fieldId: 'customfield_10010', name: 'Cost center', required: true },
            { fieldId: 'customfield_10011', name: 'Approver', required: true },
            { fieldId: 'customfield_10012', name: 'Optional note', required: false },
          ],
        });
      }
      if (path === '/rest/servicedeskapi/request' && method === 'POST') {
        posted = true;
        return jsonResponse({ issueKey: 'VCH-99', _links: { web: 'https://example.com' } }, 201);
      }
      throw new Error(`Unexpected request: ${method} ${path}`);
    },
  };

  await expect(createDemoRequestWithDeps('Test', 'Desc', deps)).rejects.toThrow(
    "Demo request type needs fields Vouch can't fill: Cost center, Approver"
  );
  expect(posted).toBe(false);
});

test('createDemoRequest throws when VCH service desk is not found', async () => {
  const deps: DemoRequestDeps = {
    accountId: 'acc-judge-123',
    requestJira: async () => jsonResponse({ values: [{ id: '1', projectKey: 'ITS' }] }),
  };

  await expect(createDemoRequestWithDeps('Test', 'Desc', deps)).rejects.toThrow(/VCH/);
});

test('createDemoRequest throws when Questions for finance request type is not found', async () => {
  const deps: DemoRequestDeps = {
    accountId: 'acc-judge-123',
    requestJira: async (path) => {
      if (path === '/rest/servicedeskapi/servicedesk') {
        return jsonResponse({ values: [{ id: '42', projectKey: 'VCH' }] });
      }
      return jsonResponse({ values: [{ id: '100', name: 'Other' }] });
    },
  };

  await expect(createDemoRequestWithDeps('Test', 'Desc', deps)).rejects.toThrow(
    /Questions for finance/
  );
});

test('loadDemoEngagement creates 5 requests, saves settings, and is idempotent on second call', async () => {
  const repo = createRepo(makeMemoryKvs());
  let postCount = 0;
  const postBodies: Array<Record<string, unknown>> = [];

  const requestJira: DemoRequestDeps['requestJira'] = async (path, init) => {
    const method = init?.method ?? 'GET';
    if (path === '/rest/servicedeskapi/servicedesk' && method === 'GET') {
      return jsonResponse({ values: [{ id: '42', projectKey: 'VCH' }] });
    }
    if (path === '/rest/servicedeskapi/servicedesk/42/requesttype' && method === 'GET') {
      return jsonResponse({ values: [{ id: '205', name: 'Questions for finance' }] });
    }
    if (path === '/rest/servicedeskapi/servicedesk/42/requesttype/205/field' && method === 'GET') {
      return jsonResponse({
        requestTypeFields: [
          { fieldId: 'summary', name: 'Summary', required: true },
          { fieldId: 'description', name: 'Description', required: true },
          { fieldId: 'duedate', name: 'Due date', required: true },
        ],
      });
    }
    if (path === '/rest/servicedeskapi/request' && method === 'POST') {
      postCount += 1;
      postBodies.push(JSON.parse(init?.body ?? '{}'));
      return jsonResponse(
        {
          issueKey: `VCH-${postCount}`,
          _links: { web: `https://example.atlassian.net/servicedesk/customer/portal/42/VCH-${postCount}` },
        },
        201
      );
    }
    throw new Error(`Unexpected request: ${method} ${path}`);
  };

  const first = await loadDemoEngagementWithDeps({
    accountId: 'acc-judge-123',
    repo,
    requestJira,
    now: () => new Date('2026-12-10T12:00:00.000Z'),
  });

  expect(first).toEqual({
    created: ['VCH-1', 'VCH-2', 'VCH-3', 'VCH-4', 'VCH-5'],
    skipped: [],
  });
  expect(postCount).toBe(5);
  expect(postBodies.every((b) => b.raiseOnBehalfOf === 'acc-judge-123')).toBe(true);

  const storedRequests = await repo.listRequests();
  expect(storedRequests).toHaveLength(5);
  for (let i = 0; i < DEMO_ENGAGEMENT.requests.length; i += 1) {
    const expected = DEMO_ENGAGEMENT.requests[i];
    expect(storedRequests[i]).toEqual({
      issueKey: `VCH-${i + 1}`,
      ref: expected.ref,
      area: expected.area,
      kind: expected.kind,
      title: expected.title,
      sampleLines: expected.sampleLines,
      ...(expected.schedule ? { schedule: expected.schedule } : {}),
      ...(expected.document ? { document: expected.document } : {}),
      status: 'requested',
    });
  }

  expect(storedRequests[3].schedule).toEqual({ asAt: '2026-12-31', tbAmountMinor: 128435000 });
  expect(storedRequests[4].document).toEqual({
    accountRef: '4471',
    periodStart: '2026-12-01',
    periodEnd: '2026-12-31',
    monthly: false,
  });

  const savedSettings = await repo.getSettings();
  expect(savedSettings).toEqual({
    projectKey: 'VCH',
    serviceDeskId: '42',
    requestTypeId: '205',
    entityName: DEMO_ENGAGEMENT.entityName,
    periodStart: DEMO_ENGAGEMENT.periodStart,
    periodEnd: DEMO_ENGAGEMENT.periodEnd,
    currency: 'BDT',
    amountToleranceMinor: 100,
    dateOrder: 'DMY',
    statusMap: {
      submitted: 'Pending',
      ready_review: 'Pending',
      ready_manual: 'Pending',
      needs_changes: 'In Progress',
      accepted: 'Done',
    },
  });

  const second = await loadDemoEngagementWithDeps({
    accountId: 'acc-judge-123',
    repo,
    requestJira,
    now: () => new Date('2026-12-10T12:00:00.000Z'),
  });

  expect(second).toEqual({
    created: [],
    skipped: ['PBC-001', 'PBC-002', 'PBC-003', 'PBC-010', 'PBC-020'],
  });
  expect(postCount).toBe(5);
});

test('getSetup and saveSetup return defaults and persist updates', async () => {
  const repo = createRepo(makeMemoryKvs());

  const initial = await getSetupWithDeps(repo);
  expect(initial).toEqual({
    projectKey: 'VCH',
    requestTypeName: 'Questions for finance',
    serviceDeskId: '',
    requestTypeId: '',
    entityName: DEMO_ENGAGEMENT.entityName,
    periodStart: DEMO_ENGAGEMENT.periodStart,
    periodEnd: DEMO_ENGAGEMENT.periodEnd,
    currency: 'BDT',
    amountToleranceMinor: 100,
    dateOrder: 'DMY',
    statusMap: {
      submitted: 'Pending',
      ready_review: 'Pending',
      ready_manual: 'Pending',
      needs_changes: 'In Progress',
      accepted: 'Done',
    },
  });

  const updated = await saveSetupWithDeps(
    {
      projectKey: 'AUD',
      requestTypeName: 'Audit inquiry',
      entityName: 'Beta Holdings Ltd',
      periodStart: '2025-07-01',
      periodEnd: '2026-06-30',
    },
    repo
  );

  expect(updated.projectKey).toBe('AUD');
  expect(updated.requestTypeName).toBe('Audit inquiry');
  expect(updated.entityName).toBe('Beta Holdings Ltd');
  expect(updated.periodStart).toBe('2025-07-01');
  expect(updated.periodEnd).toBe('2026-06-30');
  expect(updated.currency).toBe('BDT');
  expect(updated.dateOrder).toBe('DMY');
  expect(updated.amountToleranceMinor).toBe(100);

  const reloaded = await getSetupWithDeps(repo);
  expect(reloaded.projectKey).toBe('AUD');
  expect(reloaded.entityName).toBe('Beta Holdings Ltd');
  expect(reloaded.periodStart).toBe('2025-07-01');
  expect(reloaded.periodEnd).toBe('2026-06-30');
});

test('normalizeSetup and normalizeLoadDemoResult handle missing or malformed payloads safely', () => {
  expect(normalizeSetup(null)).toEqual({
    projectKey: 'VCH',
    requestTypeName: 'Questions for finance',
    entityName: 'Acme Trading Ltd',
    periodStart: '2026-01-01',
    periodEnd: '2026-12-31',
  });
  expect(normalizeSetup({ body: { projectKey: 'AUD', entityName: 'Custom Co' } })).toEqual({
    projectKey: 'AUD',
    requestTypeName: 'Questions for finance',
    entityName: 'Custom Co',
    periodStart: '2026-01-01',
    periodEnd: '2026-12-31',
  });

  expect(normalizeLoadDemoResult(undefined)).toEqual({ created: [], skipped: [] });
  expect(normalizeLoadDemoResult({ body: { created: ['VCH-1', 42], skipped: ['PBC-001'] } })).toEqual({
    created: ['VCH-1'],
    skipped: ['PBC-001'],
  });
  expect(normalizeLoadDemoResult({ body: { error: 'Service desk not found' } })).toEqual({
    created: [],
    skipped: [],
    error: 'Service desk not found',
  });
});
