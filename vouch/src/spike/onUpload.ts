import { Queue } from '@forge/events';
import { shouldHandle } from '../lib/events';
import { getIssueKeyById } from '../lib/jsm';
import { nextSequence, type VouchStore } from '../lib/store';

export const PROJECT_KEY = 'VCH';
export const QUEUE_KEY = 'vouch-checks';

export interface UploadTriggerEvent {
  eventType?: string;
  selfGenerated?: boolean;
  issue?: {
    id?: string;
    key?: string;
  };
  attachment?: {
    id?: string;
    issueId?: string;
    fileName?: string;
  };
}

export type CheckJobBody = {
  issueKey: string;
  sequence: number;
  eventType?: string;
};

export interface OnUploadDeps {
  projectKey: string;
  store: Pick<VouchStore, 'nextSequence'>;
  pushJob: (body: CheckJobBody) => Promise<void>;
  getIssueKeyById: (issueId: string) => Promise<string | undefined>;
}

export async function handleUploadEvent(
  event: UploadTriggerEvent,
  deps: OnUploadDeps
): Promise<void> {
  console.log('[onUpload] received event:', {
    eventType: event.eventType,
    selfGenerated: event.selfGenerated,
    issueKey: event.issue?.key,
    attachmentIssueId: event.attachment?.issueId,
  });

  if (event.selfGenerated) {
    console.log('[onUpload] ignored self-generated event');
    return;
  }

  let issueKey = event.issue?.key;
  if (!issueKey && event.attachment?.issueId) {
    issueKey = await deps.getIssueKeyById(event.attachment.issueId);
  }

  if (!shouldHandle({ issue: { key: issueKey }, selfGenerated: event.selfGenerated }, deps.projectKey)) {
    console.log('[onUpload] ignored event outside project', {
      issueKey,
      projectKey: deps.projectKey,
    });
    return;
  }

  const resolvedKey = issueKey as string;
  const sequence = await deps.store.nextSequence(resolvedKey);
  await deps.pushJob({
    issueKey: resolvedKey,
    sequence,
    eventType: event.eventType,
  });
  console.log('[onUpload] enqueued check job:', {
    issueKey: resolvedKey,
    sequence,
    eventType: event.eventType,
  });
}

const queue = new Queue<CheckJobBody>({ key: QUEUE_KEY });

export async function handler(event: UploadTriggerEvent): Promise<void> {
  await handleUploadEvent(event, {
    projectKey: PROJECT_KEY,
    store: { nextSequence },
    getIssueKeyById,
    pushJob: async (body) => {
      await queue.push({
        body,
        concurrency: { key: body.issueKey, limit: 1 },
      });
    },
  });
}
