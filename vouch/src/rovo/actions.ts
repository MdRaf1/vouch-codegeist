import api, { route } from '@forge/api';
import { loadResult, type SpikeResult } from '../lib/store';

export type RequestSummaryResult =
  | { issueKey: string; files: number; pages: number }
  | { error: 'not found or no access' };

export interface RovoActionDeps {
  requestJiraAsUser: (issueKey: string) => Promise<{ status: number }>;
  loadResult: (issueKey: string) => Promise<SpikeResult | undefined>;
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

  const stored = await deps.loadResult(issueKey);
  const files = stored && Array.isArray(stored.files) ? stored.files : [];
  const pages = files.reduce((sum, file) => sum + file.pages, 0);

  return {
    issueKey,
    files: files.length,
    pages,
  };
}

export async function getRequestSummary(
  payload: { issueKey?: unknown }
): Promise<RequestSummaryResult> {
  return handleGetRequestSummary(payload, {
    requestJiraAsUser: (issueKey) =>
      api.asUser().requestJira(route`/rest/api/3/issue/${issueKey}?fields=summary`),
    loadResult,
  });
}
