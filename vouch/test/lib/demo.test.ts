import { describe, expect, test } from 'vitest';
import { DEMO_ENGAGEMENT } from '../../src/demo/demoData';
import {
  getDemoProgressWithDeps,
  listAdminServiceProjectsWithDeps,
  listProjectRequestTypesWithDeps,
  runDemoLoadJob,
  startDemoLoadWithDeps,
  type DemoLoadJob,
} from '../../src/lib/demo';
import { createJsmClient, type JiraFetch } from '../../src/lib/jsm';
import { demoProgressKey } from '../../src/store/keys';
import { createRepo, type KvsLike } from '../../src/store/repo';
import { processJob } from '../../src/worker/pipeline';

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

function makeFakeJira(createdCounter = { value: 0 }) {
  return async (path: string, init?: { method?: string; body?: string }) => {
    const method = init?.method ?? 'GET';
    if (path === '/rest/servicedeskapi/servicedesk') {
      return {
        ok: true,
        status: 200,
        json: async () => ({ values: [{ id: '42', projectKey: 'VCH' }] }),
        text: async () => '',
      };
    }
    if (path === '/rest/servicedeskapi/servicedesk/42/requesttype') {
      return {
        ok: true,
        status: 200,
        json: async () => ({ values: [{ id: '205', name: 'Questions for finance' }] }),
        text: async () => '',
      };
    }
    if (path === '/rest/servicedeskapi/servicedesk/42/requesttype/205/field') {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          requestTypeFields: [
            { fieldId: 'summary', name: 'Summary', required: true },
            { fieldId: 'description', name: 'Description', required: true },
            { fieldId: 'duedate', name: 'Due date', required: true },
          ],
        }),
        text: async () => '',
      };
    }
    if (path === '/rest/servicedeskapi/request' && method === 'POST') {
      createdCounter.value += 1;
      const issueKey = `VCH-${createdCounter.value}`;
      return {
        ok: true,
        status: 201,
        json: async () => ({
          issueKey,
          _links: { web: `https://example.atlassian.net/portal/42/${issueKey}` },
        }),
        text: async () => '',
      };
    }
    throw new Error(`Unexpected Jira call: ${method} ${path}`);
  };
}

describe('demo loader background queue and progress', () => {
  test('getDemoProgress returns idle when nothing has been started', async () => {
    const kvs = makeMemoryKvs();
    const progress = await getDemoProgressWithDeps('VAD', kvs);
    expect(progress).toEqual({
      state: 'idle',
      created: 0,
      total: 36,
      problems: [],
    });
  });

  test('startDemoLoad rejects missing projectKey or requestTypeName when setup was never saved', async () => {
    const kvs = makeMemoryKvs();
    const repo = createRepo(kvs);

    await expect(
      startDemoLoadWithDeps({
        accountId: 'acc-1',
        kvs,
        repo,
        enqueueDemoLoad: async () => {},
      })
    ).rejects.toThrow('Choose a JSM project first.');

    await expect(
      startDemoLoadWithDeps({
        accountId: 'acc-1',
        projectKey: 'VAD',
        kvs,
        repo,
        enqueueDemoLoad: async () => {},
      })
    ).rejects.toThrow('Choose a request type first.');
  });

  test('startDemoLoad enqueues once and a second press while running returns progress only', async () => {
    const kvs = makeMemoryKvs();
    const repo = createRepo(kvs);
    const enqueued: DemoLoadJob[] = [];

    const first = await startDemoLoadWithDeps({
      accountId: 'acc-1',
      projectKey: 'VAD',
      requestTypeName: 'Ask a question',
      kvs,
      repo,
      enqueueDemoLoad: async (job) => {
        enqueued.push(job);
      },
      now: () => new Date('2026-12-11T10:00:00.000Z'),
    });

    expect(first.state).toBe('running');
    expect(first.total).toBe(36);
    expect(enqueued).toHaveLength(1);
    expect(enqueued[0].type).toBe('demo-load');
    expect(enqueued[0].projectKey).toBe('VAD');
    expect(enqueued[0].requestTypeName).toBe('Ask a question');

    // Simulate progress update while running
    await kvs.set(demoProgressKey('VAD'), {
      state: 'running',
      created: 12,
      total: 36,
      current: 'PBC-013',
      problems: [],
      updatedAt: '2026-12-11T10:01:00.000Z',
    });

    const second = await startDemoLoadWithDeps({
      accountId: 'acc-1',
      projectKey: 'VAD',
      requestTypeName: 'Ask a question',
      kvs,
      repo,
      enqueueDemoLoad: async (job) => {
        enqueued.push(job);
      },
      now: () => new Date('2026-12-11T10:02:00.000Z'),
    });

    expect(second).toEqual({
      state: 'running',
      created: 12,
      total: 36,
      current: 'PBC-013',
      problems: [],
      updatedAt: '2026-12-11T10:01:00.000Z',
    });
    expect(enqueued).toHaveLength(1);
  });

  test('startDemoLoad resumes a failed or stale running job', async () => {
    const kvs = makeMemoryKvs();
    const repo = createRepo(kvs);
    const enqueued: DemoLoadJob[] = [];

    await kvs.set(demoProgressKey('VAD'), {
      state: 'failed',
      created: 5,
      total: 36,
      current: 'PBC-006',
      problems: ['Network timeout'],
      updatedAt: '2026-12-11T10:00:00.000Z',
    });

    const resumed = await startDemoLoadWithDeps({
      accountId: 'acc-1',
      projectKey: 'VAD',
      requestTypeName: 'Ask a question',
      kvs,
      repo,
      enqueueDemoLoad: async (job) => {
        enqueued.push(job);
      },
      now: () => new Date('2026-12-11T10:01:00.000Z'),
    });

    expect(resumed.state).toBe('running');
    expect(enqueued).toHaveLength(1);
  });

  test('runDemoLoadJob skips existing refs and records mismatches in problems without stopping', async () => {
    const kvs = makeMemoryKvs();
    const repo = createRepo(kvs);
    const createdCounter = { value: 0 };

    // Pre-seed PBC-001 and PBC-002 as already existing in VCH
    await repo.saveRequest({
      issueKey: 'VCH-100',
      ref: 'PBC-001',
      area: 'Cash',
      kind: 'document',
      title: 'Existing 1',
      sampleLines: [],
      status: 'accepted',
    });
    await repo.saveRequest({
      issueKey: 'VCH-101',
      ref: 'PBC-002',
      area: 'Cash',
      kind: 'document',
      title: 'Existing 2',
      sampleLines: [],
      status: 'needs_changes',
    });

    // Simulate a pipeline that does nothing (so every non-requested item mismatches its target!)
    const progress = await runDemoLoadJob(
      {
        type: 'demo-load',
        projectKey: 'VCH',
        requestTypeName: 'Questions for finance',
        entityName: DEMO_ENGAGEMENT.entityName,
        periodStart: DEMO_ENGAGEMENT.periodStart,
        periodEnd: DEMO_ENGAGEMENT.periodEnd,
        accountId: 'acc-1',
      },
      {
        kvs,
        repo,
        requestJira: makeFakeJira(createdCounter),
        attachFile: async (_issueKey, filename, bytes, mime) => ({
          id: `att-${filename}`,
          filename,
          mimeType: mime,
          size: bytes.byteLength,
        }),
        runPipeline: async () => 'saved',
        setStatus: async () => 'done',
        now: () => new Date('2026-12-11T10:00:00.000Z'),
      }
    );

    // 2 skipped, 34 created
    expect(createdCounter.value).toBe(34);
    expect(progress.state).toBe('done');
    expect(progress.created).toBe(36);
    expect(progress.total).toBe(36);

    // Mismatches were recorded in problems (loop continued through all 36 requests)
    expect(progress.problems.length).toBeGreaterThan(0);
    expect(progress.problems.some((p) => p.includes(': expected ') && p.includes(', got '))).toBe(true);
    // Skipped refs were NOT flagged as problems
    expect(progress.problems.some((p) => p.startsWith('PBC-001:'))).toBe(false);
    expect(progress.problems.some((p) => p.startsWith('PBC-002:'))).toBe(false);
  });

  test('runDemoLoadJob succeeds end-to-end on a team-managed General service management project (no duedate field, To Do/Pending/In Progress/Done workflow without Reopened)', async () => {
    const kvs = makeMemoryKvs();
    const repo = createRepo(kvs);
    const issueStatuses = new Map<string, string>();
    const attachmentsByIssue = new Map<
      string,
      Array<{ id: string; filename: string; mimeType: string; size: number; bytes: Uint8Array }>
    >();
    let issueSeq = 0;
    let attSeq = 0;

    const statusCategories: Record<string, { key: string; name: string }> = {
      'To Do': { key: 'new', name: 'To Do' },
      Pending: { key: 'indeterminate', name: 'In Progress' },
      'In Progress': { key: 'indeterminate', name: 'In Progress' },
      Done: { key: 'done', name: 'Done' },
    };

    // Simulate team-managed JSM General service management workflow (To Do, Pending, In Progress, Done; NO "Reopened")
    const fetchStatusJira: JiraFetch = async (path, init) => {
      const ok = (body: unknown, status = 200) => ({
        ok: status >= 200 && status < 300,
        status,
        headers: { get: () => null },
        json: async () => body,
        text: async () => JSON.stringify(body),
        arrayBuffer: async () => new Uint8Array().buffer,
      });

      const statusMatch = /^\/rest\/api\/3\/issue\/([^?]+)\?fields=status$/.exec(path);
      if (statusMatch) {
        const current = issueStatuses.get(statusMatch[1]) ?? 'To Do';
        return ok({ fields: { status: { name: current, statusCategory: statusCategories[current] } } });
      }
      const transMatch = /^\/rest\/api\/3\/issue\/([^/]+)\/transitions$/.exec(path);
      if (transMatch) {
        const key = transMatch[1];
        const current = issueStatuses.get(key) ?? 'To Do';
        const allStatuses = ['To Do', 'Pending', 'In Progress', 'Done'];
        if (!init?.method || init.method === 'GET') {
          return ok({
            transitions: allStatuses
              .filter((s) => s !== current)
              .map((s, idx) => ({
                id: String(idx + 10),
                name: s,
                to: { name: s, statusCategory: statusCategories[s] },
              })),
          });
        }
        const parsed = JSON.parse(init.body ?? '{}') as { transition?: { id?: string } };
        const available = allStatuses.filter((s) => s !== current);
        const idx = Number(parsed.transition?.id) - 10;
        const target = available[idx];
        if (!target) {
          return ok({ error: 'Invalid transition' }, 400);
        }
        issueStatuses.set(key, target);
        return ok('', 204);
      }
      return ok({ error: `Unexpected ${path}` }, 404);
    };

    const jsm = createJsmClient(fetchStatusJira);

    const requestJira = async (path: string, init?: { method?: string; body?: string }) => {
      const method = init?.method ?? 'GET';
      const json = (body: unknown, status = 200) => ({
        ok: status >= 200 && status < 300,
        status,
        json: async () => body,
        text: async () => JSON.stringify(body),
      });

      if (path === '/rest/servicedeskapi/servicedesk') {
        return json({ values: [{ id: '9', projectKey: 'VAD', projectName: 'Vouch Audit Demo' }] });
      }
      if (path === '/rest/servicedeskapi/servicedesk/9/requesttype') {
        return json({
          values: [
            { id: '30', name: 'Ask a question' },
            { id: '31', name: 'Emailed request' },
            { id: '32', name: 'Submit a request or incident' },
          ],
        });
      }
      if (path === '/rest/servicedeskapi/servicedesk/9/requesttype/30/field') {
        return json({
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
        if (parsed.requestFieldValues && 'duedate' in parsed.requestFieldValues) {
          return json(
            { errorMessage: "The field 'duedate' is not valid for this request type" },
            400
          );
        }
        issueSeq += 1;
        const issueKey = `VAD-${issueSeq}`;
        issueStatuses.set(issueKey, 'To Do');
        return json(
          {
            issueKey,
            _links: {
              web: `https://vouch-judge-test.atlassian.net/servicedesk/customer/portal/9/${issueKey}`,
            },
          },
          201
        );
      }
      throw new Error(`Unexpected Jira call: ${method} ${path}`);
    };

    const progress = await runDemoLoadJob(
      {
        type: 'demo-load',
        projectKey: 'VAD',
        requestTypeName: 'Ask a question',
        entityName: DEMO_ENGAGEMENT.entityName,
        periodStart: DEMO_ENGAGEMENT.periodStart,
        periodEnd: DEMO_ENGAGEMENT.periodEnd,
        accountId: 'acc-judge-1',
      },
      {
        kvs,
        repo,
        requestJira,
        attachFile: async (issueKey, filename, bytes, mime) => {
          attSeq += 1;
          const att = {
            id: `att-${attSeq}`,
            filename,
            mimeType: mime,
            size: bytes.byteLength,
            bytes: new Uint8Array(bytes),
          };
          const list = attachmentsByIssue.get(issueKey) ?? [];
          list.push(att);
          attachmentsByIssue.set(issueKey, list);
          return { id: att.id, filename: att.filename, mimeType: att.mimeType, size: att.size };
        },
        runPipeline: async (job) =>
          processJob(job, {
            repo,
            listAttachments: async (issueKey) =>
              (attachmentsByIssue.get(issueKey) ?? []).map(({ bytes: _b, ...rest }) => rest),
            downloadAttachment: async (id) => {
              for (const list of attachmentsByIssue.values()) {
                const found = list.find((a) => a.id === id);
                if (found) return found.bytes;
              }
              throw new Error(`Attachment not found: ${id}`);
            },
            setStatus: jsm.setStatus,
            postCustomerComment: async () => ({ ok: true, status: 201 }),
            now: () => '2026-12-11T10:00:00.000Z',
          }),
        setStatus: jsm.setStatus,
        now: () => new Date('2026-12-11T10:00:00.000Z'),
      }
    );

    expect(progress.state).toBe('done');
    expect(progress.created).toBe(36);
    expect(progress.problems).toEqual([]);

    const saved = await repo.getSettings();
    expect(saved?.projectKey).toBe('VAD');
    expect(saved?.requestTypeName).toBe('Ask a question');

    // Verify reopened demo item transitioned Done -> Pending cleanly on team-managed workflow
    const allMeta = await repo.listRequests();
    const reopenedMeta = allMeta.find((m) => m.reopened);
    expect(reopenedMeta).toBeDefined();
    expect(issueStatuses.get(reopenedMeta!.issueKey)).toBe('Pending');

    // Verify accepted items reached Done and needs_changes reached In Progress
    const acceptedMeta = allMeta.find((m) => m.status === 'accepted')!;
    const needsChangesMeta = allMeta.find((m) => m.status === 'needs_changes')!;
    expect(issueStatuses.get(acceptedMeta.issueKey)).toBe('Done');
    expect(issueStatuses.get(needsChangesMeta.issueKey)).toBe('In Progress');
  });

  test('listAdminServiceProjects filters to projects with ADMINISTER_PROJECTS permission', async () => {
    const result = await listAdminServiceProjectsWithDeps(async (path) => {
      if (path.startsWith('/rest/servicedeskapi/servicedesk')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            values: [
              { id: '1', projectKey: 'VCH', projectName: 'Vouch Audit' },
              { id: '2', projectKey: 'ITS', projectName: 'IT Support' },
              { id: '3', projectKey: 'AUD', projectName: 'Audit 2026' },
            ],
          }),
          text: async () => '',
        };
      }
      if (path.includes('projectKey=VCH')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ permissions: { ADMINISTER_PROJECTS: { havePermission: true } } }),
          text: async () => '',
        };
      }
      if (path.includes('projectKey=ITS')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ permissions: { ADMINISTER_PROJECTS: { havePermission: false } } }),
          text: async () => '',
        };
      }
      if (path.includes('projectKey=AUD')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ permissions: { ADMINISTER_PROJECTS: { havePermission: true } } }),
          text: async () => '',
        };
      }
      throw new Error(`Unexpected path: ${path}`);
    });

    expect(result).toEqual({
      projects: [
        { projectKey: 'AUD', projectName: 'Audit 2026', serviceDeskId: '3' },
        { projectKey: 'VCH', projectName: 'Vouch Audit', serviceDeskId: '1' },
      ],
    });
  });

  test('listProjectRequestTypes fetches request types by serviceDeskId or resolves via projectKey', async () => {
    const calls: string[] = [];
    const fakeJira = async (path: string) => {
      calls.push(path);
      if (path === '/rest/servicedeskapi/servicedesk?limit=50') {
        return {
          ok: true,
          status: 200,
          json: async () => ({ values: [{ id: '9', projectKey: 'VAD' }] }),
          text: async () => '',
        };
      }
      if (path === '/rest/servicedeskapi/servicedesk/9/requesttype?limit=50') {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            values: [
              { id: '30', name: 'Ask a question' },
              { id: '31', name: 'Emailed request' },
              { id: '32', name: 'Submit a request or incident' },
            ],
          }),
          text: async () => '',
        };
      }
      throw new Error(`Unexpected path: ${path}`);
    };

    const byDesk = await listProjectRequestTypesWithDeps({ serviceDeskId: '9' }, fakeJira);
    expect(byDesk).toEqual({
      requestTypes: [
        { id: '30', name: 'Ask a question' },
        { id: '31', name: 'Emailed request' },
        { id: '32', name: 'Submit a request or incident' },
      ],
    });
    expect(calls).toEqual(['/rest/servicedeskapi/servicedesk/9/requesttype?limit=50']);

    calls.length = 0;
    const byKey = await listProjectRequestTypesWithDeps({ projectKey: 'vad' }, fakeJira);
    expect(byKey.requestTypes).toHaveLength(3);
    expect(calls).toEqual([
      '/rest/servicedeskapi/servicedesk?limit=50',
      '/rest/servicedeskapi/servicedesk/9/requesttype?limit=50',
    ]);
  });
});
