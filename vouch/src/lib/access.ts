import api, { route } from '@forge/api';
import type { RouteRequester } from './jsm';

const defaultAsUserRequester: RouteRequester = (target, init) =>
  api.asUser().requestJira(target, init);

interface MyPermissionsResponse {
  permissions?: Record<string, { havePermission?: unknown } | undefined>;
}

export async function canBrowseProject(
  projectKey: string,
  requestJiraAsUser: RouteRequester = defaultAsUserRequester
): Promise<boolean> {
  const key = projectKey.trim();
  if (!key) {
    return false;
  }
  try {
    const res = await requestJiraAsUser(
      route`/rest/api/3/mypermissions?projectKey=${key}&permissions=BROWSE_PROJECTS`
    );
    if (!res.ok) {
      return false;
    }
    const data = (await res.json()) as MyPermissionsResponse;
    return Boolean(data?.permissions?.BROWSE_PROJECTS?.havePermission);
  } catch {
    return false;
  }
}

export async function canBrowseIssue(
  issueKey: string,
  requestJiraAsUser: RouteRequester = defaultAsUserRequester
): Promise<boolean> {
  const key = issueKey.trim();
  if (!key) {
    return false;
  }
  try {
    const res = await requestJiraAsUser(
      route`/rest/api/3/mypermissions?issueKey=${key}&permissions=BROWSE_PROJECTS`
    );
    if (!res.ok) {
      return false;
    }
    const data = (await res.json()) as MyPermissionsResponse;
    return Boolean(data?.permissions?.BROWSE_PROJECTS?.havePermission);
  } catch {
    return false;
  }
}

export async function canAudit(
  issueKey: string,
  requestJiraAsUser: RouteRequester = defaultAsUserRequester
): Promise<boolean> {
  const key = issueKey.trim();
  if (!key) {
    return false;
  }
  try {
    const res = await requestJiraAsUser(
      route`/rest/api/3/mypermissions?issueKey=${key}&permissions=TRANSITION_ISSUES`
    );
    if (!res.ok) {
      return false;
    }
    const data = (await res.json()) as MyPermissionsResponse;
    return Boolean(data?.permissions?.TRANSITION_ISSUES?.havePermission);
  } catch {
    return false;
  }
}

export async function canAuditProject(
  projectKey: string,
  requestJiraAsUser: RouteRequester = defaultAsUserRequester
): Promise<boolean> {
  const key = projectKey.trim();
  if (!key) {
    return false;
  }
  try {
    const res = await requestJiraAsUser(
      route`/rest/api/3/mypermissions?projectKey=${key}&permissions=TRANSITION_ISSUES`
    );
    if (!res.ok) {
      return false;
    }
    const data = (await res.json()) as MyPermissionsResponse;
    return Boolean(data?.permissions?.TRANSITION_ISSUES?.havePermission);
  } catch {
    return false;
  }
}

export async function canAdministerProject(
  projectKey: string,
  requestJiraAsUser: RouteRequester = defaultAsUserRequester
): Promise<boolean> {
  const key = projectKey.trim();
  if (!key) {
    return false;
  }
  try {
    const res = await requestJiraAsUser(
      route`/rest/api/3/mypermissions?projectKey=${key}&permissions=ADMINISTER_PROJECTS`
    );
    if (!res.ok) {
      return false;
    }
    const data = (await res.json()) as MyPermissionsResponse;
    return Boolean(data?.permissions?.ADMINISTER_PROJECTS?.havePermission);
  } catch {
    return false;
  }
}
