import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, test } from 'vitest';
import { runChecks, RULE_VERSION } from '../../src/domain/checks';
import type { CheckRun, FileRecord, RequestMeta, Settings } from '../../src/domain/types';
import {
  handleGetEngagementStatus,
  handleListBlockers,
  type ReadActionsDeps,
} from '../../src/rovo/actions';
import { createRepo, type KvsLike } from '../../src/store/repo';

const TODAY = '2026-12-11';
const FORMATTED_AMOUNT_RE = /\d{1,3}(,\d{2,3})+\.\d{2}/;

const SETTINGS: Settings = {
  projectKey: 'VCH',
  requestTypeId: '1',
  entityName: 'Acme Corp',
  periodStart: '2026-01-01',
  periodEnd: '2026-12-31',
  dateOrder: 'DMY',
};

function makeMemoryKvs(): KvsLike {
  const data = new Map<string, unknown>();
  return {
    async get<T>(key: string): Promise<T | undefined> {
      return data.get(key) as T | undefined;
    },
    async set(key: string, value: unknown): Promise<void> {
      data.set(key, value);
    },
  };
}

function makeDepsFromRepo(repo: ReturnType<typeof createRepo>): ReadActionsDeps {
  return {
    canBrowseProject: async () => true,
    canBrowseIssue: async () => true,
    canAudit: async () => true,
    listProjects: () => repo.listProjects(),
    listRequests: () => repo.listRequests(),
    listRequestSummaries: (project) => repo.listRequestSummaries(project),
    getRequest: (issueKey) => repo.getRequest(issueKey),
    listFiles: (issueKey) => repo.listFiles(issueKey),
    loadPages: (attachmentId, pageCount) => repo.loadPages(attachmentId, pageCount),
    loadPagesByHash: (sha256) => repo.loadPagesByHash(sha256),
    getLatestRun: (issueKey) => repo.getLatestRun(issueKey),
    listRuns: (issueKey, limit) => repo.listRuns(issueKey, limit),
    getSettings: () => repo.getSettings(),
    listProposals: (issueKey) => repo.listProposals(issueKey),
    saveProposal: (proposal) => repo.saveProposal(proposal),
    today: () => TODAY,
  };
}

type KeySchema = {
  allowed: Set<string>;
  children?: Record<string, KeySchema>;
  items?: KeySchema;
};

const ENGAGEMENT_STATUS_SCHEMA: KeySchema = {
  allowed: new Set([
    'project',
    'total',
    'byStatus',
    'overdue',
    'byArea',
    'byOwner',
    'firstTimeRight',
    'topReasons',
    'more',
  ]),
  children: {
    byStatus: {
      allowed: new Set([
        'requested',
        'submitted',
        'needs_changes',
        'ready_review',
        'ready_manual',
        'accepted',
      ]),
    },
    byArea: {
      allowed: new Set(),
      items: {
        allowed: new Set(['area', 'total', 'accepted', 'open']),
      },
    },
    byOwner: {
      allowed: new Set(),
      items: {
        allowed: new Set(['owner', 'open', 'overdue', 'refs']),
        children: {
          refs: { allowed: new Set(), items: { allowed: new Set() } },
        },
      },
    },
    firstTimeRight: {
      allowed: new Set(['passedFirstTime', 'submitted', 'percent']),
    },
    topReasons: {
      allowed: new Set(),
      items: {
        allowed: new Set(['code', 'label', 'count']),
      },
    },
    more: {
      allowed: new Set(['byArea', 'byOwner']),
    },
  },
};

const BLOCKER_ITEM_SCHEMA: KeySchema = {
  allowed: new Set([
    'ref',
    'issueKey',
    'title',
    'owner',
    'dueDate',
    'dueDisplay',
    'status',
    'statusLabel',
    'daysOverdue',
    'bounces',
    'daysOpen',
  ]),
};

const BLOCKERS_SCHEMA: KeySchema = {
  allowed: new Set(['project', 'overdue', 'bouncedTwice', 'oldestOpen', 'more']),
  children: {
    overdue: { allowed: new Set(), items: BLOCKER_ITEM_SCHEMA },
    bouncedTwice: { allowed: new Set(), items: BLOCKER_ITEM_SCHEMA },
    oldestOpen: { allowed: new Set(), items: BLOCKER_ITEM_SCHEMA },
    more: { allowed: new Set(['overdue', 'bouncedTwice']) },
  },
};

function assertSchemaKeys(value: unknown, schema: KeySchema, path = 'root'): void {
  if (value === null || value === undefined || typeof value !== 'object') {
    return;
  }
  if (Array.isArray(value)) {
    expect(schema.items, `Unexpected array at ${path}`).toBeDefined();
    value.forEach((item, idx) => assertSchemaKeys(item, schema.items!, `${path}[${idx}]`));
    return;
  }
  const obj = value as Record<string, unknown>;
  for (const key of Object.keys(obj)) {
    expect(schema.allowed.has(key), `Disallowed key "${key}" at ${path}`).toBe(true);
    const childSchema = schema.children?.[key];
    const childVal = obj[key];
    if (childVal !== null && typeof childVal === 'object') {
      expect(childSchema, `Missing nested schema for "${path}.${key}"`).toBeDefined();
      assertSchemaKeys(childVal, childSchema!, `${path}.${key}`);
    }
  }
}

function collectAllStrings(value: unknown, out: string[] = []): string[] {
  if (typeof value === 'string') {
    out.push(value);
  } else if (Array.isArray(value)) {
    for (const item of value) collectAllStrings(item, out);
  } else if (value !== null && typeof value === 'object') {
    for (const val of Object.values(value as Record<string, unknown>)) {
      collectAllStrings(val, out);
    }
  }
  return out;
}

// Minimal self-contained YAML parser supporting mappings, sequences, scalars, and block scalars (| / >).
function parseYamlScalar(raw: string): unknown {
  const trimmed = raw.trim();
  if (trimmed === 'true') return true;
  if (trimmed === 'false') return false;
  if (trimmed === 'null' || trimmed === '~') return null;
  if (/^-?\d+$/.test(trimmed)) return Number(trimmed);
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    const quote = trimmed[0];
    const inner = trimmed.slice(1, -1);
    return quote === '"' ? inner.replace(/\\"/g, '"').replace(/\\n/g, '\n') : inner.replace(/''/g, "'");
  }
  return trimmed;
}

function parseSimpleYaml(text: string): Record<string, unknown> {
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  let i = 0;

  function skipIgnorable(): void {
    while (i < lines.length) {
      const trimmed = lines[i].trim();
      if (trimmed === '' || trimmed.startsWith('#')) {
        i += 1;
      } else {
        break;
      }
    }
  }

  function indentOf(line: string): number {
    let n = 0;
    while (n < line.length && line[n] === ' ') n += 1;
    return n;
  }

  function readBlockScalar(parentIndent: number, style: '|' | '>'): string {
    const blockLines: string[] = [];
    let blockIndent: number | null = null;
    while (i < lines.length) {
      const line = lines[i];
      if (line.trim() === '') {
        blockLines.push('');
        i += 1;
        continue;
      }
      const ind = indentOf(line);
      if (ind <= parentIndent) {
        break;
      }
      if (blockIndent === null) {
        blockIndent = ind;
      }
      blockLines.push(line.slice(blockIndent));
      i += 1;
    }
    while (blockLines.length > 0 && blockLines[blockLines.length - 1] === '') {
      blockLines.pop();
    }
    if (style === '|') {
      return blockLines.join('\n');
    }
    return blockLines.join(' ');
  }

  function parseNode(minIndent: number): unknown {
    skipIgnorable();
    if (i >= lines.length) return null;
    const first = lines[i];
    const ind = indentOf(first);
    if (ind < minIndent) return null;
    if (first.slice(ind).startsWith('- ') || first.slice(ind) === '-') {
      return parseSeq(ind);
    }
    return parseMap(ind);
  }

  function parseSeq(seqIndent: number): unknown[] {
    const arr: unknown[] = [];
    while (i < lines.length) {
      skipIgnorable();
      if (i >= lines.length) break;
      const line = lines[i];
      const ind = indentOf(line);
      if (ind !== seqIndent) break;
      const rest = line.slice(ind);
      if (!rest.startsWith('-')) break;

      const afterDash = rest.slice(1);
      if (afterDash.trim() === '') {
        i += 1;
        arr.push(parseNode(seqIndent + 1));
        continue;
      }
      const itemContent = afterDash.startsWith(' ') ? afterDash.slice(1) : afterDash;
      const colonIdx = findMappingColon(itemContent);
      if (colonIdx !== -1) {
        // Inline mapping starts on the same line as `- `
        const itemIndent = seqIndent + 2;
        const map: Record<string, unknown> = {};
        const key = itemContent.slice(0, colonIdx).trim();
        const valPart = itemContent.slice(colonIdx + 1).trim();
        i += 1;
        map[key] = parseValue(valPart, itemIndent);
        // Continue reading remaining keys of this mapping
        readMapEntries(map, itemIndent);
        arr.push(map);
      } else {
        i += 1;
        arr.push(parseYamlScalar(itemContent));
      }
    }
    return arr;
  }

  function findMappingColon(str: string): number {
    let inSingle = false;
    let inDouble = false;
    for (let idx = 0; idx < str.length; idx += 1) {
      const ch = str[idx];
      if (ch === "'" && !inDouble) inSingle = !inSingle;
      else if (ch === '"' && !inSingle) inDouble = !inDouble;
      else if (ch === ':' && !inSingle && !inDouble) {
        if (idx === str.length - 1 || str[idx + 1] === ' ') {
          return idx;
        }
      }
    }
    return -1;
  }

  function parseValue(valPart: string, keyIndent: number): unknown {
    if (valPart === '|' || valPart === '|-' || valPart === '|+') {
      return readBlockScalar(keyIndent, '|');
    }
    if (valPart === '>' || valPart === '>-' || valPart === '>+') {
      return readBlockScalar(keyIndent, '>');
    }
    if (valPart === '') {
      return parseNode(keyIndent + 1);
    }
    return parseYamlScalar(valPart);
  }

  function readMapEntries(map: Record<string, unknown>, mapIndent: number): void {
    while (i < lines.length) {
      skipIgnorable();
      if (i >= lines.length) break;
      const line = lines[i];
      const ind = indentOf(line);
      if (ind !== mapIndent) break;
      const content = line.slice(ind);
      if (content.startsWith('-')) break;
      const colonIdx = findMappingColon(content);
      if (colonIdx === -1) break;
      const key = content.slice(0, colonIdx).trim();
      const valPart = content.slice(colonIdx + 1).trim();
      i += 1;
      map[key] = parseValue(valPart, mapIndent);
    }
  }

  function parseMap(mapIndent: number): Record<string, unknown> {
    const map: Record<string, unknown> = {};
    readMapEntries(map, mapIndent);
    return map;
  }

  return parseMap(0);
}

describe('MCP output shape and data safety', () => {
  test('get-engagement-status and list-blockers stay within strict allowlists and leak no amounts, reason sentences, or page text', async () => {
    const repo = createRepo(makeMemoryKvs());
    await repo.saveSettings(SETTINGS);

    const storedPageTexts = [
      'CONFIDENTIAL INVOICE INV-1001 Total Due 12,84,350.00 Acme Corp',
      'SECRET SCHEDULE FOOTER Amount 1,250.00 Balance 500,000.00',
    ];

    // 1. Sample request that fails twice on submit with amount mismatch & missing line
    const sampleMeta: RequestMeta = {
      issueKey: 'VCH-1',
      ref: 'PBC-001',
      area: 'Revenue',
      kind: 'sample',
      title: 'Sales invoices sample',
      owner: 'Jane Smith',
      dueDate: '2026-12-01',
      createdAt: '2026-11-15T09:00:00.000Z',
      status: 'needs_changes',
      sampleLines: [
        { id: 'S-01', docNumber: 'INV-1001', date: '2026-11-20', amountMinor: 128435000 },
        { id: 'S-02', docNumber: 'INV-1002', date: '2026-11-21', amountMinor: 125000 },
      ],
    };
    const sampleFile: FileRecord = {
      attachmentId: 'att-sample-1',
      issueKey: 'VCH-1',
      displayName: 'INV-1001.pdf',
      sha256: 'sha-sample-1',
      mime: 'application/pdf',
      size: 4096,
      state: 'active',
      uploadedAt: '2026-12-02T10:00:00.000Z',
      parse: {
        pageCount: 1,
        scannedPages: [],
        docs: [
          {
            pages: [1],
            docNumber: 'INV-1001',
            date: '2026-10-15',
            dateAmbiguous: false,
            amountMinor: 9999900,
            counterparty: 'Acme Corp',
            unreadable: false,
          },
        ],
        parsedAt: '2026-12-02T10:01:00.000Z',
      },
    };

    await repo.saveRequest(sampleMeta);
    await repo.saveFile(sampleFile);
    await repo.savePages('att-sample-1', [storedPageTexts[0]], 'sha-sample-1');

    const sampleChecked = runChecks(
      sampleMeta,
      [sampleFile],
      { 'att-sample-1': [storedPageTexts[0]] },
      SETTINGS
    );
    const run1: CheckRun = {
      id: 'run-vch1-1',
      issueKey: 'VCH-1',
      seq: 1,
      trigger: 'submit',
      at: '2026-12-02T10:05:00.000Z',
      ruleVersion: RULE_VERSION,
      files: [],
      ...sampleChecked,
    };
    const run2: CheckRun = {
      ...run1,
      id: 'run-vch1-2',
      seq: 2,
      at: '2026-12-04T10:05:00.000Z',
    };
    await repo.saveRun(run1);
    await repo.saveRun(run2);

    // 2. Schedule request that fails with TB tie-out mismatch
    const scheduleMeta: RequestMeta = {
      issueKey: 'VCH-2',
      ref: 'PBC-002',
      area: 'Receivables',
      kind: 'schedule',
      title: 'Trade receivables ageing',
      owner: 'Bob Chen',
      dueDate: '2026-12-05',
      createdAt: '2026-11-16T09:00:00.000Z',
      status: 'needs_changes',
      sampleLines: [],
      schedule: { asAt: '2026-12-31', tbAmountMinor: 50000000 },
    };
    const scheduleFile: FileRecord = {
      attachmentId: 'att-sched-1',
      issueKey: 'VCH-2',
      displayName: 'ar-ageing.xlsx',
      sha256: 'sha-sched-1',
      mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      size: 2048,
      state: 'active',
      uploadedAt: '2026-12-06T10:00:00.000Z',
      parse: {
        pageCount: 1,
        scannedPages: [],
        docs: [],
        sheets: [
          {
            name: 'Ageing',
            headerRow: 1,
            dataRows: 4,
            amountCol: 2,
            sumMinor: 42000000,
            labelledTotalMinor: 42000000,
            blankAmountRows: [],
            metaDates: ['2026-11-30'],
            reportName: 'AR Ageing',
          },
        ],
        parsedAt: '2026-12-06T10:01:00.000Z',
      },
    };
    await repo.saveRequest(scheduleMeta);
    await repo.saveFile(scheduleFile);
    await repo.savePages('att-sched-1', [storedPageTexts[1]], 'sha-sched-1');

    const scheduleChecked = runChecks(
      scheduleMeta,
      [scheduleFile],
      { 'att-sched-1': [storedPageTexts[1]] },
      SETTINGS
    );
    const run3: CheckRun = {
      id: 'run-vch2-1',
      issueKey: 'VCH-2',
      seq: 1,
      trigger: 'submit',
      at: '2026-12-06T10:05:00.000Z',
      ruleVersion: RULE_VERSION,
      files: [],
      ...scheduleChecked,
    };
    await repo.saveRun(run3);

    // 3. Open and accepted requests
    await repo.saveRequest({
      issueKey: 'VCH-3',
      ref: 'PBC-003',
      area: 'Cash',
      kind: 'document',
      title: 'Bank statement Dec 2026',
      owner: 'Jane Smith',
      dueDate: '2026-12-20',
      createdAt: '2026-11-10T09:00:00.000Z',
      status: 'requested',
      sampleLines: [],
    });
    await repo.saveRequest({
      issueKey: 'VCH-4',
      ref: 'PBC-004',
      area: 'Revenue',
      kind: 'document',
      title: 'Revenue recognition memo',
      owner: 'Bob Chen',
      dueDate: '2026-12-01',
      createdAt: '2026-11-12T09:00:00.000Z',
      status: 'accepted',
      sampleLines: [],
      snapshot: { acceptedAt: '2026-12-01T12:00:00.000Z', acceptedBy: 'auditor-1', runId: 'r-acc', files: [] },
    });

    // Collect every real failed reason sentence produced by runChecks
    const reasonSentences = [run1, run3]
      .flatMap((r) => r.results)
      .flatMap((res) => res.reasons)
      .map((reason) => reason.message.trim())
      .filter((msg) => msg.length > 0);
    expect(reasonSentences.length).toBeGreaterThan(0);

    const deps = makeDepsFromRepo(repo);
    const statusOut = await handleGetEngagementStatus({ project: 'VCH' }, {}, deps);
    const blockersOut = await handleListBlockers({ project: 'VCH' }, {}, deps);

    expect('error' in statusOut).toBe(false);
    expect('error' in blockersOut).toBe(false);

    // Strict recursive key allowlist checks
    assertSchemaKeys(statusOut, ENGAGEMENT_STATUS_SCHEMA, 'EngagementStatus');
    assertSchemaKeys(blockersOut, BLOCKERS_SCHEMA, 'Blockers');

    // Verify outputs actually have populated items (non-trivial fixture)
    if (!('error' in statusOut) && !('error' in blockersOut)) {
      expect(statusOut.total).toBe(4);
      expect(statusOut.topReasons.length).toBeGreaterThan(0);
      expect(blockersOut.overdue.length).toBeGreaterThan(0);
      expect(blockersOut.bouncedTwice.length).toBeGreaterThan(0);
      expect(blockersOut.oldestOpen.length).toBeGreaterThan(0);
    }

    // Recursive string safety assertions
    const allStrings = [
      ...collectAllStrings(statusOut),
      ...collectAllStrings(blockersOut),
    ];

    for (const s of allStrings) {
      expect(s, `Formatted amount leaked in "${s}"`).not.toMatch(FORMATTED_AMOUNT_RE);
      for (const sentence of reasonSentences) {
        expect(s, `Reason sentence leaked in "${s}"`).not.toContain(sentence);
      }
      for (const pageText of storedPageTexts) {
        expect(s, `Stored page text leaked in "${s}"`).not.toContain(pageText);
        expect(s).not.toContain('CONFIDENTIAL INVOICE');
        expect(s).not.toContain('SECRET SCHEDULE FOOTER');
      }
    }
  });

  test('capped lists include optional more object matching strict allowlist', async () => {
    const repo = createRepo(makeMemoryKvs());
    for (let i = 1; i <= 12; i += 1) {
      const issueKey = `VCH-${i}`;
      await repo.saveRequest({
        issueKey,
        ref: `PBC-${String(i).padStart(3, '0')}`,
        area: `Area ${String(i).padStart(2, '0')}`,
        kind: 'document',
        title: `Request ${i}`,
        owner: `Owner ${String(i).padStart(2, '0')}`,
        dueDate: '2026-12-01',
        createdAt: `2026-11-${String(i).padStart(2, '0')}T09:00:00.000Z`,
        status: 'needs_changes',
        sampleLines: [],
      });
      for (let seq = 1; seq <= 2; seq += 1) {
        await repo.saveRun({
          id: `run-${i}-${seq}`,
          issueKey,
          seq,
          trigger: 'submit',
          at: `2026-12-0${seq}T10:00:00.000Z`,
          ruleVersion: RULE_VERSION,
          files: [],
          lines: [],
          results: [
            {
              check: 'complete',
              verdict: 'fail',
              reasons: [{ code: 'MISSING_LINES', message: 'Missing 12,84,350.00 invoice', audience: 'both' }],
            },
          ],
          warnings: [],
          overall: 'fail',
        });
      }
    }

    const deps = makeDepsFromRepo(repo);
    const statusOut = await handleGetEngagementStatus({ project: 'VCH' }, {}, deps);
    const blockersOut = await handleListBlockers({ project: 'VCH' }, {}, deps);

    expect('error' in statusOut).toBe(false);
    expect('error' in blockersOut).toBe(false);

    assertSchemaKeys(statusOut, ENGAGEMENT_STATUS_SCHEMA, 'EngagementStatus(capped)');
    assertSchemaKeys(blockersOut, BLOCKERS_SCHEMA, 'Blockers(capped)');

    if (!('error' in statusOut) && !('error' in blockersOut)) {
      expect(statusOut.more).toEqual({ byArea: 2, byOwner: 2 });
      expect(blockersOut.more).toEqual({ overdue: 2, bouncedTwice: 2 });
    }
  });
});

describe('manifest.yml rovo:agent, rovo:mcp, and action contracts', () => {
  const EXPECTED_ACTIONS = [
    'get-engagement-status',
    'list-blockers',
    'explain-request',
    'draft-follow-up',
    'read-file-text',
    'propose-fields',
  ];

  const EXPECTED_STARTERS = [
    "What's blocking fieldwork?",
    'Who should I chase today?',
    'Why was PBC-010 sent back?',
    'Read the unread file on this request and propose its fields',
  ];

  const EXPECTED_PROMPT_RULES = [
    'Answer only from Vouch action results. Never invent request refs, file names, amounts, dates or statuses.',
    'If an action returns an error, say what it said and what the user can do next.',
    'Vouch decides pass and fail with rules. You never accept, send back or override a request. Tell the user to do that in the Vouch evidence panel.',
    'Follow-up messages are drafts. Never say a message was sent.',
    "When a file couldn't be read: call read-file-text, find the fields, call propose-fields, then tell the auditor to confirm them in the Vouch evidence panel. Proposed fields don't count until an auditor confirms them.",
    'Name requests by ref and title, for example "PBC-010 Trade receivables ageing". Keep answers short.',
    'Show statuses with statusLabel and dates with the display fields. Never show raw status codes or ISO dates.',
    'Only connect an owner to a request when an action result lists that request under that owner. If a request has no owner, say "no owner set".',
    "Vouch can't send messages. After a draft, tell the user to copy it into an email or a portal reply.",
    'Write owner names as plain text, not links.',
    'A bounce means Vouch sent the request back to the client to fix. "Ready for review" means it is waiting for the auditor.',
  ];

  const manifestPath = resolve(__dirname, '../../manifest.yml');
  const parsed = parseSimpleYaml(readFileSync(manifestPath, 'utf8'));
  const modules = parsed.modules as Record<string, unknown>;

  test('every action input across all six actions has required: false', () => {
    const actions = modules.action as Array<{
      key: string;
      inputs?: Record<string, { required?: unknown }>;
    }>;
    expect(Array.isArray(actions)).toBe(true);
    expect(actions.map((a) => a.key)).toEqual(EXPECTED_ACTIONS);

    for (const action of actions) {
      expect(action.inputs, `Action ${action.key} must define inputs`).toBeDefined();
      const inputEntries = Object.entries(action.inputs!);
      expect(inputEntries.length, `Action ${action.key} must have at least one input`).toBeGreaterThan(0);
      for (const [inputName, spec] of inputEntries) {
        expect(
          spec.required,
          `Action ${action.key} input ${inputName} must have required: false`
        ).toBe(false);
      }
    }
  });

  test('rovo:mcp exposes only get-engagement-status and list-blockers', () => {
    const mcps = modules['rovo:mcp'] as Array<{ key: string; tools?: string[] }>;
    expect(Array.isArray(mcps)).toBe(true);
    expect(mcps).toHaveLength(1);
    expect(mcps[0].tools).toEqual(['get-engagement-status', 'list-blockers']);
  });

  test('rovo:agent vouch-assistant has all six actions, exact conversation starters, and all six prompt rule lines verbatim', () => {
    const agents = modules['rovo:agent'] as Array<{
      key: string;
      name: string;
      actions?: string[];
      conversationStarters?: string[];
      prompt?: string;
    }>;
    expect(Array.isArray(agents)).toBe(true);
    const assistant = agents.find((a) => a.key === 'vouch-assistant');
    expect(assistant).toBeDefined();
    expect(assistant?.name).toBe('Vouch assistant');
    expect(assistant?.actions).toEqual(EXPECTED_ACTIONS);
    expect(assistant?.conversationStarters).toEqual(EXPECTED_STARTERS);

    const prompt = assistant?.prompt ?? '';
    const promptLines = prompt.split('\n').map((l) => l.trim());
    for (const rule of EXPECTED_PROMPT_RULES) {
      expect(prompt).toContain(rule);
      expect(promptLines).toContain(rule);
    }
  });
});
