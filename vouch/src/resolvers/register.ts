import { projectFromIssueKey, STATUS_LABELS } from '../domain/engagement';
import type { RegisterData, RegisterRequest } from '../domain/registerExport';
import type { CheckRun, FileRecord, RequestMeta, Settings } from '../domain/types';
import { canAuditProject, canBrowseProject } from '../lib/access';
import { getUserNames, UNKNOWN_USER } from '../lib/users';
import { getLatestRun, getSettings, listFiles, listRequests } from '../store/repo';

export interface RegisterResolverRequest {
  context?: {
    extension?: {
      project?: {
        key?: unknown;
      };
    };
  };
}

export interface RegisterErrorResult {
  error: 'not found or no access';
}

export interface RegisterDeps {
  canBrowseProject: (projectKey: string) => Promise<boolean>;
  canAuditProject: (projectKey: string) => Promise<boolean>;
  getSettings: () => Promise<Settings | null>;
  listRequests: () => Promise<RequestMeta[]>;
  listFiles: (issueKey: string) => Promise<FileRecord[]>;
  getLatestRun: (issueKey: string) => Promise<CheckRun | null>;
  getUserNames: (accountIds: string[]) => Promise<Record<string, string>>;
  now: () => Date;
}

const CHECK_ORDER: ('linked' | 'complete' | 'source')[] = ['linked', 'complete', 'source'];

function readProjectKey(req: RegisterResolverRequest): string | null {
  const key = req.context?.extension?.project?.key;
  return typeof key === 'string' && key.trim() ? key.trim() : null;
}

function isDemoSnapshot(note?: string): boolean {
  return typeof note === 'string' && note.trim().toLowerCase() === 'demo data';
}

export function createRegisterHandlers(deps: RegisterDeps) {
  return {
    async getRegister(
      req: RegisterResolverRequest
    ): Promise<RegisterData | RegisterErrorResult> {
      const projectKey = readProjectKey(req);
      if (!projectKey) {
        return { error: 'not found or no access' };
      }

      const [canBrowse, canAudit] = await Promise.all([
        deps.canBrowseProject(projectKey),
        deps.canAuditProject(projectKey),
      ]);
      if (!canBrowse || !canAudit) {
        return { error: 'not found or no access' };
      }

      const [settings, allRequests] = await Promise.all([
        deps.getSettings(),
        deps.listRequests(),
      ]);

      const targetProject = projectKey.toUpperCase();
      const projectRequests = allRequests
        .filter((meta) => projectFromIssueKey(meta.issueKey) === targetProject)
        .sort((a, b) => a.ref.localeCompare(b.ref, undefined, { numeric: true }));

      const details = await Promise.all(
        projectRequests.map(async (meta) => {
          const [files, lastRun] = await Promise.all([
            deps.listFiles(meta.issueKey),
            deps.getLatestRun(meta.issueKey),
          ]);
          return { meta, files, lastRun };
        })
      );

      const accountIds = Array.from(
        new Set(
          details
            .map((d) => d.meta.snapshot?.acceptedBy?.trim() ?? '')
            .filter((id) => id.length > 0)
        )
      );
      const userNames =
        accountIds.length > 0 ? await deps.getUserNames(accountIds) : {};

      const requests: RegisterRequest[] = details.map(({ meta, files, lastRun }) => {
        const resultMap = new Map(
          (lastRun?.results ?? []).map((r) => [r.check, r.verdict])
        );
        const mappedLastRun = lastRun
          ? {
              id: lastRun.id,
              at: lastRun.at,
              overall: lastRun.overall,
              checks: CHECK_ORDER.map((check) => ({
                check,
                result: resultMap.get(check) ?? 'n/a',
              })),
            }
          : null;

        let accepted: RegisterRequest['accepted'] = null;
        if (meta.snapshot) {
          const accId = meta.snapshot.acceptedBy?.trim() ?? '';
          const matchingOverride = (meta.overrides ?? []).find(
            (o) => o.runId === meta.snapshot!.runId
          );
          const overrideReason = matchingOverride?.reason?.trim()
            ? matchingOverride.reason.trim()
            : null;
          accepted = {
            byName: (accId && userNames[accId]) || UNKNOWN_USER,
            at: meta.snapshot.acceptedAt,
            runId: meta.snapshot.runId,
            overrideReason,
            demo: isDemoSnapshot(meta.snapshot.note),
          };
        }

        return {
          ref: meta.ref,
          issueKey: meta.issueKey,
          title: meta.title,
          area: meta.area,
          kind: meta.kind,
          owner: meta.owner?.trim() ? meta.owner.trim() : null,
          dueDate: meta.dueDate?.trim() ? meta.dueDate.trim() : null,
          status: meta.status,
          statusLabel: STATUS_LABELS[meta.status] ?? meta.status,
          files: files.map((f) => ({
            name: f.displayName,
            state: f.state,
            sha256: f.sha256,
            pages: f.parse?.pageCount ?? 0,
            confirmedFields: Boolean(f.confirmedFields),
          })),
          lastRun: mappedLastRun,
          accepted,
          earlierAcceptances: meta.snapshotHistory?.length ?? 0,
        };
      });

      const engagementName =
        settings?.projectKey?.trim().toUpperCase() === targetProject &&
        settings?.entityName?.trim()
          ? settings.entityName.trim()
          : settings?.entityName?.trim() || projectKey;

      return {
        project: projectKey,
        engagementName,
        generatedAt: deps.now().toISOString(),
        requests,
      };
    },
  };
}

export const defaultRegisterHandlers = createRegisterHandlers({
  canBrowseProject,
  canAuditProject,
  getSettings,
  listRequests,
  listFiles,
  getLatestRun,
  getUserNames,
  now: () => new Date(),
});
