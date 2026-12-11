export const SETTINGS_KEY = 'settings';
export const REQUESTS_INDEX_KEY = 'reqs';

export function requestKey(issueKey: string): string {
  return `req:${issueKey}`;
}

export function fileKey(attachmentId: string): string {
  return `file:${attachmentId}`;
}

export function pageKey(attachmentId: string, pageNumber: number): string {
  return `file:${attachmentId}:page:${pageNumber}`;
}

export function hashPagesCountKey(sha256: string): string {
  return `pages:${sha256}:count`;
}

export function hashPageKey(sha256: string, pageNumber: number): string {
  return `pages:${sha256}:page:${pageNumber}`;
}

export function filesIndexKey(issueKey: string): string {
  return `files:${issueKey}`;
}

export function runKey(issueKey: string, seq: number): string {
  return `run:${issueKey}:${seq}`;
}

export function latestRunKey(issueKey: string): string {
  return `run:${issueKey}:latest`;
}

export function runsIndexKey(issueKey: string): string {
  return `runs:${issueKey}`;
}

export function summaryKey(issueKey: string): string {
  return `sum:${issueKey}`;
}

export function proposalsKey(issueKey: string): string {
  return `proposals:${issueKey}`;
}

export function demoProgressKey(projectKey: string): string {
  return `demo:progress:${projectKey.trim().toUpperCase()}`;
}
