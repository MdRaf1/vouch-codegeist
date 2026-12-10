import type { AsyncEvent } from '@forge/events';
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

export async function handler(event: AsyncEvent<CheckJob>): Promise<void> {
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
