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

type RouteRequester = (target: Route, init?: JiraRequestInit) => Promise<JiraResponse>;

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

function buildAdfComment(text: string) {
  return {
    type: 'doc',
    version: 1,
    content: [
      {
        type: 'paragraph',
        content: [{ type: 'text', text }],
      },
    ],
  };
}

export interface JsmClient {
  getIssueKeyById(issueId: string): Promise<string | undefined>;
  listAttachments(issueKey: string): Promise<JiraAttachment[]>;
  downloadAttachment(id: string): Promise<Uint8Array>;
  postCustomerComment(
    issueKey: string,
    text: string,
    commentRoute: 'servicedesk' | 'property'
  ): Promise<{ ok: boolean; status: number }>;
  setStatus(issueKey: string, statusName: string): Promise<void>;
}

function createClientFromRequester(requester: RouteRequester): JsmClient {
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
      commentRoute: 'servicedesk' | 'property'
    ): Promise<{ ok: boolean; status: number }> {
      if (commentRoute === 'servicedesk') {
        const res = await requestWithRetry(
          requester,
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
      }

      const res = await requestWithRetry(
        requester,
        route`/rest/api/3/issue/${issueKey}/comment`,
        {
          method: 'POST',
          headers: {
            Accept: 'application/json',
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            body: buildAdfComment(text),
            properties: [
              {
                key: 'sd.public.comment',
                value: { internal: false },
              },
            ],
          }),
        }
      );
      return { ok: res.ok, status: res.status };
    },

    async setStatus(issueKey: string, statusName: string): Promise<void> {
      const listRes = await requestWithRetry(
        requester,
        route`/rest/api/3/issue/${issueKey}/transitions`
      );
      if (!listRes.ok) {
        throw new Error(
          `setStatus(${issueKey}) failed to list transitions: ${listRes.status} ${await listRes.text()}`
        );
      }
      const data = (await listRes.json()) as {
        transitions?: Array<{ id: string; name: string; to?: { name?: string } }>;
      };
      const transitions = data.transitions ?? [];
      const target = statusName.toLowerCase();
      const match = transitions.find(
        (t) =>
          t.to?.name?.toLowerCase() === target || t.name.toLowerCase() === target
      );
      if (!match) {
        console.warn(
          `[jsm] setStatus(${issueKey}, "${statusName}"): no matching transition. Available target statuses:`,
          transitions.map((t) => t.to?.name ?? t.name)
        );
        return;
      }

      const postRes = await requestWithRetry(
        requester,
        route`/rest/api/3/issue/${issueKey}/transitions`,
        {
          method: 'POST',
          headers: {
            Accept: 'application/json',
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ transition: { id: match.id } }),
        }
      );
      if (!postRes.ok) {
        throw new Error(
          `setStatus(${issueKey}) transition ${match.id} failed: ${postRes.status} ${await postRes.text()}`
        );
      }
    },
  };
}

export function createJsmClient(fetchJira: JiraFetch): JsmClient {
  return createClientFromRequester((target, init) => fetchJira(target.value, init));
}

const defaultClient = createClientFromRequester((target, init) =>
  api.asApp().requestJira(target, init)
);

export const getIssueKeyById = defaultClient.getIssueKeyById;
export const listAttachments = defaultClient.listAttachments;
export const downloadAttachment = defaultClient.downloadAttachment;
export const postCustomerComment = defaultClient.postCustomerComment;
export const setStatus = defaultClient.setStatus;
