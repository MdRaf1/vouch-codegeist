import { expect, test } from 'vitest';
import {
  createDemoRequestWithDeps,
  getSetupWithDeps,
  saveSetupWithDeps,
  type DemoRequestDeps,
} from '../src/lib/demo';
import {
  extractFormDateValue,
  extractFormTextValue,
  normalizeAdminServiceProjects,
  normalizeDemoProgress,
  normalizeLoadDemoResult,
  normalizeProjectRequestTypes,
  normalizeSetup,
  pickDefaultRequestType,
  resolveInitialProjectKey,
} from '../src/frontend/normalizeSetup';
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

test('createDemoRequest inspects fields, sends duedate = today + 7 days when supported, and returns issueKey + portalUrl', async () => {
  const calls: Array<{ path: string; method: string; body?: unknown }> = [];

  const deps: DemoRequestDeps = {
    accountId: 'acc-judge-123',
    projectKey: 'FIN',
    requestTypeName: 'Questions for finance',
    now: () => new Date('2026-12-10T12:00:00.000Z'),
    requestJira: async (path, init) => {
      const method = init?.method ?? 'GET';
      const parsedBody = init?.body ? JSON.parse(init.body) : undefined;
      calls.push({ path, method, body: parsedBody });

      if (path === '/rest/servicedeskapi/servicedesk' && method === 'GET') {
        return jsonResponse({
          values: [
            { id: '1', projectKey: 'ITS' },
            { id: '42', projectKey: 'FIN' },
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
            issueKey: 'FIN-7',
            _links: {
              web: 'https://example.atlassian.net/servicedesk/customer/portal/42/FIN-7',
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
    issueKey: 'FIN-7',
    portalUrl: 'https://example.atlassian.net/servicedesk/customer/portal/42/FIN-7',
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

test('createDemoRequest omits duedate when request type does not expose duedate (team-managed Ask a question)', async () => {
  const postedBodies: unknown[] = [];

  const deps: DemoRequestDeps = {
    accountId: 'acc-judge-123',
    projectKey: 'VAD',
    requestTypeName: 'Ask a question',
    now: () => new Date('2026-12-10T12:00:00.000Z'),
    requestJira: async (path, init) => {
      const method = init?.method ?? 'GET';
      if (path === '/rest/servicedeskapi/servicedesk') {
        return jsonResponse({ values: [{ id: '9', projectKey: 'VAD' }] });
      }
      if (path === '/rest/servicedeskapi/servicedesk/9/requesttype') {
        return jsonResponse({
          values: [
            { id: '30', name: 'Ask a question' },
            { id: '31', name: 'Emailed request' },
            { id: '32', name: 'Submit a request or incident' },
          ],
        });
      }
      if (path === '/rest/servicedeskapi/servicedesk/9/requesttype/30/field') {
        return jsonResponse({
          canRaiseOnBehalfOf: true,
          requestTypeFields: [
            { fieldId: 'summary', name: 'What is your question?', required: true },
            { fieldId: 'description', name: 'Details', required: false },
          ],
        });
      }
      if (path === '/rest/servicedeskapi/request' && method === 'POST') {
        const parsed = JSON.parse(init?.body ?? '{}') as {
          requestFieldValues?: Record<string, unknown>;
        };
        postedBodies.push(parsed);
        if (parsed.requestFieldValues && 'duedate' in parsed.requestFieldValues) {
          return jsonResponse(
            { errorMessage: "The field 'duedate' is not valid for this request type" },
            400
          );
        }
        return jsonResponse(
          {
            issueKey: 'VAD-1',
            _links: { web: 'https://vouch-judge-test.atlassian.net/servicedesk/customer/portal/9/VAD-1' },
          },
          201
        );
      }
      throw new Error(`Unexpected request: ${method} ${path}`);
    },
  };

  const result = await createDemoRequestWithDeps('PBC-001', 'Desc', deps);
  expect(result.issueKey).toBe('VAD-1');
  expect(postedBodies).toEqual([
    {
      serviceDeskId: '9',
      requestTypeId: '30',
      requestFieldValues: {
        summary: 'PBC-001',
        description: 'Desc',
      },
      raiseOnBehalfOf: 'acc-judge-123',
    },
  ]);
});

test('createDemoRequest omits raiseOnBehalfOf when canRaiseOnBehalfOf is false and retries if rejected', async () => {
  const postedBodies: unknown[] = [];

  const depsCanFalse: DemoRequestDeps = {
    accountId: 'acc-judge-123',
    projectKey: 'VAD',
    requestTypeName: 'Ask a question',
    requestJira: async (path, init) => {
      const method = init?.method ?? 'GET';
      if (path === '/rest/servicedeskapi/servicedesk') {
        return jsonResponse({ values: [{ id: '9', projectKey: 'VAD' }] });
      }
      if (path === '/rest/servicedeskapi/servicedesk/9/requesttype') {
        return jsonResponse({ values: [{ id: '30', name: 'Ask a question' }] });
      }
      if (path === '/rest/servicedeskapi/servicedesk/9/requesttype/30/field') {
        return jsonResponse({
          canRaiseOnBehalfOf: false,
          requestTypeFields: [{ fieldId: 'summary', name: 'Summary', required: true }],
        });
      }
      if (path === '/rest/servicedeskapi/request' && method === 'POST') {
        postedBodies.push(JSON.parse(init?.body ?? '{}'));
        return jsonResponse(
          { issueKey: 'VAD-2', _links: { web: 'https://example.atlassian.net/portal/9/VAD-2' } },
          201
        );
      }
      throw new Error(`Unexpected request: ${method} ${path}`);
    },
  };

  await createDemoRequestWithDeps('PBC-002', 'Desc', depsCanFalse);
  expect(postedBodies).toEqual([
    {
      serviceDeskId: '9',
      requestTypeId: '30',
      requestFieldValues: { summary: 'PBC-002' },
    },
  ]);

  // Also test fallback retry when POST returns 403 mentioning raiseOnBehalfOf
  const retryBodies: unknown[] = [];
  const depsReject: DemoRequestDeps = {
    accountId: 'acc-judge-123',
    projectKey: 'VAD',
    requestTypeName: 'Ask a question',
    requestJira: async (path, init) => {
      const method = init?.method ?? 'GET';
      if (path === '/rest/servicedeskapi/servicedesk') {
        return jsonResponse({ values: [{ id: '9', projectKey: 'VAD' }] });
      }
      if (path === '/rest/servicedeskapi/servicedesk/9/requesttype') {
        return jsonResponse({ values: [{ id: '30', name: 'Ask a question' }] });
      }
      if (path === '/rest/servicedeskapi/servicedesk/9/requesttype/30/field') {
        return jsonResponse({
          requestTypeFields: [
            { fieldId: 'summary', name: 'Summary', required: true },
            { fieldId: 'description', name: 'Description', required: false },
          ],
        });
      }
      if (path === '/rest/servicedeskapi/request' && method === 'POST') {
        const parsed = JSON.parse(init?.body ?? '{}') as Record<string, unknown>;
        retryBodies.push(parsed);
        if (parsed.raiseOnBehalfOf) {
          return jsonResponse(
            { errorMessage: 'User does not have permission to use raiseOnBehalfOf' },
            403
          );
        }
        return jsonResponse(
          { issueKey: 'VAD-3', _links: { web: 'https://example.atlassian.net/portal/9/VAD-3' } },
          201
        );
      }
      throw new Error(`Unexpected request: ${method} ${path}`);
    },
  };

  const retryResult = await createDemoRequestWithDeps('PBC-003', 'Desc', depsReject);
  expect(retryResult.issueKey).toBe('VAD-3');
  expect(retryBodies).toHaveLength(2);
  expect(retryBodies[0]).toHaveProperty('raiseOnBehalfOf', 'acc-judge-123');
  expect(retryBodies[1]).not.toHaveProperty('raiseOnBehalfOf');
});

test('createDemoRequest requires explicit projectKey and requestTypeName (no hardcoded site defaults)', async () => {
  const requestJira = async () => {
    throw new Error('Should not call Jira');
  };

  await expect(
    createDemoRequestWithDeps('Test', 'Desc', { accountId: 'acc-1', requestJira })
  ).rejects.toThrow('Choose a JSM project first.');

  await expect(
    createDemoRequestWithDeps('Test', 'Desc', {
      accountId: 'acc-1',
      projectKey: 'VAD',
      requestJira,
    })
  ).rejects.toThrow('Choose a request type first.');
});

test('createDemoRequest throws and does not POST when unsupported required fields exist', async () => {
  let posted = false;

  const deps: DemoRequestDeps = {
    accountId: 'acc-judge-123',
    projectKey: 'FIN',
    requestTypeName: 'Questions for finance',
    requestJira: async (path, init) => {
      const method = init?.method ?? 'GET';
      if (path === '/rest/servicedeskapi/servicedesk' && method === 'GET') {
        return jsonResponse({ values: [{ id: '42', projectKey: 'FIN' }] });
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
        return jsonResponse({ issueKey: 'FIN-99', _links: { web: 'https://example.com' } }, 201);
      }
      throw new Error(`Unexpected request: ${method} ${path}`);
    },
  };

  await expect(createDemoRequestWithDeps('Test', 'Desc', deps)).rejects.toThrow(
    "Demo request type needs fields Vouch can't fill: Cost center, Approver"
  );
  expect(posted).toBe(false);
});

test('createDemoRequest throws when service desk is not found', async () => {
  const deps: DemoRequestDeps = {
    accountId: 'acc-judge-123',
    projectKey: 'VAD',
    requestTypeName: 'Ask a question',
    requestJira: async () => jsonResponse({ values: [{ id: '1', projectKey: 'ITS' }] }),
  };

  await expect(createDemoRequestWithDeps('Test', 'Desc', deps)).rejects.toThrow(/VAD/);
});

test('createDemoRequest throws when request type is not found', async () => {
  const deps: DemoRequestDeps = {
    accountId: 'acc-judge-123',
    projectKey: 'VAD',
    requestTypeName: 'Ask a question',
    requestJira: async (path) => {
      if (path === '/rest/servicedeskapi/servicedesk') {
        return jsonResponse({ values: [{ id: '42', projectKey: 'VAD' }] });
      }
      return jsonResponse({ values: [{ id: '100', name: 'Other' }] });
    },
  };

  await expect(createDemoRequestWithDeps('Test', 'Desc', deps)).rejects.toThrow(/Ask a question/);
});

test('getSetup and saveSetup return empty projectKey/requestTypeName when unsaved and persist updates', async () => {
  const repo = createRepo(makeMemoryKvs());

  const initial = await getSetupWithDeps(repo);
  expect(initial).toEqual({
    projectKey: '',
    requestTypeName: '',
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

  // Saving without a projectKey when unsaved fails cleanly
  await expect(saveSetupWithDeps({ entityName: 'Beta Holdings Ltd' }, repo)).rejects.toThrow(
    'Choose a JSM project first.'
  );

  const updated = await saveSetupWithDeps(
    {
      projectKey: 'AUD',
      requestTypeName: 'Audit inquiry',
      serviceDeskId: '7',
      requestTypeId: '55',
      entityName: 'Beta Holdings Ltd',
      periodStart: '2025-07-01',
      periodEnd: '2026-06-30',
    },
    repo
  );

  expect(updated.projectKey).toBe('AUD');
  expect(updated.requestTypeName).toBe('Audit inquiry');
  expect(updated.serviceDeskId).toBe('7');
  expect(updated.requestTypeId).toBe('55');
  expect(updated.entityName).toBe('Beta Holdings Ltd');
  expect(updated.periodStart).toBe('2025-07-01');
  expect(updated.periodEnd).toBe('2026-06-30');
  expect(updated.currency).toBe('BDT');
  expect(updated.dateOrder).toBe('DMY');
  expect(updated.amountToleranceMinor).toBe(100);

  const reloaded = await getSetupWithDeps(repo);
  expect(reloaded.projectKey).toBe('AUD');
  expect(reloaded.requestTypeName).toBe('Audit inquiry');
  expect(reloaded.serviceDeskId).toBe('7');
  expect(reloaded.requestTypeId).toBe('55');
  expect(reloaded.entityName).toBe('Beta Holdings Ltd');
  expect(reloaded.periodStart).toBe('2025-07-01');
  expect(reloaded.periodEnd).toBe('2026-06-30');

  // Changing projectKey without explicit desk/type IDs clears stale IDs from the previous project
  const switched = await saveSetupWithDeps({ projectKey: 'VAD' }, repo);
  expect(switched.projectKey).toBe('VAD');
  expect(switched.serviceDeskId).toBe('');
  expect(switched.requestTypeId).toBe('');
  expect(switched.requestTypeName).toBe('');
});

test('normalizeSetup, request-type helpers, and form value extractors handle fresh and saved sites safely', () => {
  expect(normalizeSetup(null)).toEqual({
    projectKey: '',
    requestTypeName: '',
    serviceDeskId: '',
    requestTypeId: '',
    entityName: 'Acme Trading Ltd',
    periodStart: '2026-01-01',
    periodEnd: '2026-12-31',
  });
  expect(
    normalizeSetup({
      body: {
        projectKey: 'ACME',
        serviceDeskId: '12',
        requestTypeId: '99',
        entityName: 'Custom Co',
      },
    })
  ).toEqual({
    projectKey: 'ACME',
    requestTypeName: '',
    serviceDeskId: '12',
    requestTypeId: '99',
    entityName: 'Custom Co',
    periodStart: '2026-01-01',
    periodEnd: '2026-12-31',
  });

  // Project preselection: saved wins (e.g. ACME on one-atlas-zlxa); unsaved picks first admin project
  const adminProjects = [
    { projectKey: 'VAD', projectName: 'Vouch Audit Demo', serviceDeskId: '9' },
    { projectKey: 'ACME', projectName: 'Acme Audit', serviceDeskId: '12' },
  ];
  expect(resolveInitialProjectKey('', adminProjects)).toBe('VAD');
  expect(resolveInitialProjectKey('ACME', adminProjects)).toBe('ACME');
  expect(resolveInitialProjectKey('', [])).toBe('');

  // Request type picking: saved name -> saved id -> /question/i -> first -> null
  const teamManagedTypes = [
    { id: '1', name: 'Emailed request' },
    { id: '2', name: 'Ask a question' },
    { id: '3', name: 'Submit a request or incident' },
  ];
  expect(pickDefaultRequestType(teamManagedTypes)).toEqual({ id: '2', name: 'Ask a question' });
  expect(
    pickDefaultRequestType(teamManagedTypes, { requestTypeId: '3' })
  ).toEqual({ id: '3', name: 'Submit a request or incident' });
  expect(
    pickDefaultRequestType(teamManagedTypes, { requestTypeName: 'emailed request' })
  ).toEqual({ id: '1', name: 'Emailed request' });
  expect(
    pickDefaultRequestType([
      { id: '10', name: 'General inquiry' },
      { id: '11', name: 'Incident' },
    ])
  ).toEqual({ id: '10', name: 'General inquiry' });
  expect(pickDefaultRequestType([])).toBeNull();

  // normalizeProjectRequestTypes
  expect(
    normalizeProjectRequestTypes({
      body: {
        requestTypes: [
          { id: '2', name: 'Ask a question' },
          { id: '', name: 'Broken' },
        ],
      },
    })
  ).toEqual({ requestTypes: [{ id: '2', name: 'Ask a question' }] });
  expect(normalizeProjectRequestTypes({ body: { requestTypes: [], error: 'Forbidden' } })).toEqual({
    requestTypes: [],
    error: 'Forbidden',
  });

  // Form value extractors handle plain strings, ISO timestamps, and raw input events
  expect(extractFormTextValue('  Acme Trading Ltd  ')).toBe('Acme Trading Ltd');
  expect(extractFormTextValue({ target: { value: '  Custom Entity ' } })).toBe('Custom Entity');
  expect(extractFormDateValue('2026-01-01')).toBe('2026-01-01');
  expect(extractFormDateValue('2026-12-31T00:00:00.000Z')).toBe('2026-12-31');

  expect(normalizeDemoProgress(null)).toEqual({
    state: 'idle',
    created: 0,
    total: 36,
    problems: [],
  });
  expect(
    normalizeDemoProgress({
      body: { state: 'running', created: 10, total: 36, current: 'PBC-011', problems: ['warn'] },
    })
  ).toEqual({
    state: 'running',
    created: 10,
    total: 36,
    current: 'PBC-011',
    problems: ['warn'],
  });
  expect(normalizeDemoProgress({ body: { error: 'Not allowed' } })).toEqual({
    state: 'idle',
    created: 0,
    total: 36,
    problems: [],
    error: 'Not allowed',
  });

  expect(
    normalizeAdminServiceProjects({
      body: {
        projects: [
          { projectKey: 'VAD', projectName: 'Vouch Audit Demo', serviceDeskId: '9' },
          { projectKey: '', projectName: 'Invalid' },
        ],
      },
    })
  ).toEqual([{ projectKey: 'VAD', projectName: 'Vouch Audit Demo', serviceDeskId: '9' }]);

  expect(normalizeLoadDemoResult(undefined)).toEqual({ created: [], skipped: [] });
  expect(normalizeLoadDemoResult({ body: { created: ['VAD-1', 42], skipped: ['PBC-001'] } })).toEqual({
    created: ['VAD-1'],
    skipped: ['PBC-001'],
  });
  expect(normalizeLoadDemoResult({ body: { error: 'Service desk not found' } })).toEqual({
    created: [],
    skipped: [],
    error: 'Service desk not found',
  });
});
