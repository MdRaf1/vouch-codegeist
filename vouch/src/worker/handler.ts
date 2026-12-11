import type { AsyncEvent } from '@forge/events';
import { runDemoLoadJobDefault, type DemoLoadJob } from '../lib/demo';
import {
  downloadAttachment,
  listAttachments,
  postCustomerComment,
  setStatus,
} from '../lib/jsm';
import {
  getLatestRun,
  getRequest,
  getSettings,
  listFiles,
  loadPages,
  loadPagesByHash,
  saveFile,
  savePages,
  savePagesByHash,
  saveRequest,
  saveRun,
} from '../store/repo';
import { processJob, type CheckJob } from './pipeline';

export type WorkerJob = CheckJob | DemoLoadJob;

function isDemoLoadJob(body: unknown): body is DemoLoadJob {
  return Boolean(body && typeof body === 'object' && 'type' in body && (body as { type?: unknown }).type === 'demo-load');
}

export async function handler(event: AsyncEvent<WorkerJob>): Promise<void> {
  if (isDemoLoadJob(event.body)) {
    await runDemoLoadJobDefault(event.body);
    return;
  }

  await processJob(event.body, {
    repo: {
      getSettings,
      getRequest,
      getLatestRun,
      saveRequest,
      listFiles,
      saveFile,
      savePages,
      loadPages,
      savePagesByHash,
      loadPagesByHash,
      saveRun,
    },
    listAttachments,
    downloadAttachment,
    setStatus,
    postCustomerComment,
  });
}
