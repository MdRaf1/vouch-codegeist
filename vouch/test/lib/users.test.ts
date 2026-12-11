import { describe, expect, test, vi } from 'vitest';
import { createUserResolver, UNKNOWN_USER, USER_CACHE_TTL_MS } from '../../src/lib/users';
import type { KvsLike } from '../../src/store/repo';

function makeMemoryKvs(): KvsLike {
  const store = new Map<string, unknown>();
  return {
    async get<T>(key: string): Promise<T | undefined> {
      return store.get(key) as T | undefined;
    },
    async set(key: string, value: unknown): Promise<void> {
      store.set(key, value);
    },
  };
}

function jsonResponse(body: unknown, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    async json() {
      return body;
    },
    async text() {
      return JSON.stringify(body);
    },
  };
}

describe('user name resolver', () => {
  test('resolves display names and caches them so second call makes no Jira request', async () => {
    const kvs = makeMemoryKvs();
    let nowMs = 1_700_000_000_000;
    const requestJiraAsApp = vi.fn(async () =>
      jsonResponse({ accountId: 'acc-1', displayName: 'Alice Auditor' })
    );

    const resolver = createUserResolver({
      kvs,
      requestJiraAsApp,
      now: () => nowMs,
    });

    const first = await resolver.getUserNames(['acc-1', 'acc-1']);
    expect(first).toEqual({ 'acc-1': 'Alice Auditor' });
    expect(requestJiraAsApp).toHaveBeenCalledTimes(1);

    // Second call within 24 hours makes no request
    nowMs += USER_CACHE_TTL_MS - 1_000;
    const second = await resolver.getUserNames(['acc-1']);
    expect(second).toEqual({ 'acc-1': 'Alice Auditor' });
    expect(requestJiraAsApp).toHaveBeenCalledTimes(1);

    // After 24 hours TTL, refreshes from Jira
    nowMs += 2_000;
    const third = await resolver.getUserNames(['acc-1']);
    expect(third).toEqual({ 'acc-1': 'Alice Auditor' });
    expect(requestJiraAsApp).toHaveBeenCalledTimes(2);
  });

  test('returns "Unknown user" on 404 or missing displayName', async () => {
    const kvs = makeMemoryKvs();
    const requestJiraAsApp = vi.fn(async (target: unknown) => {
      const path = String(target);
      if (path.includes('acc-404')) {
        return jsonResponse({ errorMessages: ['User does not exist'] }, 404);
      }
      return jsonResponse({ accountId: 'acc-empty' }, 200);
    });

    const resolver = createUserResolver({
      kvs,
      requestJiraAsApp,
      now: () => 1_700_000_000_000,
    });

    const result = await resolver.getUserNames(['acc-404', 'acc-empty']);
    expect(result).toEqual({
      'acc-404': UNKNOWN_USER,
      'acc-empty': UNKNOWN_USER,
    });
    expect(UNKNOWN_USER).toBe('Unknown user');
  });
});
