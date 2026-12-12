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
  const issueKey = event.issue?.key?.trim();
  const normalizedProject = projectKey.trim().toUpperCase();
  if (!issueKey || !normalizedProject) {
    return false;
  }
  return issueKey.toUpperCase().startsWith(`${normalizedProject}-`);
}

export function jobKey(issueKey: string, sequence: number): string {
  return `job:${issueKey}:${sequence}`;
}
