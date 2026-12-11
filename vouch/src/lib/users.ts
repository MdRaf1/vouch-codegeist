import api, { route } from '@forge/api';
import { kvs } from '@forge/kvs';
import type { KvsLike } from '../store/repo';
import type { RouteRequester } from './jsm';

export const UNKNOWN_USER = 'Unknown user';
export const USER_CACHE_TTL_MS = 24 * 60 * 60 * 1000;

interface CachedUserName {
  name: string;
  cachedAt: number;
}

interface JiraUserResponse {
  displayName?: unknown;
}

export interface UserResolverDeps {
  kvs: KvsLike;
  requestJiraAsApp: RouteRequester;
  now?: () => number;
  ttlMs?: number;
}

function userCacheKey(accountId: string): string {
  return `user:${accountId}`;
}

export function createUserResolver(deps: UserResolverDeps) {
  const now = deps.now ?? (() => Date.now());
  const ttlMs = deps.ttlMs ?? USER_CACHE_TTL_MS;

  return {
    async getUserNames(accountIds: string[]): Promise<Record<string, string>> {
      const uniqueIds = Array.from(
        new Set(accountIds.map((id) => id.trim()).filter((id) => id.length > 0))
      );
      const out: Record<string, string> = {};

      await Promise.all(
        uniqueIds.map(async (id) => {
          const cacheKey = userCacheKey(id);
          const currentTime = now();

          try {
            const cached = await deps.kvs.get<CachedUserName>(cacheKey);
            if (
              cached &&
              typeof cached.name === 'string' &&
              cached.name.length > 0 &&
              typeof cached.cachedAt === 'number' &&
              currentTime - cached.cachedAt < ttlMs
            ) {
              out[id] = cached.name;
              return;
            }
          } catch {
            // Fall through to Jira lookup if cache read fails
          }

          let name = UNKNOWN_USER;
          let shouldCache = false;

          try {
            const res = await deps.requestJiraAsApp(
              route`/rest/api/3/user?accountId=${id}`
            );
            if (res.ok) {
              const data = (await res.json()) as JiraUserResponse;
              if (typeof data?.displayName === 'string' && data.displayName.trim()) {
                name = data.displayName.trim();
              } else {
                name = UNKNOWN_USER;
              }
              shouldCache = true;
            } else if (res.status === 404) {
              name = UNKNOWN_USER;
              shouldCache = true;
            }
          } catch {
            name = UNKNOWN_USER;
          }

          if (shouldCache) {
            try {
              await deps.kvs.set(cacheKey, { name, cachedAt: currentTime });
            } catch {
              // Ignore cache write errors
            }
          }

          out[id] = name;
        })
      );

      return out;
    },
  };
}

const defaultUserResolver = createUserResolver({
  kvs,
  requestJiraAsApp: (target, init) => api.asApp().requestJira(target, init),
});

export const getUserNames = defaultUserResolver.getUserNames;
