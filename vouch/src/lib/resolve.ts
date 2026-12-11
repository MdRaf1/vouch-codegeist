import { projectFromIssueKey } from '../domain/engagement';
import type { RequestMeta } from '../domain/types';
import { listProjects as defaultListProjects, listRequests as defaultListRequests } from '../store/repo';
import { canBrowseProject as defaultCanBrowseProject } from './access';

export interface ResolveDeps {
  listProjects: () => Promise<string[]>;
  listRequests: () => Promise<Pick<RequestMeta, 'issueKey' | 'ref'>[]>;
  canBrowseProject: (projectKey: string) => Promise<boolean>;
}

const JIRA_ISSUE_KEY_RE = /^[A-Za-z][A-Za-z0-9_]*-\d+$/;

function normalizeRef(raw: string): string {
  return raw
    .trim()
    .toUpperCase()
    .replace(/[\s-]+/g, '')
    .replace(/\d+/g, (digits) => String(Number(digits)));
}

export async function resolveProject(
  input: string | undefined,
  ctx?: { project?: string },
  deps?: Partial<ResolveDeps>
): Promise<{ project: string } | { error: string }> {
  const trimmedInput = input?.trim();
  if (trimmedInput) {
    return { project: trimmedInput.toUpperCase() };
  }

  const ctxProject = ctx?.project?.trim();
  if (ctxProject) {
    return { project: ctxProject.toUpperCase() };
  }

  const listProjects = deps?.listProjects ?? defaultListProjects;
  const canBrowseProject = deps?.canBrowseProject ?? defaultCanBrowseProject;

  const projects = await listProjects();
  const visible: string[] = [];
  for (const project of projects) {
    if (await canBrowseProject(project)) {
      visible.push(project);
    }
  }

  if (visible.length === 0) {
    return { error: "You can't see any Vouch engagement." };
  }
  if (visible.length === 1) {
    return { project: visible[0] };
  }
  return { error: `Say which engagement: ${visible.join(', ')}.` };
}

export async function resolveRequest(
  input: string | undefined,
  ctx?: { issueKey?: string; project?: string },
  deps?: Partial<ResolveDeps>
): Promise<{ issueKey: string } | { error: string; choices?: string[] }> {
  const raw = input?.trim();
  if (!raw) {
    const ctxKey = ctx?.issueKey?.trim();
    if (ctxKey) {
      return { issueKey: ctxKey.toUpperCase() };
    }
    return { error: 'Say which request, for example PBC-010.' };
  }

  const listRequests = deps?.listRequests ?? defaultListRequests;
  const requests = await listRequests();

  const upperRaw = raw.toUpperCase();
  const exactKeyMatch = requests.find((r) => r.issueKey.toUpperCase() === upperRaw);
  if (exactKeyMatch) {
    return { issueKey: exactKeyMatch.issueKey };
  }

  const targetRef = normalizeRef(raw);
  const ctxProject = ctx?.project?.trim().toUpperCase();

  let refMatches = requests.filter((r) => normalizeRef(r.ref) === targetRef);
  if (ctxProject) {
    refMatches = refMatches.filter((r) => projectFromIssueKey(r.issueKey) === ctxProject);
  }

  if (refMatches.length > 0) {
    const canBrowseProject = deps?.canBrowseProject ?? defaultCanBrowseProject;
    const projectVisibility = new Map<string, boolean>();
    const visibleMatches: Pick<RequestMeta, 'issueKey' | 'ref'>[] = [];
    for (const match of refMatches) {
      const proj = projectFromIssueKey(match.issueKey);
      let visible = projectVisibility.get(proj);
      if (visible === undefined) {
        visible = await canBrowseProject(proj);
        projectVisibility.set(proj, visible);
      }
      if (visible) {
        visibleMatches.push(match);
      }
    }

    if (visibleMatches.length === 0) {
      return { error: 'not found or no access' };
    }
    if (visibleMatches.length === 1) {
      return { issueKey: visibleMatches[0].issueKey };
    }
    const keys = visibleMatches.map((m) => m.issueKey);
    return {
      error: `Several requests match ${raw}: ${keys.join(', ')}. Say which one.`,
      choices: keys,
    };
  }

  if (JIRA_ISSUE_KEY_RE.test(raw)) {
    return { issueKey: upperRaw };
  }

  return {
    error: `No request matched "${raw}". Say an issue key or ref, for example PBC-010.`,
  };
}
