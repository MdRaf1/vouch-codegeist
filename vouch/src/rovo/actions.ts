import api, { route } from '@forge/api';
import type { FileRecord } from '../domain/types';
import { listFiles } from '../store/repo';

export type RequestSummaryResult =
  | { issueKey: string; files: number; pages: number }
  | { error: 'not found or no access' };

export interface RovoActionDeps {
  requestJiraAsUser: (issueKey: string) => Promise<{ status: number }>;
  listFiles: (issueKey: string) => Promise<FileRecord[]>;
}

const NOT_FOUND_ERROR: RequestSummaryResult = { error: 'not found or no access' };

export async function handleGetRequestSummary(
  payload: { issueKey?: unknown },
  deps: RovoActionDeps
): Promise<RequestSummaryResult> {
  const issueKey = typeof payload?.issueKey === 'string' ? payload.issueKey.trim() : '';
  if (!issueKey) {
    return NOT_FOUND_ERROR;
  }

  const response = await deps.requestJiraAsUser(issueKey);
  if (response.status !== 200) {
    return NOT_FOUND_ERROR;
  }

  const allFiles = await deps.listFiles(issueKey);
  const activeFiles = allFiles.filter((f) => f.state === 'active');
  const pages = activeFiles.reduce((sum, file) => sum + (file.parse?.pageCount ?? 0), 0);

  return {
    issueKey,
    files: activeFiles.length,
    pages,
  };
}

export async function getRequestSummary(
  payload: { issueKey?: unknown }
): Promise<RequestSummaryResult> {
  return handleGetRequestSummary(payload, {
    requestJiraAsUser: (issueKey) =>
      api.asUser().requestJira(route`/rest/api/3/issue/${issueKey}?fields=summary`),
    listFiles,
  });
}
