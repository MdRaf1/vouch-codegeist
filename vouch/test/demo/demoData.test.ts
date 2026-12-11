import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';
import {
  DEMO_ENGAGEMENT,
  DEMO_OVERRIDE_REASON,
  resolveDemoDueDate,
} from '../../src/demo/demoData';
import { DEMO_FILES, getDemoFile } from '../../src/demo/demoFiles';
import { blockers, engagementStatus } from '../../src/domain/engagement';
import { runDemoLoadJob } from '../../src/lib/demo';
import type { JiraAttachment } from '../../src/lib/jsm';
import { createRepo, type KvsLike } from '../../src/store/repo';
import { processJob } from '../../src/worker/pipeline';

const __dirname = dirname(fileURLToPath(import.meta.url));
const demoFilesDir = resolve(__dirname, '../../src/demo/demoFiles');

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

describe('DEMO_ENGAGEMENT v2 structure and counts', () => {
  test('has exact engagement metadata', () => {
    expect(DEMO_ENGAGEMENT.name).toBe('FY2026 audit — Acme Trading Ltd');
    expect(DEMO_ENGAGEMENT.entityName).toBe('Acme Trading Ltd');
    expect(DEMO_ENGAGEMENT.periodStart).toBe('2026-01-01');
    expect(DEMO_ENGAGEMENT.periodEnd).toBe('2026-12-31');
    expect(DEMO_ENGAGEMENT.currency).toBe('BDT');
    expect(DEMO_ENGAGEMENT.dateOrder).toBe('DMY');
    expect(DEMO_ENGAGEMENT.amountToleranceMinor).toBe(0);
  });

  test('has 36 requests, 6 per area, and 6 fictional owners (one per area)', () => {
    expect(DEMO_ENGAGEMENT.requests).toHaveLength(36);

    const expectedAreas: Record<string, string> = {
      Cash: 'Sumi (Cash)',
      Revenue: 'Tanvir (Sales)',
      Receivables: 'Farhana (AR)',
      Payables: 'Nadia (AP)',
      Payroll: 'Karim (HR)',
      'Fixed assets': 'Rahim (FA)',
    };

    const areaCounts = new Map<string, number>();
    const refs = new Set<string>();
    for (const req of DEMO_ENGAGEMENT.requests) {
      expect(refs.has(req.ref), `duplicate ref ${req.ref}`).toBe(false);
      refs.add(req.ref);
      areaCounts.set(req.area, (areaCounts.get(req.area) ?? 0) + 1);
      expect(req.owner).toBe(expectedAreas[req.area]);
    }

    expect(areaCounts.size).toBe(6);
    for (const area of Object.keys(expectedAreas)) {
      expect(areaCounts.get(area), `area ${area} count`).toBe(6);
    }
  });

  test('has exact kind counts: 18 sample, 9 schedule (all with TB), 9 document', () => {
    const samples = DEMO_ENGAGEMENT.requests.filter((r) => r.kind === 'sample');
    const schedules = DEMO_ENGAGEMENT.requests.filter((r) => r.kind === 'schedule');
    const documents = DEMO_ENGAGEMENT.requests.filter((r) => r.kind === 'document');

    expect(samples).toHaveLength(18);
    expect(schedules).toHaveLength(9);
    expect(documents).toHaveLength(9);

    for (const sched of schedules) {
      expect(typeof sched.schedule?.tbAmountMinor, `${sched.ref} missing tbAmountMinor`).toBe('number');
    }
  });

  test('has exact target state counts and special items', () => {
    const byTarget = new Map<string, number>();
    for (const req of DEMO_ENGAGEMENT.requests) {
      byTarget.set(req.seed.target, (byTarget.get(req.seed.target) ?? 0) + 1);
    }

    expect(byTarget.get('requested')).toBe(8);
    expect(byTarget.get('requested_overdue')).toBe(4);
    expect(byTarget.get('needs_changes')).toBe(6);
    expect(byTarget.get('ready_review')).toBe(6);
    expect(byTarget.get('ready_manual')).toBe(3);
    expect(byTarget.get('accepted')).toBe(8);
    expect(byTarget.get('changed_after_acceptance')).toBe(1);

    const bouncedTwice = DEMO_ENGAGEMENT.requests.filter((r) => r.seed.bounceTwice);
    expect(bouncedTwice).toHaveLength(2);
    expect(bouncedTwice.every((r) => r.seed.target === 'needs_changes')).toBe(true);

    const overridden = DEMO_ENGAGEMENT.requests.filter((r) => r.seed.overrideReason);
    expect(overridden).toHaveLength(1);
    expect(overridden[0].seed.target).toBe('accepted');
    expect(overridden[0].seed.overrideReason).toBe(
      "Difference of 0.50 explained by rounding in the client's ERP; agreed with finance manager."
    );
    expect(DEMO_OVERRIDE_REASON).toBe(overridden[0].seed.overrideReason);

    const rovoRescue = DEMO_ENGAGEMENT.requests.find((r) => r.ref === 'PBC-021');
    expect(rovoRescue).toBeDefined();
    expect(rovoRescue!.title).toBe('Purchase invoices, sample P-21 to P-23');
    expect(rovoRescue!.area).toBe('Payables');
    expect(rovoRescue!.kind).toBe('sample');
    expect(rovoRescue!.seed.target).toBe('ready_manual');
    expect(rovoRescue!.sampleLines.map((l) => l.id)).toEqual(['P-21', 'P-22', 'P-23']);
  });

  test('resolves due dates relative to a fixed today', () => {
    expect(resolveDemoDueDate(-10, '2026-12-11')).toBe('2026-12-01');
    expect(resolveDemoDueDate(-3, '2026-12-11')).toBe('2026-12-08');
    expect(resolveDemoDueDate(3, '2026-12-11')).toBe('2026-12-14');
    expect(resolveDemoDueDate(14, '2026-12-11')).toBe('2026-12-25');

    for (const req of DEMO_ENGAGEMENT.requests) {
      if (req.seed.target === 'requested_overdue') {
        expect(req.dueOffsetDays).toBeGreaterThanOrEqual(-10);
        expect(req.dueOffsetDays).toBeLessThanOrEqual(-3);
      } else if (req.seed.target === 'requested' || req.seed.target === 'needs_changes') {
        expect(req.dueOffsetDays).toBeGreaterThanOrEqual(3);
        expect(req.dueOffsetDays).toBeLessThanOrEqual(14);
      }
    }
  });

  test('every seed file exists in bundled DEMO_FILES and on disk in demoFiles/', () => {
    const referencedFiles = new Set<string>();
    for (const req of DEMO_ENGAGEMENT.requests) {
      for (const file of req.seed.files) {
        referencedFiles.add(file);
        expect(DEMO_FILES[file], `missing bundled file ${file}`).toBeDefined();
        expect(existsSync(resolve(demoFilesDir, file)), `missing disk file ${file}`).toBe(true);
        const loaded = getDemoFile(file);
        expect(loaded.bytes.byteLength).toBeGreaterThan(0);
      }
      for (const extra of req.seed.extraFiles ?? []) {
        referencedFiles.add(extra);
        expect(DEMO_FILES[extra], `missing bundled extra file ${extra}`).toBeDefined();
        expect(existsSync(resolve(demoFilesDir, extra)), `missing disk extra file ${extra}`).toBe(true);
      }
    }
    expect(referencedFiles.size).toBeGreaterThan(20);
  });

  test('contains no real bank names in demoData', () => {
    const serialized = JSON.stringify(DEMO_ENGAGEMENT);
    for (const forbidden of ['EBL', 'Eastern Bank', 'Standard Chartered', 'HSBC', 'Citibank', 'BRAC Bank', 'City Bank', 'Dutch-Bangla']) {
      expect(serialized).not.toContain(forbidden);
    }
  });
});

describe('DEMO_ENGAGEMENT v2 end-to-end real pipeline verification', () => {
  test('all 36 requests reach their exact planned state through the real check pipeline with zero problems', async () => {
    const kvs = makeMemoryKvs();
    const repo = createRepo(kvs, { now: () => '2026-12-11T10:00:00.000Z' });

    let issueCounter = 0;
    let attCounter = 0;
    const attachmentsByIssue = new Map<string, Array<JiraAttachment & { bytes: Uint8Array }>>();

    const requestJira = async (path: string, init?: { method?: string; body?: string }) => {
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
        issueCounter += 1;
        const issueKey = `VCH-${issueCounter}`;
        return {
          ok: true,
          status: 201,
          json: async () => ({
            issueKey,
            _links: { web: `https://example.atlassian.net/servicedesk/customer/portal/42/${issueKey}` },
          }),
          text: async () => '',
        };
      }
      throw new Error(`Unexpected Jira call: ${method} ${path}`);
    };

    const attachFile = async (
      issueKey: string,
      filename: string,
      bytes: Uint8Array,
      mime: string
    ) => {
      attCounter += 1;
      const att = {
        id: `att-${attCounter}`,
        filename,
        mimeType: mime,
        size: bytes.byteLength,
        bytes: new Uint8Array(bytes),
      };
      const list = attachmentsByIssue.get(issueKey) ?? [];
      list.push(att);
      attachmentsByIssue.set(issueKey, list);
      return { id: att.id, filename: att.filename, mimeType: att.mimeType, size: att.size };
    };

    const progress = await runDemoLoadJob(
      {
        type: 'demo-load',
        projectKey: 'VCH',
        requestTypeName: 'Questions for finance',
        entityName: DEMO_ENGAGEMENT.entityName,
        periodStart: DEMO_ENGAGEMENT.periodStart,
        periodEnd: DEMO_ENGAGEMENT.periodEnd,
        accountId: 'acc-loader-1',
      },
      {
        kvs,
        repo,
        requestJira,
        attachFile,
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
            setStatus: async () => 'done',
            postCustomerComment: async () => ({ ok: true, status: 201 }),
            now: () => '2026-12-11T10:00:00.000Z',
          }),
        setStatus: async () => 'done',
        now: () => new Date('2026-12-11T10:00:00.000Z'),
      }
    );

    expect(progress.state).toBe('done');
    expect(progress.created).toBe(36);
    expect(progress.total).toBe(36);
    expect(progress.problems).toEqual([]);

    const summaries = await repo.listRequestSummaries('VCH');
    expect(summaries).toHaveLength(36);

    const status = engagementStatus(summaries, '2026-12-11', 'VCH');
    expect(status.total).toBe(36);
    expect(status.overdue).toBe(4);
    expect(status.byStatus).toEqual({
      requested: 12,
      submitted: 0,
      needs_changes: 6,
      ready_review: 7, // 6 ready_review + 1 reopened -> ready_review
      ready_manual: 3,
      accepted: 8,
    });

    const blk = blockers(summaries, '2026-12-11', 'VCH');
    expect(blk.overdue).toHaveLength(4);
    expect(blk.bouncedTwice).toHaveLength(2);

    // Verify Rovo rescue request PBC-021
    const allMeta = await repo.listRequests();
    const pbc021 = allMeta.find((m) => m.ref === 'PBC-021')!;
    expect(pbc021.status).toBe('ready_manual');
    const pbc021Run = await repo.getLatestRun(pbc021.issueKey);
    const pbc021Codes = pbc021Run?.results.flatMap((r) => r.reasons.map((x) => x.code)) ?? [];
    expect(pbc021Codes).toContain('AMOUNT_UNREAD');
    const pbc021Files = await repo.listFiles(pbc021.issueKey);
    const p22File = pbc021Files.find((f) => f.displayName === 'Emerald_Freight_bill_Jul2026.pdf')!;
    const p22Pages = await repo.loadPages(p22File.attachmentId, p22File.parse?.pageCount ?? 1);
    expect(p22Pages?.join('\n')).toContain('One Hundred Twenty-Five Thousand Taka Only');

    // Verify accepted-with-override request
    const overriddenReq = allMeta.find((m) => (m.overrides?.length ?? 0) > 0)!;
    expect(overriddenReq.status).toBe('accepted');
    expect(overriddenReq.overrides![0].reason).toBe(DEMO_OVERRIDE_REASON);
    expect(overriddenReq.snapshot?.note).toBe('Demo data');

    // Verify reopened request
    const reopenedReq = allMeta.find((m) => Boolean(m.reopened))!;
    expect(reopenedReq.status).toBe('ready_review');
    expect(reopenedReq.reopened?.reason).toBe('new_file');
    expect(reopenedReq.snapshotHistory).toHaveLength(1);
    expect(reopenedReq.snapshotHistory![0].note).toBe('Demo data');
  }, 30000);
});
