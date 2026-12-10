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

export function filesIndexKey(issueKey: string): string {
  return `files:${issueKey}`;
}

export function runKey(issueKey: string, seq: number): string {
  return `run:${issueKey}:${seq}`;
}

export function latestRunKey(issueKey: string): string {
  return `run:${issueKey}:latest`;
}
