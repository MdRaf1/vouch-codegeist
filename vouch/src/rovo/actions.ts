import { randomUUID } from 'crypto';
import { classifyFile, type FileKind } from '../domain/classify';
import {
  STATUS_LABELS,
  blockers,
  engagementStatus,
  projectFromIssueKey,
  type Blockers,
  type EngagementStatus,
  type RequestSummary,
} from '../domain/engagement';
import { formatAmountMinor, formatDisplayDate, formatDisplayDateTime } from '../domain/messages';
import { validateProposal, type Proposal, type ProposedFields } from '../domain/proposals';
import type {
  CheckResult,
  CheckRun,
  FileRecord,
  FileState,
  RequestMeta,
  Settings,
  Verdict,
  VouchStatus,
} from '../domain/types';
import { canAudit, canBrowseIssue, canBrowseProject } from '../lib/access';
import { resolveProject, resolveRequest } from '../lib/resolve';
import {
  getLatestRun,
  getRequest,
  getSettings,
  listFiles,
  listProjects,
  listRequestSummaries,
  listRequests,
  listRuns,
  listProposals,
  loadPages,
  loadPagesByHash,
  saveProposal,
} from '../store/repo';

const MAX_LIST_ITEMS = 10;
export const MAX_READ_FILE_CHARS = 6000;
const ISO_DATE_GLOBAL_RE = /\b(\d{4}-\d{2}-\d{2})\b/g;

export interface ActionError {
  error: string;
  choices?: string[];
}

const NOT_FOUND_ERROR: ActionError = { error: 'not found or no access' };

export type EngagementStatusActionResult =
  | (EngagementStatus & { more?: { byArea?: number; byOwner?: number } })
  | ActionError;

export type ListBlockersActionResult =
  | (Blockers & { more?: { overdue?: number; bouncedTwice?: number } })
  | ActionError;

export interface ExplainRequestCheck {
  check: CheckResult['check'];
  result: Verdict;
  reasons: string[];
}

export interface ExplainRequestFile {
  name: string;
  state: FileState;
  kind: FileKind;
}

export type ExplainRequestActionResult =
  | {
      ref: string;
      issueKey: string;
      title: string;
      status: VouchStatus;
      statusLabel: string;
      dueDate: string | null;
      dueDisplay: string | null;
      lastCheckedAt: string | null;
      lastCheckedDisplay: string | null;
      overall: Verdict | null;
      checks: ExplainRequestCheck[];
      files: ExplainRequestFile[];
      more?: number;
      proposals: number;
    }
  | ActionError;

export type DraftFollowUpActionResult =
  | { owner: string; items: number; text: string; next?: string }
  | { owners: { owner: string; open: number; overdue: number; refs: string[] }[]; more?: number }
  | ActionError;

export type ReadFileTextActionResult =
  | {
      file: string;
      totalPages: number;
      pages: { n: number; text: string }[];
      truncated: boolean;
      nextPage?: number;
    }
  | ActionError;

export interface ProposeFieldsDisplay {
  date?: string;
  amount?: string;
  total?: string;
  asAt?: string;
  runDate?: string;
  periodStart?: string;
  periodEnd?: string;
}

export type ProposeFieldsActionResult =
  | {
      proposalId: string;
      file: string;
      fields: ProposedFields;
      display: ProposeFieldsDisplay;
      next: string;
    }
  | ActionError;

export interface ReadActionsDeps {
  canBrowseProject: (projectKey: string) => Promise<boolean>;
  canBrowseIssue: (issueKey: string) => Promise<boolean>;
  canAudit?: (issueKey: string) => Promise<boolean>;
  listProjects: () => Promise<string[]>;
  listRequests: () => Promise<Pick<RequestMeta, 'issueKey' | 'ref'>[]>;
  listRequestSummaries: (project: string) => Promise<RequestSummary[]>;
  getRequest: (issueKey: string) => Promise<RequestMeta | null>;
  listFiles: (issueKey: string) => Promise<FileRecord[]>;
  loadPages?: (attachmentId: string, pageCount: number) => Promise<string[] | null>;
  loadPagesByHash?: (sha256: string) => Promise<string[] | null>;
  getLatestRun: (issueKey: string) => Promise<CheckRun | null>;
  listRuns: (issueKey: string, limit?: number) => Promise<CheckRun[]>;
  getSettings: () => Promise<Settings | null>;
  listProposals?: (issueKey: string) => Promise<{ state: string }[]>;
  saveProposal?: (proposal: Proposal) => Promise<void>;
  today?: () => string;
  now?: () => string;
  generateId?: () => string;
}

function defaultDeps(): ReadActionsDeps {
  return {
    canBrowseProject,
    canBrowseIssue,
    canAudit,
    listProjects,
    listRequests,
    listRequestSummaries,
    getRequest,
    listFiles,
    loadPages,
    loadPagesByHash,
    getLatestRun,
    listRuns,
    getSettings,
    listProposals,
    saveProposal,
    today: () => new Date().toISOString().slice(0, 10),
    now: () => new Date().toISOString(),
    generateId: () => randomUUID(),
  };
}

function getToday(deps: ReadActionsDeps): string {
  return deps.today ? deps.today() : new Date().toISOString().slice(0, 10);
}

function asNonEmptyString(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  if (typeof value !== 'object' || value === null) return undefined;
  return value as Record<string, unknown>;
}

function extractFromContextObject(raw: unknown): { issueKey?: string; project?: string } {
  const root = asRecord(raw);
  if (!root) return {};

  const jira = asRecord(root.jira);
  const extension = asRecord(root.extension);
  const extIssue = asRecord(extension?.issue);
  const extProject = asRecord(extension?.project);

  const issueKey =
    asNonEmptyString(jira?.issueKey) ??
    asNonEmptyString(extIssue?.key) ??
    asNonEmptyString(root.issueKey);

  const project =
    asNonEmptyString(jira?.projectKey) ??
    asNonEmptyString(extProject?.key) ??
    asNonEmptyString(root.project) ??
    asNonEmptyString(root.projectKey);

  return { issueKey, project };
}

export function extractRovoContext(
  context: unknown,
  payload?: unknown
): { issueKey?: string; project?: string } {
  const fromPayload = extractFromContextObject(asRecord(payload)?.context);
  const fromArg = extractFromContextObject(context);

  const issueKey = fromPayload.issueKey ?? fromArg.issueKey;
  let project = fromPayload.project ?? fromArg.project;

  if (!project && issueKey && issueKey.includes('-')) {
    project = projectFromIssueKey(issueKey);
  }

  return { issueKey, project };
}

export function replaceIsoDates(text: string): string {
  return text.replace(ISO_DATE_GLOBAL_RE, (match) => formatDisplayDate(match));
}

function isOpenStatus(status: VouchStatus): boolean {
  return status === 'requested' || status === 'needs_changes';
}

function isOverdueItem(summary: RequestSummary, today: string): boolean {
  return summary.dueDate !== null && summary.dueDate < today && isOpenStatus(summary.status);
}

function findClientFixLine(runs: CheckRun[]): string | null {
  const sorted = [...runs].sort((a, b) => b.seq - a.seq);
  const failedSubmit = sorted.find((r) => r.trigger === 'submit' && r.overall === 'fail');
  if (!failedSubmit) return null;

  const failingResults = failedSubmit.results.filter((r) => r.verdict === 'fail');
  const otherResults = failedSubmit.results.filter((r) => r.verdict !== 'fail');
  for (const result of [...failingResults, ...otherResults]) {
    for (const reason of result.reasons) {
      if (reason.audience === 'client' || reason.audience === 'both') {
        const msg = reason.message.trim();
        if (msg.length > 0) {
          return replaceIsoDates(msg);
        }
      }
    }
  }
  return null;
}

async function loadFilePages(file: FileRecord, deps: ReadActionsDeps): Promise<string[]> {
  const pageCount = file.parse?.pageCount ?? 0;
  if (deps.loadPages && pageCount > 0) {
    const pages = await deps.loadPages(file.attachmentId, pageCount);
    if (pages && pages.length > 0) {
      return pages;
    }
  }
  if (deps.loadPagesByHash && file.sha256) {
    const pages = await deps.loadPagesByHash(file.sha256);
    if (pages && pages.length > 0) {
      return pages;
    }
  }
  return [];
}

export async function handleGetEngagementStatus(
  payload: { project?: unknown; context?: unknown } | undefined,
  context: unknown,
  deps: ReadActionsDeps
): Promise<EngagementStatusActionResult> {
  const ctx = extractRovoContext(context, payload);
  const projectInput = asNonEmptyString(payload?.project);

  const resolved = await resolveProject(projectInput, ctx, {
    listProjects: deps.listProjects,
    canBrowseProject: deps.canBrowseProject,
  });
  if ('error' in resolved) {
    return { error: resolved.error };
  }

  if (!(await deps.canBrowseProject(resolved.project))) {
    return NOT_FOUND_ERROR;
  }

  const summaries = await deps.listRequestSummaries(resolved.project);
  const status = engagementStatus(summaries, getToday(deps), resolved.project);

  const more: { byArea?: number; byOwner?: number } = {};
  const byArea =
    status.byArea.length > MAX_LIST_ITEMS
      ? ((more.byArea = status.byArea.length - MAX_LIST_ITEMS),
        status.byArea.slice(0, MAX_LIST_ITEMS))
      : status.byArea;
  const byOwner =
    status.byOwner.length > MAX_LIST_ITEMS
      ? ((more.byOwner = status.byOwner.length - MAX_LIST_ITEMS),
        status.byOwner.slice(0, MAX_LIST_ITEMS))
      : status.byOwner;

  const result: EngagementStatus & { more?: { byArea?: number; byOwner?: number } } = {
    ...status,
    byArea,
    byOwner,
  };
  if (more.byArea !== undefined || more.byOwner !== undefined) {
    result.more = more;
  }
  return result;
}

export async function handleListBlockers(
  payload: { project?: unknown; context?: unknown } | undefined,
  context: unknown,
  deps: ReadActionsDeps
): Promise<ListBlockersActionResult> {
  const ctx = extractRovoContext(context, payload);
  const projectInput = asNonEmptyString(payload?.project);

  const resolved = await resolveProject(projectInput, ctx, {
    listProjects: deps.listProjects,
    canBrowseProject: deps.canBrowseProject,
  });
  if ('error' in resolved) {
    return { error: resolved.error };
  }

  if (!(await deps.canBrowseProject(resolved.project))) {
    return NOT_FOUND_ERROR;
  }

  const summaries = await deps.listRequestSummaries(resolved.project);
  const raw = blockers(summaries, getToday(deps), resolved.project);

  const more: { overdue?: number; bouncedTwice?: number } = {};
  const overdue =
    raw.overdue.length > MAX_LIST_ITEMS
      ? ((more.overdue = raw.overdue.length - MAX_LIST_ITEMS),
        raw.overdue.slice(0, MAX_LIST_ITEMS))
      : raw.overdue;
  const bouncedTwice =
    raw.bouncedTwice.length > MAX_LIST_ITEMS
      ? ((more.bouncedTwice = raw.bouncedTwice.length - MAX_LIST_ITEMS),
        raw.bouncedTwice.slice(0, MAX_LIST_ITEMS))
      : raw.bouncedTwice;

  const result: Blockers & { more?: { overdue?: number; bouncedTwice?: number } } = {
    ...raw,
    overdue,
    bouncedTwice,
  };
  if (more.overdue !== undefined || more.bouncedTwice !== undefined) {
    result.more = more;
  }
  return result;
}

export async function handleExplainRequest(
  payload: { request?: unknown; context?: unknown } | undefined,
  context: unknown,
  deps: ReadActionsDeps
): Promise<ExplainRequestActionResult> {
  const ctx = extractRovoContext(context, payload);
  const requestInput = asNonEmptyString(payload?.request);

  const resolved = await resolveRequest(requestInput, ctx, {
    listRequests: deps.listRequests,
    canBrowseProject: deps.canBrowseProject,
  });
  if ('error' in resolved) {
    return resolved;
  }

  if (!(await deps.canBrowseIssue(resolved.issueKey))) {
    return NOT_FOUND_ERROR;
  }

  const meta = await deps.getRequest(resolved.issueKey);
  if (!meta) {
    return NOT_FOUND_ERROR;
  }

  const [allFiles, latestRun, proposalRecords] = await Promise.all([
    deps.listFiles(resolved.issueKey),
    deps.getLatestRun(resolved.issueKey),
    deps.listProposals ? deps.listProposals(resolved.issueKey) : Promise.resolve([]),
  ]);

  const checks: ExplainRequestCheck[] = (latestRun?.results ?? []).map((r) => ({
    check: r.check,
    result: r.verdict,
    reasons: r.reasons.map((reason) => replaceIsoDates(reason.message)),
  }));

  const visibleFiles = allFiles.slice(0, MAX_LIST_ITEMS);
  const files: ExplainRequestFile[] = await Promise.all(
    visibleFiles.map(async (file) => {
      const textPages = await loadFilePages(file, deps);
      return {
        name: file.displayName,
        state: file.state,
        kind: classifyFile(file, textPages),
      };
    })
  );

  const proposals = proposalRecords.filter((p) => p.state === 'proposed').length;

  const result: Extract<ExplainRequestActionResult, { issueKey: string }> = {
    ref: meta.ref,
    issueKey: meta.issueKey,
    title: meta.title,
    status: meta.status,
    statusLabel: STATUS_LABELS[meta.status],
    dueDate: meta.dueDate ?? null,
    dueDisplay: meta.dueDate ? formatDisplayDate(meta.dueDate) : null,
    lastCheckedAt: latestRun?.at ?? null,
    lastCheckedDisplay: latestRun?.at ? formatDisplayDateTime(latestRun.at) : null,
    overall: latestRun?.overall ?? null,
    checks,
    files,
    proposals,
  };
  if (allFiles.length > MAX_LIST_ITEMS) {
    result.more = allFiles.length - MAX_LIST_ITEMS;
  }
  return result;
}

export async function handleDraftFollowUp(
  payload: { owner?: unknown; project?: unknown; context?: unknown } | undefined,
  context: unknown,
  deps: ReadActionsDeps
): Promise<DraftFollowUpActionResult> {
  const ctx = extractRovoContext(context, payload);
  const projectInput = asNonEmptyString(payload?.project);
  const ownerInput = asNonEmptyString(payload?.owner);

  const resolved = await resolveProject(projectInput, ctx, {
    listProjects: deps.listProjects,
    canBrowseProject: deps.canBrowseProject,
  });
  if ('error' in resolved) {
    return { error: resolved.error };
  }

  if (!(await deps.canBrowseProject(resolved.project))) {
    return NOT_FOUND_ERROR;
  }

  const todayStr = getToday(deps);
  const summaries = await deps.listRequestSummaries(resolved.project);

  if (!ownerInput) {
    const allOwners = engagementStatus(summaries, todayStr, resolved.project).byOwner;
    const owners = allOwners.slice(0, MAX_LIST_ITEMS);
    if (allOwners.length > MAX_LIST_ITEMS) {
      return { owners, more: allOwners.length - MAX_LIST_ITEMS };
    }
    return { owners };
  }

  const distinctOwnersMap = new Map<string, string>();
  for (const s of summaries) {
    const trimmed = s.owner?.trim();
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (!distinctOwnersMap.has(key)) {
      distinctOwnersMap.set(key, trimmed);
    }
  }
  const distinctOwners = Array.from(distinctOwnersMap.values()).sort((a, b) =>
    a.localeCompare(b)
  );

  const queryLower = ownerInput.toLowerCase();
  const exactMatches = distinctOwners.filter((o) => o.toLowerCase() === queryLower);
  const matches =
    exactMatches.length > 0
      ? exactMatches
      : distinctOwners.filter((o) => o.toLowerCase().includes(queryLower));

  if (matches.length > 1) {
    return { error: `Several owners match: ${matches.join(', ')}. Say which one.` };
  }

  const matchedOwner = matches.length === 1 ? matches[0] : ownerInput;
  const matchedLower = matchedOwner.toLowerCase();

  const openItems = summaries.filter(
    (s) => s.owner?.trim().toLowerCase() === matchedLower && isOpenStatus(s.status)
  );

  if (openItems.length === 0) {
    return {
      owner: matchedOwner,
      items: 0,
      text: `Nothing open for ${matchedOwner}.`,
    };
  }

  const bucketOf = (s: RequestSummary): number => {
    if (isOverdueItem(s, todayStr)) return 0;
    if (s.status === 'needs_changes') return 1;
    return 2;
  };

  const ordered = [...openItems].sort((a, b) => {
    const bucketDiff = bucketOf(a) - bucketOf(b);
    if (bucketDiff !== 0) return bucketDiff;
    const dueA = a.dueDate ?? '9999-99-99';
    const dueB = b.dueDate ?? '9999-99-99';
    if (dueA !== dueB) return dueA.localeCompare(dueB);
    return a.ref.localeCompare(b.ref) || a.issueKey.localeCompare(b.issueKey);
  });

  const settings = await deps.getSettings();
  const settingsProject = settings?.projectKey?.trim().toUpperCase();
  const useSettingsEntity =
    Boolean(settings?.entityName?.trim()) &&
    (!settingsProject || settingsProject === resolved.project);
  const entityName = useSettingsEntity ? settings!.entityName!.trim() : resolved.project;

  const itemLines: string[] = [];
  for (let i = 0; i < ordered.length; i += 1) {
    const item = ordered[i];
    const overdue = isOverdueItem(item, todayStr);
    const state = overdue
      ? 'overdue'
      : item.status === 'needs_changes'
        ? 'sent back, needs a fix'
        : 'nothing received yet';
    const duePart = item.dueDate ? ` Due ${formatDisplayDate(item.dueDate)}.` : '';
    let entry = `${i + 1}. ${item.ref} ${item.title}: ${state}.${duePart}`;

    if (item.status === 'needs_changes') {
      const runs = await deps.listRuns(item.issueKey);
      const fix = findClientFixLine(runs);
      if (fix) {
        entry += `\n   To fix: ${fix}`;
      }
    }

    itemLines.push(entry);
  }

  const text = [
    `Hi ${matchedOwner},`,
    '',
    `These items for the ${entityName} audit are still open:`,
    '',
    ...itemLines,
    '',
    'Please reply on each request in the portal. If anything is unclear, tell us.',
    '',
    'Thanks',
  ].join('\n');

  return {
    owner: matchedOwner,
    items: ordered.length,
    text,
    next: "Copy this into an email or a portal reply. Vouch doesn't send messages.",
  };
}


function extractCallerIdentity(raw: unknown): string | undefined {
  const root = asRecord(raw);
  if (!root) return undefined;
  const principal = asRecord(root.principal);
  const user = asRecord(root.user);
  return (
    asNonEmptyString(root.accountId) ??
    asNonEmptyString(principal?.accountId) ??
    asNonEmptyString(root.principal) ??
    asNonEmptyString(user?.accountId) ??
    asNonEmptyString(root.user)
  );
}

function extractAskedBy(context: unknown, payload?: unknown): string {
  return (
    extractCallerIdentity(context) ??
    extractCallerIdentity(asRecord(payload)?.context) ??
    'rovo'
  );
}

function parseOptionalPositiveInt(
  value: unknown
): { ok: true; value: number | undefined } | { ok: false } {
  if (value === undefined || value === null || value === '') {
    return { ok: true, value: undefined };
  }
  if (typeof value === 'number') {
    return Number.isInteger(value) && value >= 1 ? { ok: true, value } : { ok: false };
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) return { ok: true, value: undefined };
    if (!/^\d+$/.test(trimmed)) return { ok: false };
    const parsed = Number(trimmed);
    return Number.isSafeInteger(parsed) && parsed >= 1 ? { ok: true, value: parsed } : { ok: false };
  }
  return { ok: false };
}

function findActiveFileByName(
  files: FileRecord[],
  fileInput: string
): { file: FileRecord } | { activeNames: string } {
  const activeFiles = files.filter((f) => f.state === 'active');
  const query = fileInput.trim().toLowerCase();
  const matched = activeFiles.find((f) => f.displayName.trim().toLowerCase() === query);
  if (matched) {
    return { file: matched };
  }
  const activeNames =
    activeFiles.length > 0 ? activeFiles.map((f) => f.displayName).join(', ') : 'none';
  return { activeNames };
}

export async function handleReadFileText(
  payload:
    | { request?: unknown; file?: unknown; fromPage?: unknown; toPage?: unknown; context?: unknown }
    | undefined,
  context: unknown,
  deps: ReadActionsDeps
): Promise<ReadFileTextActionResult> {
  const ctx = extractRovoContext(context, payload);
  const requestInput = asNonEmptyString(payload?.request);

  const resolved = await resolveRequest(requestInput, ctx, {
    listRequests: deps.listRequests,
    canBrowseProject: deps.canBrowseProject,
  });
  if ('error' in resolved) {
    return resolved;
  }

  if (!deps.canAudit || !(await deps.canAudit(resolved.issueKey))) {
    return NOT_FOUND_ERROR;
  }

  const meta = await deps.getRequest(resolved.issueKey);
  if (!meta) {
    return NOT_FOUND_ERROR;
  }

  const allFiles = await deps.listFiles(resolved.issueKey);
  const fileInput = asNonEmptyString(payload?.file);
  if (!fileInput) {
    const activeFiles = allFiles.filter((f) => f.state === 'active');
    const names =
      activeFiles.length > 0 ? activeFiles.map((f) => f.displayName).join(', ') : 'none';
    return { error: `Specify which file to read. Files on ${meta.ref}: ${names}.` };
  }

  const match = findActiveFileByName(allFiles, fileInput);
  if ('activeNames' in match) {
    return { error: `No file called ${fileInput}. Files on ${meta.ref}: ${match.activeNames}.` };
  }

  const fromParsed = parseOptionalPositiveInt(payload?.fromPage);
  if (!fromParsed.ok) {
    return { error: 'fromPage must be a positive integer.' };
  }
  const toParsed = parseOptionalPositiveInt(payload?.toPage);
  if (!toParsed.ok) {
    return { error: 'toPage must be a positive integer.' };
  }

  const storedPages = await loadFilePages(match.file, deps);
  const totalPages = storedPages.length;
  const start = fromParsed.value ?? 1;
  const end = toParsed.value !== undefined ? Math.min(toParsed.value, totalPages) : totalPages;

  if (totalPages === 0 || start > totalPages || start > end) {
    return {
      file: match.file.displayName,
      totalPages,
      pages: [],
      truncated: false,
    };
  }

  const pages: { n: number; text: string }[] = [];
  let remaining = MAX_READ_FILE_CHARS;
  let truncated = false;
  let nextPage: number | undefined;

  for (let p = start; p <= end; p += 1) {
    const text = storedPages[p - 1] ?? '';
    if (text.length <= remaining) {
      pages.push({ n: p, text });
      remaining -= text.length;
    } else {
      if (pages.length === 0) {
        pages.push({ n: p, text: text.slice(0, MAX_READ_FILE_CHARS) });
        truncated = true;
        if (p < totalPages) {
          nextPage = p + 1;
        }
      } else {
        truncated = true;
        nextPage = p;
      }
      break;
    }
  }

  const result: Extract<ReadFileTextActionResult, { file: string }> = {
    file: match.file.displayName,
    totalPages,
    pages,
    truncated,
  };
  if (nextPage !== undefined) {
    result.nextPage = nextPage;
  }
  return result;
}

function formatProposedFieldsDisplay(fields: ProposedFields): ProposeFieldsDisplay {
  const display: ProposeFieldsDisplay = {};
  if (fields.date !== undefined) {
    display.date = formatDisplayDate(fields.date);
  }
  if (fields.amount !== undefined) {
    display.amount = formatAmountMinor(fields.amount);
  }
  if (fields.total !== undefined) {
    display.total = formatAmountMinor(fields.total);
  }
  if (fields.asAt !== undefined) {
    display.asAt = formatDisplayDate(fields.asAt);
  }
  if (fields.runDate !== undefined) {
    display.runDate = formatDisplayDate(fields.runDate);
  }
  if (fields.periodStart !== undefined) {
    display.periodStart = formatDisplayDate(fields.periodStart);
  }
  if (fields.periodEnd !== undefined) {
    display.periodEnd = formatDisplayDate(fields.periodEnd);
  }
  return display;
}

export async function handleProposeFields(
  payload: { request?: unknown; file?: unknown; fields?: unknown; context?: unknown } | undefined,
  context: unknown,
  deps: ReadActionsDeps
): Promise<ProposeFieldsActionResult> {
  const ctx = extractRovoContext(context, payload);
  const requestInput = asNonEmptyString(payload?.request);

  const resolved = await resolveRequest(requestInput, ctx, {
    listRequests: deps.listRequests,
    canBrowseProject: deps.canBrowseProject,
  });
  if ('error' in resolved) {
    return resolved;
  }

  if (!deps.canAudit || !(await deps.canAudit(resolved.issueKey))) {
    return NOT_FOUND_ERROR;
  }

  const meta = await deps.getRequest(resolved.issueKey);
  if (!meta) {
    return NOT_FOUND_ERROR;
  }

  const allFiles = await deps.listFiles(resolved.issueKey);
  const fileInput = asNonEmptyString(payload?.file);
  if (!fileInput) {
    const activeFiles = allFiles.filter((f) => f.state === 'active');
    const names =
      activeFiles.length > 0 ? activeFiles.map((f) => f.displayName).join(', ') : 'none';
    return { error: `Specify which file to propose fields for. Files on ${meta.ref}: ${names}.` };
  }

  const match = findActiveFileByName(allFiles, fileInput);
  if ('activeNames' in match) {
    return { error: `No file called ${fileInput}. Files on ${meta.ref}: ${match.activeNames}.` };
  }

  const settings = await deps.getSettings();
  const rawFields = typeof payload?.fields === 'string' ? payload.fields : '';
  const validated = validateProposal(meta.kind, rawFields, settings?.dateOrder ?? 'DMY');
  if ('error' in validated) {
    return { error: validated.error };
  }

  const proposal: Proposal = {
    id: deps.generateId ? deps.generateId() : randomUUID(),
    issueKey: meta.issueKey,
    fileId: match.file.attachmentId,
    fileName: match.file.displayName,
    sha256: match.file.sha256,
    fields: validated.fields,
    askedBy: extractAskedBy(context, payload),
    at: deps.now ? deps.now() : new Date().toISOString(),
    state: 'proposed',
  };

  if (deps.saveProposal) {
    await deps.saveProposal(proposal);
  }

  return {
    proposalId: proposal.id,
    file: match.file.displayName,
    fields: validated.fields,
    display: formatProposedFieldsDisplay(validated.fields),
    next: 'Ask an auditor to confirm these in the Vouch evidence panel.',
  };
}

export async function getEngagementStatus(
  payload: { project?: unknown; context?: unknown } | undefined,
  context?: unknown
): Promise<EngagementStatusActionResult> {
  return handleGetEngagementStatus(payload, context, defaultDeps());
}

export async function listBlockers(
  payload: { project?: unknown; context?: unknown } | undefined,
  context?: unknown
): Promise<ListBlockersActionResult> {
  return handleListBlockers(payload, context, defaultDeps());
}

export async function explainRequest(
  payload: { request?: unknown; context?: unknown } | undefined,
  context?: unknown
): Promise<ExplainRequestActionResult> {
  return handleExplainRequest(payload, context, defaultDeps());
}

export async function draftFollowUp(
  payload: { owner?: unknown; project?: unknown; context?: unknown } | undefined,
  context?: unknown
): Promise<DraftFollowUpActionResult> {
  return handleDraftFollowUp(payload, context, defaultDeps());
}

export async function readFileText(
  payload:
    | { request?: unknown; file?: unknown; fromPage?: unknown; toPage?: unknown; context?: unknown }
    | undefined,
  context?: unknown
): Promise<ReadFileTextActionResult> {
  return handleReadFileText(payload, context, defaultDeps());
}

export async function proposeFields(
  payload: { request?: unknown; file?: unknown; fields?: unknown; context?: unknown } | undefined,
  context?: unknown
): Promise<ProposeFieldsActionResult> {
  return handleProposeFields(payload, context, defaultDeps());
}
