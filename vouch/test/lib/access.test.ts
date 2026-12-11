import { describe, expect, test, vi } from 'vitest';
import { canAdministerProject } from '../../src/lib/access';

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

describe('canAdministerProject', () => {
  test('returns true when ADMINISTER_PROJECTS havePermission is true', async () => {
    const requester = vi.fn(async () =>
      jsonResponse({ permissions: { ADMINISTER_PROJECTS: { havePermission: true } } })
    );

    const result = await canAdministerProject('VCH', requester);

    expect(result).toBe(true);
    expect(requester).toHaveBeenCalledTimes(1);
    const routeArg = requester.mock.calls[0]?.[0] as { value?: string };
    expect(routeArg?.value).toBe(
      '/rest/api/3/mypermissions?projectKey=VCH&permissions=ADMINISTER_PROJECTS'
    );
  });

  test('returns false when ADMINISTER_PROJECTS havePermission is false', async () => {
    const requester = vi.fn(async () =>
      jsonResponse({ permissions: { ADMINISTER_PROJECTS: { havePermission: false } } })
    );

    expect(await canAdministerProject('VCH', requester)).toBe(false);
  });

  test('returns false when projectKey is blank without calling Jira', async () => {
    const requester = vi.fn();

    expect(await canAdministerProject('   ', requester)).toBe(false);
    expect(requester).not.toHaveBeenCalled();
  });

  test('returns false when Jira returns non-ok status or throws', async () => {
    const forbidden = vi.fn(async () => jsonResponse({ error: 'forbidden' }, 403));
    const failing = vi.fn(async () => {
      throw new Error('network error');
    });

    expect(await canAdministerProject('VCH', forbidden)).toBe(false);
    expect(await canAdministerProject('VCH', failing)).toBe(false);
  });
});
