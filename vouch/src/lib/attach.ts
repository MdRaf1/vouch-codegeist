import api, { route } from '@forge/api';

export interface AttachJiraResponse {
  ok: boolean;
  status: number;
  json(): Promise<unknown>;
  text(): Promise<string>;
}

export interface AttachRequestInit {
  method?: string;
  headers?: Record<string, string>;
  body?: ArrayBuffer;
}

export type AttachRequestJira = (
  path: string,
  init?: AttachRequestInit
) => Promise<AttachJiraResponse>;

export interface UploadedAttachment {
  id: string;
  filename: string;
  mimeType: string;
  size: number;
}

export async function attachFileWithDeps(
  issueKey: string,
  filename: string,
  bytes: Uint8Array,
  mime: string,
  requestJira: AttachRequestJira
): Promise<UploadedAttachment> {
  const form = new FormData();
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  form.append('file', new Blob([copy], { type: mime }), filename);

  const encoded = new Response(form);
  const contentType = encoded.headers.get('content-type');
  const body = await encoded.arrayBuffer();

  const headers: Record<string, string> = {
    Accept: 'application/json',
    'X-Atlassian-Token': 'no-check',
  };
  if (contentType) {
    headers['Content-Type'] = contentType;
  }

  const res = await requestJira(`/rest/api/3/issue/${issueKey}/attachments`, {
    method: 'POST',
    headers,
    body,
  });

  if (!res.ok) {
    throw new Error(
      `attachFile(${issueKey}, ${filename}) failed (${res.status}): ${await res.text()}`
    );
  }

  const data = await res.json();
  const item = (Array.isArray(data) ? data[0] : data) as
    | { id?: string | number; filename?: string; mimeType?: string; size?: number }
    | undefined;

  if (!item?.id) {
    throw new Error(`attachFile(${issueKey}, ${filename}) returned invalid attachment payload`);
  }

  return {
    id: String(item.id),
    filename: item.filename ?? filename,
    mimeType: item.mimeType ?? mime,
    size: Number(item.size ?? bytes.byteLength),
  };
}

export async function attachFile(
  issueKey: string,
  filename: string,
  bytes: Uint8Array,
  mime: string
): Promise<UploadedAttachment> {
  return attachFileWithDeps(issueKey, filename, bytes, mime, (_path, init) =>
    api
      .asApp()
      .requestJira(route`/rest/api/3/issue/${issueKey}/attachments`, init as unknown as Record<string, unknown>)
  );
}
