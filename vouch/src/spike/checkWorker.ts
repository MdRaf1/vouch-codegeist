import type { AsyncEvent } from '@forge/events';
import { jobKey } from '../lib/events';
import { classifyFile } from '../lib/files';
import {
  downloadAttachment,
  listAttachments,
  postCustomerComment,
  setStatus,
  type JiraAttachment,
} from '../lib/jsm';
import { extractPdfPages, looksScanned } from '../lib/pdf';
import {
  loadResult,
  savePages,
  saveResult,
  type SpikeFileResult,
  type SpikeResult,
  type VouchStore,
} from '../lib/store';
import type { CheckJobBody } from './onUpload';

const TARGET_STATUS = 'Pending';

export interface CheckWorkerDeps {
  store: Pick<VouchStore, 'savePages' | 'saveResult' | 'loadResult'>;
  listAttachments: (issueKey: string) => Promise<JiraAttachment[]>;
  downloadAttachment: (id: string) => Promise<Uint8Array>;
  setStatus: (issueKey: string, statusName: string) => Promise<void>;
  postCustomerComment: (
    issueKey: string,
    text: string,
    route: 'servicedesk' | 'property'
  ) => Promise<{ ok: boolean; status: number }>;
}

function buildCommentSummary(files: SpikeFileResult[]): string {
  if (files.length === 1) {
    const f = files[0];
    return `Vouch spike: read ${f.pages} pages from ${f.name}.`;
  }
  const parts = files.map((f) => `read ${f.pages} pages from ${f.name}`);
  return `Vouch spike: ${parts.join('; ')}.`;
}

export async function processCheckJob(
  job: CheckJobBody,
  deps: CheckWorkerDeps
): Promise<SpikeResult | undefined> {
  const { issueKey, sequence, eventType } = job;
  const key = jobKey(issueKey, sequence);
  console.log(`[checkWorker] starting ${key}`, { eventType });

  const attachments = await deps.listAttachments(issueKey);
  const pdfAttachments: JiraAttachment[] = [];

  for (const att of attachments) {
    const kind = classifyFile(att.filename, att.mimeType, att.size);
    if (kind === 'pdf') {
      pdfAttachments.push(att);
    } else {
      console.log(`[checkWorker] skipping attachment ${att.id} (${att.filename}): kind=${kind}, size=${att.size}`);
    }
  }

  if (pdfAttachments.length === 0) {
    console.log(`[checkWorker] ${key}: no eligible PDF attachments on ${issueKey}`);
    return undefined;
  }

  const previous = await deps.store.loadResult(issueKey);
  if (previous) {
    const prevIds = new Set(previous.files.map((f) => f.id));
    const allAlreadyChecked =
      pdfAttachments.length === prevIds.size &&
      pdfAttachments.every((att) => prevIds.has(att.id));
    if (allAlreadyChecked) {
      console.log(`[checkWorker] ${key}: attachments already checked, skipping duplicate comment`);
      return previous;
    }
  }

  const files: SpikeFileResult[] = [];
  for (const att of pdfAttachments) {
    const bytes = await deps.downloadAttachment(att.id);
    const pages = await extractPdfPages(bytes);
    await deps.store.savePages(att.id, pages);
    const scanned = pages.length === 0 || pages.every((p) => looksScanned(p));
    files.push({
      id: att.id,
      name: att.filename,
      pages: pages.length,
      scanned,
    });
    console.log(`[checkWorker] parsed ${att.filename} (id=${att.id}): ${pages.length} pages, scanned=${scanned}`);
  }

  const result: SpikeResult = {
    issueKey,
    files,
    checkedAt: new Date().toISOString(),
  };
  await deps.store.saveResult(result);

  try {
    await deps.setStatus(issueKey, TARGET_STATUS);
    console.log(`[checkWorker] setStatus(${issueKey}, "${TARGET_STATUS}") succeeded`);
  } catch (err) {
    console.error(`[checkWorker] setStatus(${issueKey}, "${TARGET_STATUS}") failed:`, err);
  }

  const summary = buildCommentSummary(files);
  const servicedeskRes = await deps.postCustomerComment(
    issueKey,
    `${summary} [route: servicedesk]`,
    'servicedesk'
  );
  const propertyRes = await deps.postCustomerComment(
    issueKey,
    `${summary} [route: property]`,
    'property'
  );
  console.log('[checkWorker] comment route statuses:', {
    issueKey,
    jobKey: key,
    servicedesk: servicedeskRes,
    property: propertyRes,
  });

  return result;
}

export async function handler(event: AsyncEvent<CheckJobBody>): Promise<void> {
  await processCheckJob(event.body, {
    store: { savePages, saveResult, loadResult },
    listAttachments,
    downloadAttachment,
    setStatus,
    postCustomerComment,
  });
}
