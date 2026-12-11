import { describe, expect, test } from 'vitest';
import { DEMO_ENGAGEMENT } from '../../src/demo/demoData';
import {
  getDemoProgressWithDeps,
  listAdminServiceProjectsWithDeps,
  runDemoLoadJob,
  startDemoLoadWithDeps,
  type DemoLoadJob,
} from '../../src/lib/demo';
import { demoProgressKey } from '../../src/store/keys';
import { createRepo, type KvsLike } from '../../src/store/repo';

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
    const progress = await getDemoProgressWithDeps('VCH', kvs);
    expect(progress).toEqual({
      state: 'idle',
      created: 0,
      total: 36,
      problems: [],
    });
  });

  test('startDemoLoad enqueues once and a second press while running returns progress only', async () => {
    const kvs = makeMemoryKvs();
    const repo = createRepo(kvs);
    const enqueued: DemoLoadJob[] = [];

    const first = await startDemoLoadWithDeps({
      accountId: 'acc-1',
      projectKey: 'VCH',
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
    expect(enqueued[0].projectKey).toBe('VCH');

    // Simulate progress update while running
    await kvs.set(demoProgressKey('VCH'), {
      state: 'running',
      created: 12,
      total: 36,
      current: 'PBC-013',
      problems: [],
      updatedAt: '2026-12-11T10:01:00.000Z',
    });

    const second = await startDemoLoadWithDeps({
      accountId: 'acc-1',
      projectKey: 'VCH',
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

    await kvs.set(demoProgressKey('VCH'), {
      state: 'failed',
      created: 5,
      total: 36,
      current: 'PBC-006',
      problems: ['Network timeout'],
      updatedAt: '2026-12-11T10:00:00.000Z',
    });

    const resumed = await startDemoLoadWithDeps({
      accountId: 'acc-1',
      projectKey: 'VCH',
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
});
