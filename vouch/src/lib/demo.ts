import api, { route } from '@forge/api';

const DEFAULT_PROJECT_KEY = 'VCH';
const DEFAULT_REQUEST_TYPE_NAME = 'Questions for finance';
const ALLOWED_REQUIRED_FIELDS = new Set(['summary', 'description', 'duedate']);
const DUE_DATE_OFFSET_DAYS = 7;

export interface DemoJiraResponse {
  ok: boolean;
  status: number;
  json(): Promise<unknown>;
  text(): Promise<string>;
}

export type DemoRequestInit = {
  method?: string;
  headers?: Record<string, string>;
  body?: string;
};

export interface DemoRequestDeps {
  accountId: string;
  projectKey?: string;
  requestTypeName?: string;
  now?: () => Date;
  requestJira: (path: string, init?: DemoRequestInit) => Promise<DemoJiraResponse>;
}

export type DemoRequestResult = {
  issueKey: string;
  portalUrl: string;
};

type ServiceDeskList = {
  values?: Array<{ id?: string; projectKey?: string }>;
};

type RequestTypeList = {
  values?: Array<{ id?: string; name?: string }>;
};

type RequestTypeFieldList = {
  requestTypeFields?: Array<{ fieldId?: string; name?: string; required?: boolean }>;
};

type CreatedRequestResponse = {
  issueKey?: string;
  _links?: { web?: string };
};

function formatDatePlusDays(base: Date, days: number): string {
  const target = new Date(base.getTime() + days * 24 * 60 * 60 * 1000);
  return target.toISOString().slice(0, 10);
}

export async function createDemoRequestWithDeps(
  summary: string,
  description: string,
  deps: DemoRequestDeps
): Promise<DemoRequestResult> {
  if (!deps.accountId) {
    throw new Error('Missing calling user accountId for raiseOnBehalfOf');
  }

  const projectKey = deps.projectKey ?? DEFAULT_PROJECT_KEY;
  const requestTypeName = deps.requestTypeName ?? DEFAULT_REQUEST_TYPE_NAME;
  const now = deps.now ?? (() => new Date());

  const desksRes = await deps.requestJira('/rest/servicedeskapi/servicedesk');
  if (!desksRes.ok) {
    throw new Error(`Failed to list service desks (${desksRes.status}): ${await desksRes.text()}`);
  }
  const desksData = (await desksRes.json()) as ServiceDeskList;
  const desk = (desksData.values ?? []).find((d) => d.projectKey === projectKey);
  if (!desk?.id) {
    throw new Error(`Service desk not found for project ${projectKey}`);
  }

  const typesRes = await deps.requestJira(
    `/rest/servicedeskapi/servicedesk/${desk.id}/requesttype`
  );
  if (!typesRes.ok) {
    throw new Error(
      `Failed to list request types for service desk ${desk.id} (${typesRes.status}): ${await typesRes.text()}`
    );
  }
  const typesData = (await typesRes.json()) as RequestTypeList;
  const reqType = (typesData.values ?? []).find((t) => t.name === requestTypeName);
  if (!reqType?.id) {
    throw new Error(
      `Request type "${requestTypeName}" not found in service desk ${desk.id}`
    );
  }

  const fieldsRes = await deps.requestJira(
    `/rest/servicedeskapi/servicedesk/${desk.id}/requesttype/${reqType.id}/field`
  );
  if (!fieldsRes.ok) {
    throw new Error(
      `Failed to list request type fields for ${desk.id}/${reqType.id} (${fieldsRes.status}): ${await fieldsRes.text()}`
    );
  }
  const fieldsData = (await fieldsRes.json()) as RequestTypeFieldList;
  const unsupportedRequired = (fieldsData.requestTypeFields ?? [])
    .filter((f) => f.required === true && !ALLOWED_REQUIRED_FIELDS.has(f.fieldId ?? ''))
    .map((f) => (f.name && f.name.trim() ? f.name.trim() : f.fieldId ?? 'unknown'));

  if (unsupportedRequired.length > 0) {
    throw new Error(
      `Demo request type needs fields Vouch can't fill: ${unsupportedRequired.join(', ')}`
    );
  }

  const createRes = await deps.requestJira('/rest/servicedeskapi/request', {
    method: 'POST',
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      serviceDeskId: String(desk.id),
      requestTypeId: String(reqType.id),
      requestFieldValues: {
        summary,
        description,
        duedate: formatDatePlusDays(now(), DUE_DATE_OFFSET_DAYS),
      },
      raiseOnBehalfOf: deps.accountId,
    }),
  });
  if (!createRes.ok) {
    throw new Error(
      `Failed to create demo request (${createRes.status}): ${await createRes.text()}`
    );
  }

  const created = (await createRes.json()) as CreatedRequestResponse;
  if (!created.issueKey || !created._links?.web) {
    throw new Error('Created request response missing issueKey or _links.web');
  }

  return {
    issueKey: created.issueKey,
    portalUrl: created._links.web,
  };
}

export async function createDemoRequest(
  summary: string,
  description: string,
  accountId = ''
): Promise<DemoRequestResult> {
  return createDemoRequestWithDeps(summary, description, {
    accountId,
    requestJira: (path, init) => {
      if (path === '/rest/servicedeskapi/servicedesk') {
        return api.asUser().requestJira(route`/rest/servicedeskapi/servicedesk`, init);
      }
      if (path === '/rest/servicedeskapi/request') {
        return api.asUser().requestJira(route`/rest/servicedeskapi/request`, init);
      }
      const fieldMatch =
        /^\/rest\/servicedeskapi\/servicedesk\/([^/]+)\/requesttype\/([^/]+)\/field$/.exec(path);
      if (fieldMatch) {
        const [, serviceDeskId, requestTypeId] = fieldMatch;
        return api
          .asUser()
          .requestJira(
            route`/rest/servicedeskapi/servicedesk/${serviceDeskId}/requesttype/${requestTypeId}/field`,
            init
          );
      }
      const typeMatch = /^\/rest\/servicedeskapi\/servicedesk\/([^/]+)\/requesttype$/.exec(path);
      if (typeMatch) {
        const serviceDeskId = typeMatch[1];
        return api
          .asUser()
          .requestJira(
            route`/rest/servicedeskapi/servicedesk/${serviceDeskId}/requesttype`,
            init
          );
      }
      throw new Error(`Unsupported JSM path: ${path}`);
    },
  });
}
