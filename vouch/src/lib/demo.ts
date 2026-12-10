import api, { route } from '@forge/api';

const DEFAULT_PROJECT_KEY = 'VCH';
const DEFAULT_REQUEST_TYPE_NAME = 'Questions for finance';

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

type CreatedRequestResponse = {
  issueKey?: string;
  _links?: { web?: string };
};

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
      const match = /^\/rest\/servicedeskapi\/servicedesk\/([^/]+)\/requesttype$/.exec(path);
      if (match) {
        const serviceDeskId = match[1];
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
