import api, { route, type Route } from '@forge/api';

export type JiraAttachment = {
  id: string;
  filename: string;
  mimeType: string;
  size: number;
};

export interface JiraResponse {
  ok: boolean;
  status: number;
  headers: {
    get(name: string): string | null;
  };
  json(): Promise<unknown>;
  text(): Promise<string>;
  arrayBuffer(): Promise<ArrayBuffer>;
}

export type JiraRequestInit = {
  method?: string;
  headers?: Record<string, string>;
  body?: string;
  redirect?: 'follow' | 'manual' | 'error';
};

export type JiraFetch = (path: string, init?: JiraRequestInit) => Promise<JiraResponse>;

export type RouteRequester = (target: Route, init?: JiraRequestInit) => Promise<JiraResponse>;

export interface PostCommentOptions {
  asUser?: boolean;
  requestJira?: RouteRequester;
}

const MAX_RETRIES = 3;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function requestWithRetry(
  requester: RouteRequester,
  target: Route,
  init?: JiraRequestInit
): Promise<JiraResponse> {
  for (let attempt = 1; attempt <= MAX_RETRIES; attempt += 1) {
    const res = await requester(target, init);
    if (res.status !== 429 || attempt === MAX_RETRIES) {
      return res;
    }
    const retryAfterSec = Number(res.headers.get('retry-after') ?? '0');
    const delayMs = retryAfterSec > 0 ? retryAfterSec * 1000 : attempt * 1000;
    await sleep(delayMs);
  }
  throw new Error('Unreachable retry state');
}

export interface JsmClient {
  getIssueKeyById(issueId: string): Promise<string | undefined>;
  listAttachments(issueKey: string): Promise<JiraAttachment[]>;
  downloadAttachment(id: string): Promise<Uint8Array>;
  postCustomerComment(
    issueKey: string,
    text: string,
    opts?: PostCommentOptions
  ): Promise<{ ok: boolean; status: number }>;
  setStatus(issueKey: string, targetStatusName: string): Promise<'done' | 'already' | 'no-match'>;
}

function createClientFromRequester(
  requester: RouteRequester,
  userRequester: RouteRequester = requester
): JsmClient {
  return {
    async getIssueKeyById(issueId: string): Promise<string | undefined> {
      const res = await requestWithRetry(
        requester,
        route`/rest/api/3/issue/${issueId}?fields=key`
      );
      if (!res.ok) {
        console.warn(`[jsm] getIssueKeyById(${issueId}) failed: ${res.status}`);
        return undefined;
      }
      const data = (await res.json()) as { key?: string };
      return data.key;
    },

    async listAttachments(issueKey: string): Promise<JiraAttachment[]> {
      const res = await requestWithRetry(
        requester,
        route`/rest/api/3/issue/${issueKey}?fields=attachment`
      );
      if (!res.ok) {
        throw new Error(`listAttachments(${issueKey}) failed: ${res.status} ${await res.text()}`);
      }
      const data = (await res.json()) as {
        fields?: {
          attachment?: Array<{
            id: string;
            filename: string;
            mimeType?: string;
            size?: number;
          }>;
        };
      };
      return (data.fields?.attachment ?? []).map((att) => ({
        id: String(att.id),
        filename: att.filename,
        mimeType: att.mimeType ?? '',
        size: Number(att.size ?? 0),
      }));
    },

    async downloadAttachment(id: string): Promise<Uint8Array> {
      let res = await requestWithRetry(
        requester,
        route`/rest/api/3/attachment/content/${id}?redirect=false`
      );
      if (!res.ok) {
        console.log(`[jsm] attachment ${id} redirect=false returned ${res.status}, falling back to follow-redirect`);
        res = await requestWithRetry(
          requester,
          route`/rest/api/3/attachment/content/${id}`,
          { redirect: 'follow' }
        );
      }
      if (!res.ok) {
        throw new Error(`downloadAttachment(${id}) failed: ${res.status} ${await res.text()}`);
      }
      return new Uint8Array(await res.arrayBuffer());
    },

    async postCustomerComment(
      issueKey: string,
      text: string,
      opts?: PostCommentOptions
    ): Promise<{ ok: boolean; status: number }> {
      const activeRequester = opts?.requestJira ?? (opts?.asUser ? userRequester : requester);
      const res = await requestWithRetry(
        activeRequester,
        route`/rest/servicedeskapi/request/${issueKey}/comment`,
        {
          method: 'POST',
          headers: {
            Accept: 'application/json',
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            body: text,
            public: true,
          }),
        }
      );
      return { ok: res.ok, status: res.status };
    },

    async setStatus(
      issueKey: string,
      targetStatusName: string
    ): Promise<'done' | 'already' | 'no-match'> {
      type TransitionItem = {
        id: string;
        name: string;
        to?: { name?: string; statusCategory?: { key?: string; name?: string } };
      };
      type IssueStatusPayload = {
        fields?: {
          status?: {
            name?: string;
            statusCategory?: { key?: string; name?: string };
          };
        };
      };

      const listTransitions = async (): Promise<TransitionItem[]> => {
        const listRes = await requestWithRetry(
          requester,
          route`/rest/api/3/issue/${issueKey}/transitions`
        );
        if (!listRes.ok) {
          throw new Error(
            `setStatus(${issueKey}) failed to list transitions: ${listRes.status} ${await listRes.text()}`
          );
        }
        const data = (await listRes.json()) as { transitions?: TransitionItem[] };
        return data.transitions ?? [];
      };

      const postTransition = async (transitionId: string): Promise<void> => {
        const postRes = await requestWithRetry(
          requester,
          route`/rest/api/3/issue/${issueKey}/transitions`,
          {
            method: 'POST',
            headers: {
              Accept: 'application/json',
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({ transition: { id: transitionId } }),
          }
        );
        if (!postRes.ok) {
          throw new Error(
            `setStatus(${issueKey}) transition ${transitionId} failed: ${postRes.status} ${await postRes.text()}`
          );
        }
      };

      const target = targetStatusName.trim().toLowerCase();
      let statusData: IssueStatusPayload | null = null;
      const statusRes = await requestWithRetry(
        requester,
        route`/rest/api/3/issue/${issueKey}?fields=status`
      );
      if (statusRes.ok) {
        statusData = (await statusRes.json()) as IssueStatusPayload;
        const currentName = statusData.fields?.status?.name?.trim().toLowerCase();
        if (currentName && currentName === target) {
          return 'already';
        }
      }

      const findTarget = (items: TransitionItem[]): TransitionItem | undefined =>
        items.find(
          (t) =>
            t.to?.name?.toLowerCase() === target || t.name.toLowerCase() === target
        );

      const transitions = await listTransitions();
      const directMatch = findTarget(transitions);
      if (directMatch) {
        await postTransition(directMatch.id);
        return 'done';
      }

      const isDoneCategory = (
        cat?: { key?: string; name?: string }
      ): boolean => {
        const key = cat?.key?.toLowerCase();
        const name = cat?.name?.toLowerCase();
        return key === 'done' || name === 'done';
      };

      const currentStatusName = statusData?.fields?.status?.name?.trim().toLowerCase();
      const currentIsDone = isDoneCategory(statusData?.fields?.status?.statusCategory);

      if (transitions.length > 0 && statusData?.fields?.status) {
        const isValidIntermediate = (t: TransitionItem): boolean => {
          if (isDoneCategory(t.to?.statusCategory)) {
            return false;
          }
          const toName = t.to?.name?.trim().toLowerCase();
          if (currentStatusName && toName === currentStatusName) {
            return false;
          }
          return true;
        };

        const hopTransition =
          (currentIsDone
            ? transitions.find((t) => /reopen/i.test(t.name) && isValidIntermediate(t))
            : undefined) ??
          transitions.find(isValidIntermediate);

        if (hopTransition) {
          await postTransition(hopTransition.id);
          const nextTransitions = await listTransitions();
          const secondMatch = findTarget(nextTransitions);
          if (secondMatch) {
            await postTransition(secondMatch.id);
            return 'done';
          }
          console.warn(
            `[jsm] setStatus(${issueKey}, "${targetStatusName}"): no-match after hop via "${hopTransition.to?.name ?? hopTransition.name}". Available target statuses:`,
            nextTransitions.map((t) => t.to?.name ?? t.name)
          );
          return 'no-match';
        }
      }

      console.warn(
        `[jsm] setStatus(${issueKey}, "${targetStatusName}"): no-match. Available target statuses:`,
        transitions.map((t) => t.to?.name ?? t.name)
      );
      return 'no-match';
    },
  };
}

export function createJsmClient(fetchJira: JiraFetch, fetchJiraAsUser?: JiraFetch): JsmClient {
  const appReq: RouteRequester = (target, init) => fetchJira(target.value, init);
  const userReq: RouteRequester = fetchJiraAsUser
    ? (target, init) => fetchJiraAsUser(target.value, init)
    : appReq;
  return createClientFromRequester(appReq, userReq);
}

const defaultClient = createClientFromRequester(
  (target, init) => api.asApp().requestJira(target, init),
  (target, init) => api.asUser().requestJira(target, init)
);

export const getIssueKeyById = defaultClient.getIssueKeyById;
export const listAttachments = defaultClient.listAttachments;
export const downloadAttachment = defaultClient.downloadAttachment;
export const postCustomerComment = defaultClient.postCustomerComment;
export const setStatus = defaultClient.setStatus;
