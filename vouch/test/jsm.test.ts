import { expect, test } from 'vitest';
import { createJsmClient, type JiraFetch, type JiraResponse } from '../src/lib/jsm';

function makeResponse(
  status: number,
  body: unknown,
  headers: Record<string, string> = {}
): JiraResponse {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: {
      get(name: string) {
        return headers[name.toLowerCase()] ?? null;
      },
    },
    async json() {
      return body;
    },
    async text() {
      return typeof body === 'string' ? body : JSON.stringify(body);
    },
    async arrayBuffer() {
      if (body instanceof Uint8Array) {
        return body.buffer.slice(body.byteOffset, body.byteOffset + body.byteLength) as ArrayBuffer;
      }
      return new Uint8Array().buffer;
    },
  };
}

test('downloads attachment bytes via redirect=false as primary call', async () => {
  const calls: { path: string; redirect?: string }[] = [];
  const expected = new Uint8Array([37, 80, 68, 70]);
  const fetchJira: JiraFetch = async (path, init) => {
    calls.push({ path, redirect: init?.redirect });
    return makeResponse(200, expected);
  };

  const client = createJsmClient(fetchJira);
  const bytes = await client.downloadAttachment('555');

  expect(Array.from(bytes)).toEqual([37, 80, 68, 70]);
  expect(calls).toEqual([{ path: '/rest/api/3/attachment/content/555?redirect=false', redirect: undefined }]);
});

test('falls back to follow-redirect download when redirect=false fails', async () => {
  const calls: { path: string; redirect?: string }[] = [];
  const expected = new Uint8Array([37, 80, 68, 70]);
  const fetchJira: JiraFetch = async (path, init) => {
    calls.push({ path, redirect: init?.redirect });
    if (calls.length === 1) {
      return makeResponse(400, 'redirect=false unsupported');
    }
    return makeResponse(200, expected);
  };

  const client = createJsmClient(fetchJira);
  const bytes = await client.downloadAttachment('555');

  expect(Array.from(bytes)).toEqual([37, 80, 68, 70]);
  expect(calls).toEqual([
    { path: '/rest/api/3/attachment/content/555?redirect=false', redirect: undefined },
    { path: '/rest/api/3/attachment/content/555', redirect: 'follow' },
  ]);
});

test('posts public comment via servicedesk route and property route', async () => {
  const requests: { path: string; body: unknown }[] = [];
  const fetchJira: JiraFetch = async (path, init) => {
    requests.push({ path, body: init?.body ? JSON.parse(init.body) : undefined });
    return makeResponse(201, { id: '99' });
  };

  const client = createJsmClient(fetchJira);
  const r1 = await client.postCustomerComment('VCH-1', 'Hello client', 'servicedesk');
  const r2 = await client.postCustomerComment('VCH-1', 'Hello client', 'property');

  expect(r1).toEqual({ ok: true, status: 201 });
  expect(r2).toEqual({ ok: true, status: 201 });
  expect(requests[0]).toEqual({
    path: '/rest/servicedeskapi/request/VCH-1/comment',
    body: { body: 'Hello client', public: true },
  });
  expect(requests[1].path).toBe('/rest/api/3/issue/VCH-1/comment');
  expect(requests[1].body).toMatchObject({
    body: {
      type: 'doc',
      version: 1,
      content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Hello client' }] }],
    },
    properties: [{ key: 'sd.public.comment', value: { internal: false } }],
  });
});

test('setStatus transitions to matching target status name', async () => {
  const requests: { path: string; method?: string; body?: unknown }[] = [];
  const fetchJira: JiraFetch = async (path, init) => {
    requests.push({
      path,
      method: init?.method,
      body: init?.body ? JSON.parse(init.body) : undefined,
    });
    if (!init?.method || init.method === 'GET') {
      return makeResponse(200, {
        transitions: [
          { id: '81', name: 'Start', to: { name: 'In Progress' } },
          { id: '91', name: 'In review', to: { name: 'Pending' } },
        ],
      });
    }
    return makeResponse(204, '');
  };

  const client = createJsmClient(fetchJira);
  await client.setStatus('VCH-2', 'Pending');

  expect(requests).toEqual([
    { path: '/rest/api/3/issue/VCH-2/transitions', method: undefined, body: undefined },
    {
      path: '/rest/api/3/issue/VCH-2/transitions',
      method: 'POST',
      body: { transition: { id: '91' } },
    },
  ]);
});

test('setStatus does not throw when no transition matches target status', async () => {
  const requests: { path: string; method?: string }[] = [];
  const fetchJira: JiraFetch = async (path, init) => {
    requests.push({ path, method: init?.method });
    return makeResponse(200, {
      transitions: [{ id: '81', name: 'Start', to: { name: 'In Progress' } }],
    });
  };

  const client = createJsmClient(fetchJira);
  await expect(client.setStatus('VCH-2', 'Pending')).resolves.toBeUndefined();
  expect(requests).toEqual([{ path: '/rest/api/3/issue/VCH-2/transitions', method: undefined }]);
});
