import { describe, expect, test, vi } from 'vitest';
import { resolveProject, resolveRequest, type ResolveDeps } from '../../src/lib/resolve';
import { canAudit, canBrowseIssue, canBrowseProject } from '../../src/lib/access';

function makeDeps(overrides: Partial<ResolveDeps> = {}): ResolveDeps {
  return {
    listProjects: vi.fn(async () => ['VCH']),
    listRequests: vi.fn(async () => [
      { issueKey: 'VCH-7', ref: 'PBC-007' },
      { issueKey: 'VCH-10', ref: 'PBC-010' },
    ]),
    canBrowseProject: vi.fn(async () => true),
    ...overrides,
  };
}

describe('resolveRequest', () => {
  test('resolves "pbc 10", "PBC-010", and "vch-7"', async () => {
    const deps = makeDeps();

    expect(await resolveRequest('pbc 10', {}, deps)).toEqual({ issueKey: 'VCH-10' });
    expect(await resolveRequest('PBC-010', {}, deps)).toEqual({ issueKey: 'VCH-10' });
    expect(await resolveRequest('vch-7', {}, deps)).toEqual({ issueKey: 'VCH-7' });
  });

  test('uses ctx.issueKey when input is missing, or returns prompt error when both missing', async () => {
    const deps = makeDeps();

    expect(await resolveRequest(undefined, { issueKey: 'vch-7' }, deps)).toEqual({
      issueKey: 'VCH-7',
    });
    expect(await resolveRequest('', {}, deps)).toEqual({
      error: 'Say which request, for example PBC-010.',
    });
  });

  test('returns error with both keys as choices when ref matches in two projects without ctx.project', async () => {
    const deps = makeDeps({
      listRequests: vi.fn(async () => [
        { issueKey: 'VCH-10', ref: 'PBC-010' },
        { issueKey: 'AUD-10', ref: 'PBC-010' },
      ]),
    });

    const result = await resolveRequest('pbc 10', {}, deps);
    expect(result).toEqual({
      error: 'Several requests match pbc 10: VCH-10, AUD-10. Say which one.',
      choices: ['VCH-10', 'AUD-10'],
    });

    // Disambiguated when ctx.project is provided
    expect(await resolveRequest('pbc 10', { project: 'AUD' }, deps)).toEqual({
      issueKey: 'AUD-10',
    });
  });

  test('returns uppercased Jira key for unknown issue-key-shaped input so caller checks permissions', async () => {
    const deps = makeDeps({ listRequests: vi.fn(async () => []) });
    expect(await resolveRequest('sec-99', {}, deps)).toEqual({ issueKey: 'SEC-99' });
    expect(await resolveRequest('not-a-ref-at-all', {}, deps)).toEqual({
      error: 'No request matched "not-a-ref-at-all". Say an issue key or ref, for example PBC-010.',
    });
  });
});

describe('resolveProject', () => {
  test('uses explicit input or ctx.project when provided', async () => {
    const deps = makeDeps();
    expect(await resolveProject('vch', {}, deps)).toEqual({ project: 'VCH' });
    expect(await resolveProject(undefined, { project: 'aud' }, deps)).toEqual({ project: 'AUD' });
  });

  test('discovers visible projects when input and ctx.project are absent', async () => {
    // 0 visible
    const noneDeps = makeDeps({
      listProjects: vi.fn(async () => ['VCH']),
      canBrowseProject: vi.fn(async () => false),
    });
    expect(await resolveProject(undefined, {}, noneDeps)).toEqual({
      error: "You can't see any Vouch engagement.",
    });

    // 1 visible
    const oneDeps = makeDeps({
      listProjects: vi.fn(async () => ['VCH', 'SEC']),
      canBrowseProject: vi.fn(async (p) => p === 'VCH'),
    });
    expect(await resolveProject(undefined, {}, oneDeps)).toEqual({ project: 'VCH' });

    // >1 visible
    const manyDeps = makeDeps({
      listProjects: vi.fn(async () => ['AUD', 'VCH']),
      canBrowseProject: vi.fn(async () => true),
    });
    expect(await resolveProject(undefined, {}, manyDeps)).toEqual({
      error: 'Say which engagement: AUD, VCH.',
    });
  });
});

describe('access helpers', () => {
  test('canBrowseProject, canBrowseIssue, and canAudit check mypermissions via asUser requester', async () => {
    const okProject = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({ permissions: { BROWSE_PROJECTS: { havePermission: true } } }),
    })) as unknown as Parameters<typeof canBrowseProject>[1];
    expect(await canBrowseProject('VCH', okProject)).toBe(true);
    expect(await canBrowseIssue('VCH-1', okProject)).toBe(true);

    const okAudit = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({ permissions: { TRANSITION_ISSUES: { havePermission: true } } }),
    })) as unknown as Parameters<typeof canAudit>[1];
    expect(await canAudit('VCH-1', okAudit)).toBe(true);

    const denied = vi.fn(async () => ({
      ok: false,
      status: 403,
      json: async () => ({}),
    })) as unknown as Parameters<typeof canBrowseProject>[1];
    expect(await canBrowseProject('VCH', denied)).toBe(false);
    expect(await canBrowseIssue('VCH-1', denied)).toBe(false);
    expect(await canAudit('VCH-1', denied)).toBe(false);
  });
});

describe('resolveRequest project visibility filtering', () => {
  test('filters refMatches by canBrowseProject so unbrowsable projects are not leaked in choices', async () => {
    const deps = makeDeps({
      listRequests: vi.fn(async () => [
        { issueKey: 'VCH-10', ref: 'PBC-010' },
        { issueKey: 'SEC-10', ref: 'PBC-010' },
      ]),
      canBrowseProject: vi.fn(async (proj) => proj === 'VCH'),
    });

    // Only VCH is visible, so it resolves directly to VCH-10 without leaking SEC-10
    expect(await resolveRequest('pbc 10', {}, deps)).toEqual({ issueKey: 'VCH-10' });
  });

  test('returns not found or no access when ref only matches in unbrowsable projects', async () => {
    const deps = makeDeps({
      listRequests: vi.fn(async () => [{ issueKey: 'SEC-10', ref: 'PBC-010' }]),
      canBrowseProject: vi.fn(async () => false),
    });

    expect(await resolveRequest('pbc 10', {}, deps)).toEqual({
      error: 'not found or no access',
    });
  });
});

describe('resolveProject on unsaved fresh site', () => {
  test('returns safe error without querying Jira when no setup or requests exist', async () => {
    const canBrowseProject = vi.fn(async () => true);
    const deps = makeDeps({
      listProjects: vi.fn(async () => []),
      canBrowseProject,
    });

    expect(await resolveProject(undefined, {}, deps)).toEqual({
      error: "You can't see any Vouch engagement.",
    });
    expect(canBrowseProject).not.toHaveBeenCalled();
  });
});
