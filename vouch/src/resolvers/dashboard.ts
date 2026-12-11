import {
  blockers,
  engagementStatus,
  type Blockers,
  type EngagementStatus,
  type RequestSummary,
} from '../domain/engagement';
import type { Settings } from '../domain/types';
import { canBrowseProject } from '../lib/access';
import { getSettings, listRequestSummaries } from '../store/repo';

export interface DashboardRequest {
  context?: {
    extension?: {
      project?: {
        key?: unknown;
      };
    };
  };
}

export interface DashboardResult {
  engagementName: string;
  status: EngagementStatus;
  blockers: Blockers;
  generatedAt: string;
}

export interface DashboardErrorResult {
  error: 'not found or no access';
}

export interface DashboardDeps {
  canBrowseProject: (projectKey: string) => Promise<boolean>;
  getSettings: () => Promise<Settings | null>;
  listRequestSummaries: (project: string) => Promise<RequestSummary[]>;
  now: () => Date;
}

function readProjectKey(req: DashboardRequest): string | null {
  const key = req.context?.extension?.project?.key;
  return typeof key === 'string' && key.trim() ? key.trim() : null;
}

export function createDashboardHandlers(deps: DashboardDeps) {
  return {
    async getDashboard(
      req: DashboardRequest
    ): Promise<DashboardResult | DashboardErrorResult> {
      const projectKey = readProjectKey(req);
      if (!projectKey) {
        return { error: 'not found or no access' };
      }

      const allowed = await deps.canBrowseProject(projectKey);
      if (!allowed) {
        return { error: 'not found or no access' };
      }

      const [settings, summaries] = await Promise.all([
        deps.getSettings(),
        deps.listRequestSummaries(projectKey),
      ]);

      const generatedAt = deps.now().toISOString();
      const today = generatedAt.slice(0, 10);
      const engagementName = settings?.entityName?.trim() || projectKey;

      return {
        engagementName,
        status: engagementStatus(summaries, today, projectKey),
        blockers: blockers(summaries, today, projectKey),
        generatedAt,
      };
    },
  };
}

export const defaultDashboardHandlers = createDashboardHandlers({
  canBrowseProject,
  getSettings,
  listRequestSummaries,
  now: () => new Date(),
});
