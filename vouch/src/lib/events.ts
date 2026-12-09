export interface JiraIssueEvent {
  issue?: {
    key?: string;
  };
  selfGenerated?: boolean;
}

export function shouldHandle(event: JiraIssueEvent, projectKey: string): boolean {
  if (event.selfGenerated) {
    return false;
  }
  const issueKey = event.issue?.key;
  if (!issueKey || !projectKey) {
    return false;
  }
  return issueKey.startsWith(`${projectKey}-`);
}

export function jobKey(issueKey: string, sequence: number): string {
  return `job:${issueKey}:${sequence}`;
}
