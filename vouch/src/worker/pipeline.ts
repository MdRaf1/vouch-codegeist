import { createHash } from 'node:crypto';
import { RULE_VERSION, runChecks } from '../domain/checks';
import { extractDocs } from '../domain/extract';
import { stripJiraDuplicateSuffix } from '../domain/parse';
import { chunkTextPages, parseSpreadsheetBuffer } from '../domain/sheet';
import type {
  CheckRun,
  FileRecord,
  FileState,
  RequestMeta,
  Settings,
  Trigger,
  VouchStatus,
} from '../domain/types';
import type { JiraAttachment } from '../lib/jsm';
import { extractPdfPages as defaultExtractPdfPages, looksScanned } from '../lib/pdf';
import type { VouchRepo } from '../store/repo';

const MAX_FILE_BYTES = 10 * 1024 * 1024;

const DEFAULT_SETTINGS: Settings = {
  projectKey: '',
  serviceDeskId: '',
  requestTypeId: '',
  entityName: '',
  periodStart: '',
  periodEnd: '',
  currency: 'USD',
  amountToleranceMinor: 0,
  dateOrder: 'DMY',
  statusMap: {},
};

export type CheckJob = {
  issueKey: string;
  seq: number;
  trigger: Trigger;
}

export interface PipelineDeps {
  repo: Pick<
    VouchRepo,
    | 'getSettings'
    | 'getRequest'
    | 'getLatestRun'
    | 'saveRequest'
    | 'listFiles'
    | 'saveFile'
    | 'savePages'
    | 'loadPages'
    | 'savePagesByHash'
    | 'loadPagesByHash'
    | 'saveRun'
  >;
  listAttachments: (issueKey: string) => Promise<JiraAttachment[]>;
  downloadAttachment: (id: string) => Promise<Uint8Array>;
  setStatus: (issueKey: string, targetStatusName: string) => Promise<'done' | 'already' | 'no-match'>;
  postCustomerComment: (
    issueKey: string,
    text: string
  ) => Promise<{ ok: boolean; status: number }>;
  extractPdfPages?: (bytes: Uint8Array) => Promise<string[]>;
  now?: () => string;
}

function sha256Hex(data: Uint8Array | string): string {
  return createHash('sha256').update(data).digest('hex');
}

type AttachmentFormat = 'pdf' | 'spreadsheet' | 'txt' | 'unsupported';

function detectAttachmentFormat(filename: string, mimeType: string): AttachmentFormat {
  const lowerName = filename.toLowerCase();
  const lowerMime = mimeType.toLowerCase();
  if (lowerMime === 'application/pdf' || lowerName.endsWith('.pdf')) {
    return 'pdf';
  }
  if (
    lowerName.endsWith('.xlsx') ||
    lowerName.endsWith('.xls') ||
    lowerName.endsWith('.ods') ||
    lowerName.endsWith('.csv') ||
    lowerMime === 'text/csv' ||
    lowerMime === 'application/csv' ||
    lowerMime.includes('spreadsheet') ||
    lowerMime.includes('excel')
  ) {
    return 'spreadsheet';
  }
  if (lowerName.endsWith('.txt') || lowerMime === 'text/plain') {
    return 'txt';
  }
  return 'unsupported';
}

export function fingerprint(run: CheckRun): string {
  const hashes = run.files
    .filter((f) => f.state === 'active')
    .map((f) => f.sha256)
    .sort();
  const codes = run.results
    .flatMap((r) => r.reasons.map((reason) => reason.code))
    .sort();
  return sha256Hex(JSON.stringify({ hashes, codes, overall: run.overall }));
}

export function formatSubmitComment(run: CheckRun): string {
  if (run.overall === 'pass') {
    return 'Submitted. All checks passed. The auditor will review your files.';
  }
  if (run.overall === 'review') {
    return 'Submitted. Some items need a manual check by the auditor.';
  }
  const clientReasons = run.results
    .flatMap((r) => r.reasons)
    .filter((r) => r.audience === 'client' || r.audience === 'both');
  const hasSpecificUnreadableReason = clientReasons.some(
    (r) => r.code === 'SCANNED_PDF' || r.code === 'UNREADABLE_FILE'
  );
  const reasons = hasSpecificUnreadableReason
    ? clientReasons.filter((r) => r.code !== 'NOT_FOUND_YET')
    : clientReasons;
  return (
    `We checked your files and found ${reasons.length} ${reasons.length === 1 ? 'thing' : 'things'} to fix:\n` +
    reasons.map((r, i) => `${i + 1}. ${r.message}`).join('\n')
  );
}

const RESETTABLE_ON_CHANGE: ReadonlySet<VouchStatus> = new Set([
  'submitted',
  'ready_review',
  'ready_manual',
  'needs_changes',
]);

const RECHECK_UPDATABLE_STATUSES: ReadonlySet<VouchStatus> = new Set([
  'submitted',
  'ready_review',
  'ready_manual',
]);

function activeFilesSignature(
  files: { attachmentId: string; sha256: string; state: FileState }[]
): string {
  return files
    .filter((f) => f.state === 'active')
    .map((f) => `${f.attachmentId}:${f.sha256}`)
    .sort()
    .join('|');
}

async function trySetStatus(
  setStatusFn: PipelineDeps['setStatus'],
  issueKey: string,
  targetStatus: string | undefined
): Promise<void> {
  if (!targetStatus) return;
  try {
    const res = await setStatusFn(issueKey, targetStatus);
    if (res === 'no-match') {
      console.warn(`[worker] setStatus(${issueKey}, "${targetStatus}"): no-match`);
    }
  } catch (err) {
    console.error(`[worker] setStatus(${issueKey}, "${targetStatus}") failed:`, err);
  }
}

export async function processJob(
  job: CheckJob,
  deps: PipelineDeps
): Promise<'saved' | 'stale' | 'ignored'> {
  const now = deps.now ?? (() => new Date().toISOString());
  const extractPages = deps.extractPdfPages ?? defaultExtractPdfPages;

  const meta = await deps.repo.getRequest(job.issueKey);
  if (!meta) {
    return 'ignored';
  }

  const settings = (await deps.repo.getSettings()) ?? DEFAULT_SETTINGS;
  const jiraAttachments = await deps.listAttachments(job.issueKey);
  const existingFiles = await deps.repo.listFiles(job.issueKey);

  const existingById = new Map<string, FileRecord>(
    existingFiles.map((f) => [f.attachmentId, f])
  );
  const jiraIds = new Set(jiraAttachments.map((a) => a.id));

  // Build sha256 parse cache from already-parsed records on this issue.
  const parseCacheByHash = new Map<string, NonNullable<FileRecord['parse']>>();
  for (const file of existingFiles) {
    if (file.sha256 && file.parse && !file.parse.error) {
      parseCacheByHash.set(file.sha256, file.parse);
    }
  }
  const inMemoryPagesByHash = new Map<string, string[]>();

  // Mark records whose attachment no longer exists in Jira as deleted.
  const updatedFiles: FileRecord[] = [];
  for (const existing of existingFiles) {
    if (!jiraIds.has(existing.attachmentId)) {
      if (existing.state !== 'deleted') {
        const deletedRecord: FileRecord = { ...existing, state: 'deleted' };
        await deps.repo.saveFile(deletedRecord);
        updatedFiles.push(deletedRecord);
      } else {
        updatedFiles.push(existing);
      }
    }
  }

  // Sync current Jira attachments and parse any active unparsed files.
  for (const att of jiraAttachments) {
    let record = existingById.get(att.id);
    let dirty = false;

    if (!record) {
      record = {
        attachmentId: att.id,
        issueKey: job.issueKey,
        displayName: stripJiraDuplicateSuffix(att.filename),
        sha256: '',
        mime: att.mimeType,
        size: att.size,
        state: 'active',
        uploadedAt: now(),
      };
      dirty = true;
    }

    if (record.state === 'active' && !record.parse) {
      if (record.size > MAX_FILE_BYTES) {
        record = {
          ...record,
          parse: {
            pageCount: 0,
            scannedPages: [],
            docs: [],
            error: 'too large',
            parsedAt: now(),
          },
        };
        dirty = true;
      } else {
        const format = detectAttachmentFormat(att.filename, att.mimeType);
        if (format === 'unsupported') {
          record = {
            ...record,
            parse: {
              pageCount: 0,
              scannedPages: [],
              docs: [],
              error: 'unsupported type',
              parsedAt: now(),
            },
          };
          dirty = true;
        } else {
          const bytes = await deps.downloadAttachment(att.id);
          const hash = sha256Hex(bytes);
          const cachedParse = parseCacheByHash.get(hash);

          if (cachedParse) {
            record = {
              ...record,
              sha256: hash,
              parse: {
                ...cachedParse,
                parsedAt: now(),
              },
            };
            dirty = true;
          } else {
            try {
              let parsed: NonNullable<FileRecord['parse']>;
              if (format === 'pdf') {
                const pages = await extractPages(bytes);
                const scannedPages: number[] = [];
                for (let i = 0; i < pages.length; i += 1) {
                  if (looksScanned(pages[i])) {
                    scannedPages.push(i + 1);
                  }
                }
                const docs = extractDocs(pages, scannedPages, settings.dateOrder);
                await deps.repo.savePages(att.id, pages);
                await deps.repo.savePagesByHash(hash, pages);
                inMemoryPagesByHash.set(hash, pages);
                parsed = {
                  pageCount: pages.length,
                  scannedPages,
                  docs,
                  parsedAt: now(),
                };
              } else if (format === 'spreadsheet') {
                const { sheets, textPages } = parseSpreadsheetBuffer(
                  bytes,
                  att.filename || att.mimeType,
                  settings.dateOrder
                );
                await deps.repo.savePages(att.id, textPages);
                await deps.repo.savePagesByHash(hash, textPages);
                inMemoryPagesByHash.set(hash, textPages);
                parsed = {
                  pageCount: textPages.length,
                  scannedPages: [],
                  docs: [],
                  sheets,
                  parsedAt: now(),
                };
              } else {
                const rawText = new TextDecoder('utf-8').decode(bytes);
                const textPages = chunkTextPages(rawText);
                const docs = extractDocs(textPages, [], settings.dateOrder);
                await deps.repo.savePages(att.id, textPages);
                await deps.repo.savePagesByHash(hash, textPages);
                inMemoryPagesByHash.set(hash, textPages);
                parsed = {
                  pageCount: textPages.length,
                  scannedPages: [],
                  docs,
                  parsedAt: now(),
                };
              }
              parseCacheByHash.set(hash, parsed);
              record = {
                ...record,
                sha256: hash,
                parse: parsed,
              };
            } catch (err) {
            record = {
              ...record,
              sha256: hash,
              parse: {
                pageCount: 0,
                scannedPages: [],
                docs: [],
                error: err instanceof Error ? err.message : 'parse failed',
                parsedAt: now(),
              },
            };
            }
            dirty = true;
          }
        }
      }
    }

    if (dirty) {
      await deps.repo.saveFile(record);
    }
    updatedFiles.push(record);
  }

  // Load cached page text per active parsed file.
  const pagesByFile: Record<string, string[]> = {};
  for (const file of updatedFiles) {
    if (file.state !== 'active') continue;
    if (!file.parse || file.parse.error) continue;

    let pages: string[] | null = file.sha256 ? (inMemoryPagesByHash.get(file.sha256) ?? null) : null;
    if (pages === null && file.sha256) {
      pages = await deps.repo.loadPagesByHash(file.sha256);
    }
    if (pages === null) {
      pages = await deps.repo.loadPages(file.attachmentId, file.parse.pageCount);
    }

    if (pages !== null) {
      pagesByFile[file.attachmentId] = pages;
    }
  }

  const { lines, results, warnings, overall } = runChecks(
    meta,
    updatedFiles,
    pagesByFile,
    settings
  );

  let reopenChange: { reason: 'new_file' | 'deleted_file'; files: string[] } | null = null;
  if (meta.status === 'accepted' && meta.snapshot) {
    const snapshotHashes = meta.snapshot.fileHashes;
    const newActiveFiles = updatedFiles.filter(
      (f) =>
        f.state === 'active' &&
        (!Object.prototype.hasOwnProperty.call(snapshotHashes, f.attachmentId) ||
          snapshotHashes[f.attachmentId] !== f.sha256)
    );
    const deletedSnapshotFiles: string[] = [];
    for (const snapshotAttId of Object.keys(snapshotHashes)) {
      if (!jiraIds.has(snapshotAttId)) {
        const fileRec = updatedFiles.find((f) => f.attachmentId === snapshotAttId);
        deletedSnapshotFiles.push(fileRec?.displayName ?? snapshotAttId);
      }
    }
    if (newActiveFiles.length > 0) {
      reopenChange = {
        reason: 'new_file',
        files: newActiveFiles.map((f) => f.displayName),
      };
    } else if (deletedSnapshotFiles.length > 0) {
      reopenChange = {
        reason: 'deleted_file',
        files: deletedSnapshotFiles,
      };
    }
  }

  const run: CheckRun = {
    id: `${job.issueKey}:${job.seq}`,
    issueKey: job.issueKey,
    seq: job.seq,
    trigger: reopenChange ? 'reopen' : job.trigger,
    at: now(),
    ruleVersion: RULE_VERSION,
    files: updatedFiles.map((f) => ({
      attachmentId: f.attachmentId,
      sha256: f.sha256,
      state: f.state,
    })),
    lines,
    results,
    warnings,
    overall,
  };

  const prevRun = await deps.repo.getLatestRun(job.issueKey);
  const isPendingSubmit = job.trigger === 'submit' && meta.status === 'submitted';
  if (prevRun && run.seq < prevRun.seq) {
    if (isPendingSubmit) {
      // A late upload/comment webhook ran out of order with a higher seq while submit is still pending.
      // Never drop the pending submit as stale; advance seq past prevRun and finalize the submit.
      run.seq = prevRun.seq + 1;
      run.id = `${job.issueKey}:${run.seq}`;
    } else {
      console.warn(
        `[worker] skipping stale job ${job.issueKey} trigger=${job.trigger} seq=${job.seq} < latest=${prevRun.seq}`
      );
      return 'stale';
    }
  }

  if (reopenChange && meta.snapshot) {
    const nextStatus: VouchStatus = run.overall === 'pass' ? 'ready_review' : 'ready_manual';
    const { snapshot: prevSnapshot, submittedAt: _prevSubmittedAt, ...restMeta } = meta;
    const updatedMeta: RequestMeta = {
      ...restMeta,
      status: nextStatus,
      snapshotHistory: [...(meta.snapshotHistory ?? []), prevSnapshot],
      reopened: {
        at: now(),
        reason: reopenChange.reason,
        files: reopenChange.files,
      },
      changedAfterSubmit: false,
    };
    await deps.repo.saveRequest(updatedMeta);
    const saveOutcome = await deps.repo.saveRun(run);
    if (saveOutcome === 'stale') {
      return 'stale';
    }
    await trySetStatus(deps.setStatus, job.issueKey, settings.statusMap[nextStatus]);
    return 'saved';
  }

  if (job.trigger === 'submit' && meta.status !== 'accepted') {
    const nextStatus: VouchStatus =
      run.overall === 'pass'
        ? 'ready_review'
        : run.overall === 'review'
          ? 'ready_manual'
          : 'needs_changes';

    const fp = fingerprint(run);
    const shouldPost = fp !== meta.lastPostedFingerprint;

    const { submittedAt: _prevSubmittedAt, ...restMeta } = meta;
    const updatedMeta: RequestMeta = {
      ...restMeta,
      status: nextStatus,
      changedAfterSubmit: false,
    };

    // 1. Persist KVS state FIRST so the panel always exits "Submitted" / "Checking…"
    await deps.repo.saveRequest(updatedMeta);
    const saveOutcome = await deps.repo.saveRun(run);
    if (saveOutcome === 'stale') {
      return 'stale';
    }

    // 2. Best-effort Jira side effects (never block or roll back KVS state)
    if (shouldPost) {
      try {
        const commentRes = await deps.postCustomerComment(job.issueKey, formatSubmitComment(run));
        if (commentRes.ok) {
          await deps.repo.saveRequest({
            ...updatedMeta,
            lastPostedFingerprint: fp,
          });
        } else {
          console.warn(
            `[worker] postCustomerComment(${job.issueKey}) returned ${commentRes.status}`
          );
        }
      } catch (err) {
        console.error(`[worker] postCustomerComment(${job.issueKey}) failed:`, err);
      }
    }

    await trySetStatus(deps.setStatus, job.issueKey, settings.statusMap[nextStatus]);
    return 'saved';
  }

  if (
    (job.trigger === 'confirm' || job.trigger === 'recheck') &&
    RECHECK_UPDATABLE_STATUSES.has(meta.status)
  ) {
    const nextStatus: VouchStatus = run.overall === 'pass' ? 'ready_review' : 'ready_manual';
    if (nextStatus !== meta.status) {
      const { submittedAt: _prevSubmittedAt, ...restMeta } = meta;
      await deps.repo.saveRequest({
        ...restMeta,
        status: nextStatus,
      });
    }
    const saveOutcome = await deps.repo.saveRun(run);
    if (saveOutcome === 'stale') {
      return 'stale';
    }
    if (nextStatus !== meta.status) {
      await trySetStatus(deps.setStatus, job.issueKey, settings.statusMap[nextStatus]);
    }
    return 'saved';
  }

  // Trigger is upload / withdraw:
  // If files changed after a prior submit (and not accepted), reset status to requested without touching Jira status.
  if (
    (job.trigger === 'upload' || job.trigger === 'withdraw') &&
    RESETTABLE_ON_CHANGE.has(meta.status)
  ) {
    const activeFilesChanged = prevRun
      ? activeFilesSignature(prevRun.files) !== activeFilesSignature(run.files)
      : job.trigger === 'withdraw' || run.files.some((f) => f.state === 'active');
    if (activeFilesChanged) {
      const { submittedAt: _prevSubmittedAt, ...restMeta } = meta;
      await deps.repo.saveRequest({
        ...restMeta,
        status: 'requested',
        changedAfterSubmit: true,
      });
    }
  }

  const saveOutcome = await deps.repo.saveRun(run);
  if (saveOutcome === 'stale') {
    return 'stale';
  }

  return 'saved';
}
