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

test('posts public comment via servicedesk route and supports asUser option', async () => {
  const appRequests: { path: string; body: unknown }[] = [];
  const userRequests: { path: string; body: unknown }[] = [];
  const fetchApp: JiraFetch = async (path, init) => {
    appRequests.push({ path, body: init?.body ? JSON.parse(init.body) : undefined });
    return makeResponse(201, { id: '99' });
  };
  const fetchUser: JiraFetch = async (path, init) => {
    userRequests.push({ path, body: init?.body ? JSON.parse(init.body) : undefined });
    return makeResponse(201, { id: '100' });
  };

  const client = createJsmClient(fetchApp, fetchUser);
  const r1 = await client.postCustomerComment('VCH-1', 'Hello client');
  const r2 = await client.postCustomerComment('VCH-1', 'Auditor note', { asUser: true });

  expect(r1).toEqual({ ok: true, status: 201 });
  expect(r2).toEqual({ ok: true, status: 201 });
  expect(appRequests).toEqual([
    {
      path: '/rest/servicedeskapi/request/VCH-1/comment',
      body: { body: 'Hello client', public: true },
    },
  ]);
  expect(userRequests).toEqual([
    {
      path: '/rest/servicedeskapi/request/VCH-1/comment',
      body: { body: 'Auditor note', public: true },
    },
  ]);
});

test('setStatus transitions to matching target status name and returns done', async () => {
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
  const result = await client.setStatus('VCH-2', 'Pending');

  expect(result).toBe('done');
  expect(requests).toEqual([
    { path: '/rest/api/3/issue/VCH-2?fields=status', method: undefined, body: undefined },
    { path: '/rest/api/3/issue/VCH-2/transitions', method: undefined, body: undefined },
    {
      path: '/rest/api/3/issue/VCH-2/transitions',
      method: 'POST',
      body: { transition: { id: '91' } },
    },
  ]);
});

test('setStatus returns no-match without throwing when no transition matches target status', async () => {
  const requests: { path: string; method?: string }[] = [];
  const fetchJira: JiraFetch = async (path, init) => {
    requests.push({ path, method: init?.method });
    return makeResponse(200, {
      transitions: [{ id: '81', name: 'Start', to: { name: 'In Progress' } }],
    });
  };

  const client = createJsmClient(fetchJira);
  await expect(client.setStatus('VCH-2', 'Pending')).resolves.toBe('no-match');
  expect(requests).toEqual([
    { path: '/rest/api/3/issue/VCH-2?fields=status', method: undefined },
    { path: '/rest/api/3/issue/VCH-2/transitions', method: undefined },
  ]);
});

test('setStatus transitions Done -> Reopened -> Pending when no direct transition exists', async () => {
  const calls: { path: string; method?: string; body?: unknown }[] = [];
  let stage: 'done' | 'in_progress' = 'done';

  const fetchJira: JiraFetch = async (path, init) => {
    calls.push({
      path,
      method: init?.method,
      body: init?.body ? JSON.parse(init.body) : undefined,
    });
    if (path === '/rest/api/3/issue/VCH-7?fields=status') {
      return makeResponse(200, {
        fields: {
          status: {
            name: 'Done',
            statusCategory: { key: 'done', name: 'Done' },
          },
        },
      });
    }
    if (path === '/rest/api/3/issue/VCH-7/transitions' && (!init?.method || init.method === 'GET')) {
      if (stage === 'done') {
        return makeResponse(200, {
          transitions: [
            { id: '51', name: 'Reopened', to: { name: 'In Progress', statusCategory: { key: 'indeterminate' } } },
          ],
        });
      }
      return makeResponse(200, {
        transitions: [
          { id: '91', name: 'Pending', to: { name: 'Pending' } },
          { id: '92', name: 'Done', to: { name: 'Done' } },
        ],
      });
    }
    if (path === '/rest/api/3/issue/VCH-7/transitions' && init?.method === 'POST') {
      const parsed = JSON.parse(init.body ?? '{}') as { transition?: { id?: string } };
      if (parsed.transition?.id === '51') {
        stage = 'in_progress';
      }
      return makeResponse(204, '');
    }
    return makeResponse(404, 'not found');
  };

  const client = createJsmClient(fetchJira);
  const result = await client.setStatus('VCH-7', 'Pending');

  expect(result).toBe('done');
  expect(calls).toEqual([
    { path: '/rest/api/3/issue/VCH-7?fields=status', method: undefined, body: undefined },
    { path: '/rest/api/3/issue/VCH-7/transitions', method: undefined, body: undefined },
    { path: '/rest/api/3/issue/VCH-7/transitions', method: 'POST', body: { transition: { id: '51' } } },
    { path: '/rest/api/3/issue/VCH-7/transitions', method: undefined, body: undefined },
    { path: '/rest/api/3/issue/VCH-7/transitions', method: 'POST', body: { transition: { id: '91' } } },
  ]);
});

test('setStatus uses first transition out of Done when none matches /reopen/i', async () => {
  let reopened = false;
  const postedIds: string[] = [];

  const fetchJira: JiraFetch = async (path, init) => {
    if (path === '/rest/api/3/issue/VCH-8?fields=status') {
      return makeResponse(200, {
        fields: { status: { name: 'Closed', statusCategory: { key: 'done', name: 'Done' } } },
      });
    }
    if (path === '/rest/api/3/issue/VCH-8/transitions' && (!init?.method || init.method === 'GET')) {
      if (!reopened) {
        return makeResponse(200, {
          transitions: [
            { id: '61', name: 'Back to work', to: { name: 'In Progress' } },
          ],
        });
      }
      return makeResponse(200, {
        transitions: [{ id: '91', name: 'Pending', to: { name: 'Pending' } }],
      });
    }
    if (path === '/rest/api/3/issue/VCH-8/transitions' && init?.method === 'POST') {
      const parsed = JSON.parse(init.body ?? '{}') as { transition?: { id?: string } };
      if (parsed.transition?.id) postedIds.push(parsed.transition.id);
      if (parsed.transition?.id === '61') reopened = true;
      return makeResponse(204, '');
    }
    return makeResponse(404, 'not found');
  };

  const client = createJsmClient(fetchJira);
  await expect(client.setStatus('VCH-8', 'Pending')).resolves.toBe('done');
  expect(postedIds).toEqual(['61', '91']);
});

test('setStatus returns no-match if target is still unreachable after reopening from Done', async () => {
  let reopened = false;

  const fetchJira: JiraFetch = async (path, init) => {
    if (path === '/rest/api/3/issue/VCH-9?fields=status') {
      return makeResponse(200, {
        fields: { status: { name: 'Done', statusCategory: { key: 'done', name: 'Done' } } },
      });
    }
    if (path === '/rest/api/3/issue/VCH-9/transitions' && (!init?.method || init.method === 'GET')) {
      if (!reopened) {
        return makeResponse(200, {
          transitions: [{ id: '51', name: 'Reopened', to: { name: 'In Progress' } }],
        });
      }
      return makeResponse(200, {
        transitions: [{ id: '71', name: 'Waiting', to: { name: 'Waiting' } }],
      });
    }
    if (path === '/rest/api/3/issue/VCH-9/transitions' && init?.method === 'POST') {
      reopened = true;
      return makeResponse(204, '');
    }
    return makeResponse(404, 'not found');
  };

  const client = createJsmClient(fetchJira);
  await expect(client.setStatus('VCH-9', 'Pending')).resolves.toBe('no-match');
});


test('setStatus returns already and makes no transition when issue is already in target status (case-insensitive)', async () => {
  const calls: { path: string; method?: string }[] = [];

  const fetchJira: JiraFetch = async (path, init) => {
    calls.push({ path, method: init?.method });
    if (path === '/rest/api/3/issue/VCH-10?fields=status') {
      return makeResponse(200, {
        fields: {
          status: {
            name: 'Done',
            statusCategory: { key: 'done', name: 'Done' },
          },
        },
      });
    }
    if (path === '/rest/api/3/issue/VCH-10/transitions' && (!init?.method || init.method === 'GET')) {
      return makeResponse(200, {
        transitions: [
          { id: '51', name: 'Reopened', to: { name: 'In Progress', statusCategory: { key: 'indeterminate' } } },
        ],
      });
    }
    return makeResponse(204, '');
  };

  const client = createJsmClient(fetchJira);
  const result = await client.setStatus('VCH-10', 'done');

  expect(result).toBe('already');
  expect(calls.some((c) => c.method === 'POST')).toBe(false);
  expect(calls).toEqual([{ path: '/rest/api/3/issue/VCH-10?fields=status', method: undefined }]);
});

test('setStatus returns already without posting even if a self-transition to target exists', async () => {
  const calls: { path: string; method?: string }[] = [];

  const fetchJira: JiraFetch = async (path, init) => {
    calls.push({ path, method: init?.method });
    if (path === '/rest/api/3/issue/VCH-11?fields=status') {
      return makeResponse(200, {
        fields: {
          status: {
            name: 'Pending',
            statusCategory: { key: 'indeterminate', name: 'In Progress' },
          },
        },
      });
    }
    if (path === '/rest/api/3/issue/VCH-11/transitions' && (!init?.method || init.method === 'GET')) {
      return makeResponse(200, {
        transitions: [{ id: '91', name: 'Pending', to: { name: 'Pending' } }],
      });
    }
    return makeResponse(204, '');
  };

  const client = createJsmClient(fetchJira);
  const result = await client.setStatus('VCH-11', '  PENDING  ');

  expect(result).toBe('already');
  expect(calls.some((c) => c.method === 'POST')).toBe(false);
});

test('setStatus transitions Done directly to Pending on a team-managed all-to-all workflow without Reopened', async () => {
  const postedIds: string[] = [];

  const fetchJira: JiraFetch = async (path, init) => {
    if (path === '/rest/api/3/issue/VAD-9?fields=status') {
      return makeResponse(200, {
        fields: { status: { name: 'Done', statusCategory: { key: 'done', name: 'Done' } } },
      });
    }
    if (path === '/rest/api/3/issue/VAD-9/transitions' && (!init?.method || init.method === 'GET')) {
      return makeResponse(200, {
        transitions: [
          { id: '11', name: 'To Do', to: { name: 'To Do', statusCategory: { key: 'new' } } },
          { id: '21', name: 'In Progress', to: { name: 'In Progress', statusCategory: { key: 'indeterminate' } } },
          { id: '31', name: 'Pending', to: { name: 'Pending', statusCategory: { key: 'indeterminate' } } },
        ],
      });
    }
    if (path === '/rest/api/3/issue/VAD-9/transitions' && init?.method === 'POST') {
      const parsed = JSON.parse(init.body ?? '{}') as { transition?: { id?: string } };
      if (parsed.transition?.id) postedIds.push(parsed.transition.id);
      return makeResponse(204, '');
    }
    return makeResponse(404, 'not found');
  };

  const client = createJsmClient(fetchJira);
  await expect(client.setStatus('VAD-9', 'Pending')).resolves.toBe('done');
  expect(postedIds).toEqual(['31']);
});

test('setStatus degrades safely to no-match and does not transition Done -> Canceled when only done-category transitions exist', async () => {
  const postedIds: string[] = [];

  const fetchJira: JiraFetch = async (path, init) => {
    if (path === '/rest/api/3/issue/VAD-10?fields=status') {
      return makeResponse(200, {
        fields: { status: { name: 'Done', statusCategory: { key: 'done', name: 'Done' } } },
      });
    }
    if (path === '/rest/api/3/issue/VAD-10/transitions' && (!init?.method || init.method === 'GET')) {
      return makeResponse(200, {
        transitions: [
          { id: '99', name: 'Cancel', to: { name: 'Canceled', statusCategory: { key: 'done', name: 'Done' } } },
        ],
      });
    }
    if (path === '/rest/api/3/issue/VAD-10/transitions' && init?.method === 'POST') {
      const parsed = JSON.parse(init.body ?? '{}') as { transition?: { id?: string } };
      if (parsed.transition?.id) postedIds.push(parsed.transition.id);
      return makeResponse(204, '');
    }
    return makeResponse(404, 'not found');
  };

  const client = createJsmClient(fetchJira);
  await expect(client.setStatus('VAD-10', 'Pending')).resolves.toBe('no-match');
  expect(postedIds).toEqual([]);
});

test('setStatus hops To Do -> In progress -> Pending in 2 hops on a team-managed workflow', async () => {
  let current = 'To Do';
  const postedIds: string[] = [];

  const fetchJira: JiraFetch = async (path, init) => {
    if (path === '/rest/api/3/issue/VAD-21?fields=status') {
      return makeResponse(200, {
        fields: { status: { name: current, statusCategory: { key: 'new', name: 'To Do' } } },
      });
    }
    if (path === '/rest/api/3/issue/VAD-21/transitions' && (!init?.method || init.method === 'GET')) {
      if (current === 'To Do') {
        return makeResponse(200, {
          transitions: [
            { id: '21', name: 'In progress', to: { name: 'In progress', statusCategory: { key: 'indeterminate' } } },
          ],
        });
      }
      return makeResponse(200, {
        transitions: [
          { id: '31', name: 'Pending', to: { name: 'Pending', statusCategory: { key: 'indeterminate' } } },
          { id: '41', name: 'Done', to: { name: 'Done', statusCategory: { key: 'done' } } },
        ],
      });
    }
    if (path === '/rest/api/3/issue/VAD-21/transitions' && init?.method === 'POST') {
      const parsed = JSON.parse(init.body ?? '{}') as { transition?: { id?: string } };
      if (parsed.transition?.id) postedIds.push(parsed.transition.id);
      if (parsed.transition?.id === '21') current = 'In progress';
      if (parsed.transition?.id === '31') current = 'Pending';
      return makeResponse(204, '');
    }
    return makeResponse(404, 'not found');
  };

  const client = createJsmClient(fetchJira);
  await expect(client.setStatus('VAD-21', 'Pending')).resolves.toBe('done');
  expect(postedIds).toEqual(['21', '31']);
});

test('setStatus hops To Do -> In progress -> Done in 2 hops on a team-managed workflow', async () => {
  let current = 'To Do';
  const postedIds: string[] = [];

  const fetchJira: JiraFetch = async (path, init) => {
    if (path === '/rest/api/3/issue/VAD-1?fields=status') {
      return makeResponse(200, {
        fields: { status: { name: current, statusCategory: { key: 'new', name: 'To Do' } } },
      });
    }
    if (path === '/rest/api/3/issue/VAD-1/transitions' && (!init?.method || init.method === 'GET')) {
      if (current === 'To Do') {
        return makeResponse(200, {
          transitions: [
            { id: '21', name: 'In progress', to: { name: 'In progress', statusCategory: { key: 'indeterminate' } } },
          ],
        });
      }
      return makeResponse(200, {
        transitions: [
          { id: '41', name: 'Done', to: { name: 'Done', statusCategory: { key: 'done' } } },
        ],
      });
    }
    if (path === '/rest/api/3/issue/VAD-1/transitions' && init?.method === 'POST') {
      const parsed = JSON.parse(init.body ?? '{}') as { transition?: { id?: string } };
      if (parsed.transition?.id) postedIds.push(parsed.transition.id);
      if (parsed.transition?.id === '21') current = 'In progress';
      if (parsed.transition?.id === '41') current = 'Done';
      return makeResponse(204, '');
    }
    return makeResponse(404, 'not found');
  };

  const client = createJsmClient(fetchJira);
  await expect(client.setStatus('VAD-1', 'Done')).resolves.toBe('done');
  expect(postedIds).toEqual(['21', '41']);
});

test('setStatus returns no-match with no stray transition when only a done-category transition exists from In progress', async () => {
  const postedIds: string[] = [];

  const fetchJira: JiraFetch = async (path, init) => {
    if (path === '/rest/api/3/issue/VAD-12?fields=status') {
      return makeResponse(200, {
        fields: {
          status: { name: 'In progress', statusCategory: { key: 'indeterminate', name: 'In Progress' } },
        },
      });
    }
    if (path === '/rest/api/3/issue/VAD-12/transitions' && (!init?.method || init.method === 'GET')) {
      return makeResponse(200, {
        transitions: [
          { id: '41', name: 'Done', to: { name: 'Done', statusCategory: { key: 'done', name: 'Done' } } },
        ],
      });
    }
    if (path === '/rest/api/3/issue/VAD-12/transitions' && init?.method === 'POST') {
      const parsed = JSON.parse(init.body ?? '{}') as { transition?: { id?: string } };
      if (parsed.transition?.id) postedIds.push(parsed.transition.id);
      return makeResponse(204, '');
    }
    return makeResponse(404, 'not found');
  };

  const client = createJsmClient(fetchJira);
  await expect(client.setStatus('VAD-12', 'Pending')).resolves.toBe('no-match');
  expect(postedIds).toEqual([]);
});
