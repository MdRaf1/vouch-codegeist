import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';
import { generateDemoArtifacts } from '../../scripts/make-demo-files';
import { DEMO_ENGAGEMENT } from '../../src/demo/demoData';

const __dirname = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(__dirname, '../../..');
const committedZipPath = resolve(repoRoot, 'demo-files/vouch-demo-files.zip');

function listZipEntries(zipPath: string): { names: string[]; readme: string } {
  const raw = execFileSync(
    'python3',
    [
      '-I',
      '-c',
      `import json, sys, zipfile
with zipfile.ZipFile(sys.argv[1], 'r') as z:
    bad = z.testzip()
    if bad is not None:
        raise RuntimeError(f"Corrupt zip entry: {bad}")
    names = z.namelist()
    readme = z.read('README.txt').decode('utf-8') if 'README.txt' in names else ''
    print(json.dumps({'names': names, 'readme': readme}))`,
      zipPath,
    ],
    { encoding: 'utf8' }
  );
  return JSON.parse(raw) as { names: string[]; readme: string };
}

describe('make-demo-files v3 generator and judges zip', () => {
  test('generates byte-identical demoFiles/ and vouch-demo-files.zip across repeated runs', async () => {
    const tmpA = mkdtempSync(join(tmpdir(), 'vouch-demo-a-'));
    const tmpB = mkdtempSync(join(tmpdir(), 'vouch-demo-b-'));
    try {
      const dirA = join(tmpA, 'demoFiles');
      const zipA = join(tmpA, 'vouch-demo-files.zip');
      const dirB = join(tmpB, 'demoFiles');
      const zipB = join(tmpB, 'vouch-demo-files.zip');

      await generateDemoArtifacts({ demoFilesDir: dirA, zipPath: zipA, writeIndex: true });
      await generateDemoArtifacts({ demoFilesDir: dirB, zipPath: zipB, writeIndex: true });

      const filesA = readdirSync(dirA).sort();
      const filesB = readdirSync(dirB).sort();
      expect(filesA).toEqual(filesB);
      expect(filesA).toContain('index.ts');

      for (const name of filesA) {
        const bytesA = readFileSync(join(dirA, name));
        const bytesB = readFileSync(join(dirB, name));
        expect(Buffer.compare(bytesA, bytesB), `non-deterministic file: ${name}`).toBe(0);
      }

      const zipBytesA = readFileSync(zipA);
      const zipBytesB = readFileSync(zipB);
      expect(Buffer.compare(zipBytesA, zipBytesB), 'non-deterministic zip').toBe(0);
      expect(zipBytesA.byteLength).toBeGreaterThan(1000);
      expect(zipBytesA.byteLength).toBeLessThan(10 * 1024 * 1024);

      // Verify committed zip exists and matches generator output byte-for-byte
      expect(existsSync(committedZipPath), `missing ${committedZipPath}`).toBe(true);
      const committedBytes = readFileSync(committedZipPath);
      expect(Buffer.compare(committedBytes, zipBytesA), 'committed zip out of date').toBe(0);
    } finally {
      rmSync(tmpA, { recursive: true, force: true });
      rmSync(tmpB, { recursive: true, force: true });
    }
  }, 30000);

  test('committed vouch-demo-files.zip is valid, under 10 MB, and has README.txt plus good/ and bad/ for every request', () => {
    expect(existsSync(committedZipPath)).toBe(true);
    const stat = statSync(committedZipPath);
    expect(stat.size).toBeGreaterThan(0);
    expect(stat.size).toBeLessThan(10 * 1024 * 1024);

    const { names, readme } = listZipEntries(committedZipPath);
    expect(names).toContain('README.txt');
    expect(readme).toContain('PBC-021');
    expect(readme).toContain('Vouch assistant');

    for (const forbidden of [
      'EBL',
      'Eastern Bank',
      'Standard Chartered',
      'HSBC',
      'Citibank',
      'BRAC Bank',
      'City Bank',
      'Dutch-Bangla',
    ]) {
      expect(readme).not.toContain(forbidden);
    }

    for (const req of DEMO_ENGAGEMENT.requests) {
      const goodFiles = names.filter((n) => n.startsWith(`${req.ref}/good/`) && !n.endsWith('/'));
      const badFiles = names.filter((n) => n.startsWith(`${req.ref}/bad/`) && !n.endsWith('/'));
      expect(goodFiles.length, `${req.ref} missing good/ files in zip`).toBeGreaterThan(0);
      expect(badFiles.length, `${req.ref} missing bad/ files in zip`).toBeGreaterThan(0);
      expect(readme, `README.txt missing ${req.ref}`).toContain(req.ref);
    }
  });

  test('no filename in demoFiles/ or vouch-demo-files.zip has a PBC- prefix or defect-hint substring', () => {
    const forbiddenSubstrings = [
      'wrong',
      'bad',
      'missing',
      'short',
      'words-only',
      'scanned',
      'mismatch',
      'defect',
      'fail',
      'override',
      'ambiguous',
      'good',
    ];

    const demoFilesDir = resolve(__dirname, '../../src/demo/demoFiles');
    const diskNames = readdirSync(demoFilesDir).filter((n) => n !== 'index.ts');
    expect(diskNames.length).toBeGreaterThan(20);

    const { names: zipEntries } = listZipEntries(committedZipPath);
    const zipBasenames = zipEntries
      .filter((n) => n !== 'README.txt' && !n.endsWith('/'))
      .map((n) => n.split('/').pop()!);
    expect(zipBasenames.length).toBeGreaterThan(50);

    for (const filename of [...diskNames, ...zipBasenames]) {
      expect(filename, `PBC- prefix in ${filename}`).not.toMatch(/^PBC-/i);
      const lower = filename.toLowerCase();
      for (const hint of forbiddenSubstrings) {
        expect(lower, `defect hint "${hint}" in ${filename}`).not.toContain(hint);
      }
    }
  });
});

import { createRepo, type KvsLike } from '../../src/store/repo';
import { processJob } from '../../src/worker/pipeline';

function makeMemoryKvs(): KvsLike {
  const data = new Map<string, unknown>();
  return {
    async get<T>(key: string): Promise<T | undefined> {
      return data.get(key) as T | undefined;
    },
    async set(key: string, value: unknown): Promise<void> {
      data.set(key, value);
    },
  };
}

function readZipFolder(zipPath: string, prefix: string): Array<{ filename: string; bytes: Uint8Array; mime: string }> {
  const raw = execFileSync(
    'python3',
    [
      '-I',
      '-c',
      `import base64, json, sys, zipfile
zip_path, prefix = sys.argv[1], sys.argv[2]
out = []
with zipfile.ZipFile(zip_path, 'r') as z:
    for name in z.namelist():
        if name.startswith(prefix) and not name.endswith('/'):
            fn = name.split('/')[-1]
            out.append({'filename': fn, 'b64': base64.b64encode(z.read(name)).decode('ascii')})
print(json.dumps(out))`,
      zipPath,
      prefix,
    ],
    { encoding: 'utf8' }
  );
  const parsed = JSON.parse(raw) as Array<{ filename: string; b64: string }>;
  return parsed.map((item) => ({
    filename: item.filename,
    bytes: new Uint8Array(Buffer.from(item.b64, 'base64')),
    mime: item.filename.endsWith('.xlsx')
      ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
      : 'application/pdf',
  }));
}

async function runPipelineOnZipFolder(ref: string, variant: 'good' | 'bad'): Promise<string> {
  const req = DEMO_ENGAGEMENT.requests.find((r) => r.ref === ref)!;
  const files = readZipFolder(committedZipPath, `${ref}/${variant}/`);
  const kvs = makeMemoryKvs();
  const repo = createRepo(kvs, { now: () => '2026-12-11T10:00:00.000Z' });
  await repo.saveSettings({
    projectKey: 'VCH',
    serviceDeskId: '42',
    requestTypeId: '205',
    statusMap: {},
    entityName: DEMO_ENGAGEMENT.entityName,
    periodStart: DEMO_ENGAGEMENT.periodStart,
    periodEnd: DEMO_ENGAGEMENT.periodEnd,
    currency: DEMO_ENGAGEMENT.currency,
    dateOrder: DEMO_ENGAGEMENT.dateOrder,
    amountToleranceMinor: DEMO_ENGAGEMENT.amountToleranceMinor,
  });
  const issueKey = `VCH-${ref.replace('PBC-', '')}`;
  await repo.saveRequest({
    issueKey,
    projectKey: 'VCH',
    ref: req.ref,
    title: req.title,
    area: req.area,
    owner: req.owner,
    dueDate: '2026-12-20',
    kind: req.kind,
    sampleLines: req.sampleLines,
    ...(req.schedule ? { schedule: req.schedule } : {}),
    ...(req.document ? { document: req.document } : {}),
    status: 'requested',
    bounceCount: 0,
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
  });

  const attachments = files.map((f, idx) => ({
    id: `att-${idx + 1}`,
    filename: f.filename,
    mimeType: f.mime,
    size: f.bytes.byteLength,
    bytes: f.bytes,
  }));

  await processJob(
    { type: 'check', issueKey, trigger: 'submit' },
    {
      repo,
      listAttachments: async () => attachments.map(({ bytes: _b, ...rest }) => rest),
      downloadAttachment: async (id) => attachments.find((a) => a.id === id)!.bytes,
      setStatus: async () => 'done',
      postCustomerComment: async () => ({ ok: true, status: 201 }),
      now: () => '2026-12-11T10:00:00.000Z',
    }
  );

  const updated = await repo.getRequest(issueKey);
  return updated!.status;
}

describe('judges zip good/ vs bad/ pipeline verification', () => {
  test('bad/ bounces and good/ passes for open Requested items across all request kinds', async () => {
    for (const ref of ['PBC-005', 'PBC-006', 'PBC-012', 'PBC-015', 'PBC-029', 'PBC-030', 'PBC-034']) {
      expect(await runPipelineOnZipFolder(ref, 'bad'), `${ref} bad/ should bounce`).toBe('needs_changes');
      expect(await runPipelineOnZipFolder(ref, 'good'), `${ref} good/ should pass`).toBe('ready_review');
    }
  }, 30000);
});
