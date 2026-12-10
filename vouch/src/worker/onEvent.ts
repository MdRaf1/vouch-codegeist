import { Queue } from '@forge/events';
import type { Trigger } from '../domain/types';
import { shouldHandle } from '../lib/events';
import { getIssueKeyById } from '../lib/jsm';
import { getSettings } from '../store/repo';
import type { CheckJob } from './pipeline';

export const DEFAULT_PROJECT_KEY = 'VCH';
export const QUEUE_KEY = 'vouch-checks';

export interface JiraTriggerEvent {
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

export interface OnEventDeps {
  getProjectKey: () => Promise<string>;
  getIssueKeyById: (issueId: string) => Promise<string | undefined>;
  enqueue: (issueKey: string, trigger: Trigger) => Promise<CheckJob>;
}

const queue = new Queue<CheckJob>({ key: QUEUE_KEY });

export async function enqueue(issueKey: string, trigger: Trigger): Promise<CheckJob> {
  const body: CheckJob = {
    issueKey,
    seq: Date.now(),
    trigger,
  };
  await queue.push({
    body,
    concurrency: { key: issueKey, limit: 1 },
  });
  return body;
}

export async function handleJiraEvent(
  event: JiraTriggerEvent,
  deps: OnEventDeps
): Promise<void> {
  if (event.selfGenerated) {
    return;
  }

  let issueKey = event.issue?.key;
  if (!issueKey && event.attachment?.issueId) {
    issueKey = await deps.getIssueKeyById(event.attachment.issueId);
  }

  const projectKey = await deps.getProjectKey();
  if (!shouldHandle({ issue: { key: issueKey }, selfGenerated: event.selfGenerated }, projectKey)) {
    return;
  }

  const resolvedKey = issueKey as string;
  await deps.enqueue(resolvedKey, 'upload');
}

export async function handler(event: JiraTriggerEvent): Promise<void> {
  await handleJiraEvent(event, {
    getProjectKey: async () => (await getSettings())?.projectKey ?? DEFAULT_PROJECT_KEY,
    getIssueKeyById,
    enqueue,
  });
}
