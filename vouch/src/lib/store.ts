import { kvs } from '@forge/kvs';

export const MAX_PAGE_BYTES = 200 * 1024;

export type SpikeFileResult = {
  id: string;
  name: string;
  pages: number;
  scanned: boolean;
};

export type SpikeResult = {
  issueKey: string;
  files: SpikeFileResult[];
  checkedAt: string;
};

export interface KvsLike {
  get<T>(key: string): Promise<T | undefined>;
  set(key: string, value: unknown): Promise<void>;
}

export function pageKey(attachmentId: string, pageNumber: number): string {
  return `file:${attachmentId}:page:${pageNumber}`;
}

export function resultKey(issueKey: string): string {
  return `result:${issueKey}`;
}

function sequenceKey(issueKey: string): string {
  return `seq:${issueKey}`;
}

function capPageText(text: string): string {
  if (Buffer.byteLength(text, 'utf8') <= MAX_PAGE_BYTES) {
    return text;
  }
  return Buffer.from(text, 'utf8').subarray(0, MAX_PAGE_BYTES).toString('utf8');
}

export interface VouchStore {
  savePages(attachmentId: string, pages: string[]): Promise<void>;
  saveResult(result: SpikeResult): Promise<void>;
  loadResult(issueKey: string): Promise<SpikeResult | undefined>;
  nextSequence(issueKey: string): Promise<number>;
}

export function createStore(client: KvsLike): VouchStore {
  return {
    async savePages(attachmentId: string, pages: string[]): Promise<void> {
      for (let i = 0; i < pages.length; i += 1) {
        await client.set(pageKey(attachmentId, i + 1), capPageText(pages[i]));
      }
    },

    async saveResult(result: SpikeResult): Promise<void> {
      await client.set(resultKey(result.issueKey), result);
    },

    async loadResult(issueKey: string): Promise<SpikeResult | undefined> {
      return client.get<SpikeResult>(resultKey(issueKey));
    },

    async nextSequence(issueKey: string): Promise<number> {
      const current = (await client.get<number>(sequenceKey(issueKey))) ?? 0;
      const next = current + 1;
      await client.set(sequenceKey(issueKey), next);
      return next;
    },
  };
}

const defaultStore = createStore(kvs);

export const savePages = defaultStore.savePages;
export const saveResult = defaultStore.saveResult;
export const loadResult = defaultStore.loadResult;
export const nextSequence = defaultStore.nextSequence;
