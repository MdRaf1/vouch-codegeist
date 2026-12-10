import { expect, test } from 'vitest';
import { createDemoRequestWithDeps, type DemoRequestDeps } from '../src/lib/demo';

function jsonResponse(body: unknown, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
    text: async () => JSON.stringify(body),
  };
}

test('createDemoRequest looks up VCH service desk and Questions for finance type, then POSTs request', async () => {
  const calls: Array<{ path: string; method: string; body?: unknown }> = [];

  const deps: DemoRequestDeps = {
    accountId: 'acc-judge-123',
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
      path: '/rest/servicedeskapi/request',
      method: 'POST',
      body: {
        serviceDeskId: '42',
        requestTypeId: '205',
        requestFieldValues: {
          summary: 'Q4 Invoice Evidence',
          description: 'Please upload the Q4 invoice PDF.',
        },
        raiseOnBehalfOf: 'acc-judge-123',
      },
    },
  ]);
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
