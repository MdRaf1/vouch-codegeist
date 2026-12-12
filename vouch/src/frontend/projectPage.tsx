import React, { useEffect, useState } from 'react';
import ForgeReconciler, {
  Box,
  Button,
  DynamicTable,
  Heading,
  HelperMessage,
  Inline,
  Label,
  Lozenge,
  SectionMessage,
  Spinner,
  Stack,
  Tab,
  TabList,
  TabPanel,
  Tabs,
  Text,
  TextArea,
  xcss,
} from '@forge/react';
import { invoke } from '@forge/bridge';
import { DashboardTab } from './dashboard';
import { resolveInitialProjectTab } from './dashboardViewModel';
import { RegisterTab } from './register';

interface NormalizedPreviewRow {
  ref: string;
  area: string;
  kind: string;
  title: string;
  dueDate: string;
  owner: string;
  lineCount: number;
  alreadyExists: boolean;
}

interface NormalizedImportError {
  row: number;
  message: string;
}

interface NormalizedPreviewResult {
  requests: NormalizedPreviewRow[];
  totalLines: number;
  errors: NormalizedImportError[];
  error: string | null;
}

interface NormalizedRunImportResult {
  created: string[];
  skipped: string[];
  errors: NormalizedImportError[];
  error: string | null;
}

function unwrapResponse(raw: unknown): Record<string, unknown> | null {
  const candidate =
    raw && typeof raw === 'object' && 'body' in raw
      ? (raw as { body?: unknown }).body
      : raw;
  if (!candidate || typeof candidate !== 'object') {
    return null;
  }
  return candidate as Record<string, unknown>;
}

function readString(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function readNumber(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

function normalizeErrors(raw: unknown): NormalizedImportError[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  const out: NormalizedImportError[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const message = readString(obj.message).trim();
    if (!message) continue;
    out.push({
      row: readNumber(obj.row),
      message,
    });
  }
  return out;
}

function normalizeStringArray(raw: unknown): string[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  return raw.filter((v): v is string => typeof v === 'string' && v.trim().length > 0);
}

export function normalizePreviewResult(raw: unknown): NormalizedPreviewResult {
  const obj = unwrapResponse(raw);
  if (!obj) {
    return { requests: [], totalLines: 0, errors: [], error: null };
  }
  const topError = readString(obj.error).trim();
  if (topError) {
    return { requests: [], totalLines: 0, errors: [], error: topError };
  }
  const rawRequests = Array.isArray(obj.requests) ? obj.requests : [];
  const requests: NormalizedPreviewRow[] = [];
  for (const item of rawRequests) {
    if (!item || typeof item !== 'object') continue;
    const r = item as Record<string, unknown>;
    requests.push({
      ref: readString(r.ref),
      area: readString(r.area),
      kind: readString(r.kind),
      title: readString(r.title),
      dueDate: readString(r.dueDate),
      owner: readString(r.owner),
      lineCount: readNumber(r.lineCount),
      alreadyExists: Boolean(r.alreadyExists),
    });
  }
  return {
    requests,
    totalLines: readNumber(obj.totalLines),
    errors: normalizeErrors(obj.errors),
    error: null,
  };
}

export function normalizeRunImportResult(raw: unknown): NormalizedRunImportResult {
  const obj = unwrapResponse(raw);
  if (!obj) {
    return { created: [], skipped: [], errors: [], error: null };
  }
  const topError = readString(obj.error).trim();
  if (topError) {
    return { created: [], skipped: [], errors: [], error: topError };
  }
  return {
    created: normalizeStringArray(obj.created),
    skipped: normalizeStringArray(obj.skipped),
    errors: normalizeErrors(obj.errors),
    error: null,
  };
}

const fullWidthBox = xcss({ width: '100%' });

const PREVIEW_HEAD = {
  cells: [
    { key: 'ref', content: 'Ref' },
    { key: 'area', content: 'Area' },
    { key: 'kind', content: 'Kind' },
    { key: 'title', content: 'Title' },
    { key: 'lines', content: 'Lines' },
    { key: 'due', content: 'Due' },
    { key: 'owner', content: 'Owner' },
    { key: 'status', content: 'Status' },
  ],
};

const ImportTab = () => {
  const [text, setText] = useState('');
  const [preview, setPreview] = useState<NormalizedPreviewResult | null>(null);
  const [runResult, setRunResult] = useState<NormalizedRunImportResult | null>(null);
  const [busy, setBusy] = useState<'preview' | 'create' | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const handleTextChange = (value: string) => {
    setText(value);
    setPreview(null);
    setRunResult(null);
    setActionError(null);
  };

  const handlePreview = async () => {
    setBusy('preview');
    setActionError(null);
    setRunResult(null);
    try {
      const raw = await invoke<unknown>('previewImport', { text });
      const normalized = normalizePreviewResult(raw);
      if (normalized.error) {
        setPreview(null);
        setActionError(normalized.error);
      } else {
        setPreview(normalized);
      }
    } catch (err: unknown) {
      setPreview(null);
      setActionError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  };

  const handleCreate = async () => {
    setBusy('create');
    setActionError(null);
    try {
      const raw = await invoke<unknown>('runImport', { text });
      const normalized = normalizeRunImportResult(raw);
      if (normalized.error) {
        setActionError(normalized.error);
      } else {
        setRunResult(normalized);
      }
    } catch (err: unknown) {
      setActionError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  };

  const canCreate =
    busy === null &&
    preview !== null &&
    preview.errors.length === 0 &&
    preview.requests.length > 0;

  const previewRows = (preview?.requests ?? []).map((row, idx) => ({
    key: `${row.ref}-${idx}`,
    cells: [
      { key: 'ref', content: row.ref || '—' },
      { key: 'area', content: row.area || '—' },
      { key: 'kind', content: row.kind || '—' },
      { key: 'title', content: row.title || '—' },
      { key: 'lines', content: String(row.lineCount) },
      { key: 'due', content: row.dueDate || '—' },
      { key: 'owner', content: row.owner || '—' },
      {
        key: 'status',
        content: row.alreadyExists ? (
          <Lozenge appearance="default">Already exists</Lozenge>
        ) : (
          <Lozenge appearance="new">New</Lozenge>
        ),
      },
    ],
  }));

  return (
    <Box xcss={fullWidthBox}>
      <Stack space="space.200" grow="fill">
        <Box xcss={fullWidthBox}>
          <Stack space="space.100" grow="fill">
            <Label labelFor="vouch-import-paste">Request list</Label>
            <Box xcss={fullWidthBox}>
              <TextArea
                id="vouch-import-paste"
                name="importText"
                minimumRows={10}
                resize="vertical"
                placeholder="Ref&#9;Audit Area&#9;Type&#9;Title&#9;Due Date&#9;Owner"
                value={text}
                onChange={(e) => handleTextChange(e.target.value)}
              />
            </Box>
            <HelperMessage>
              Copy your request list from Excel (including the header row) and paste it here.
            </HelperMessage>
          </Stack>
        </Box>

      <Inline space="space.100">
        <Button
          appearance="default"
          isDisabled={busy !== null || text.trim().length === 0}
          onClick={() => {
            void handlePreview();
          }}
        >
          {busy === 'preview' ? 'Previewing…' : 'Preview'}
        </Button>
        <Button
          appearance="primary"
          isDisabled={!canCreate}
          onClick={() => {
            void handleCreate();
          }}
        >
          {busy === 'create' ? 'Creating…' : 'Create'}
        </Button>
      </Inline>

      {actionError && (
        <SectionMessage appearance="error">
          <Text>{actionError}</Text>
        </SectionMessage>
      )}

      {preview && preview.errors.length > 0 && (
        <SectionMessage appearance="error" title="Fix these rows before creating requests">
          <Stack space="space.050">
            {preview.errors.map((err, idx) => (
              <Text key={`${err.row}-${idx}`}>{err.message}</Text>
            ))}
          </Stack>
        </SectionMessage>
      )}

      {preview && preview.requests.length > 0 && (
        <Stack space="space.100">
          <Heading as="h4">
            {`Preview (${preview.requests.length} requests, ${preview.totalLines} sample lines)`}
          </Heading>
          <DynamicTable head={PREVIEW_HEAD} rows={previewRows} />
        </Stack>
      )}

      {preview && preview.errors.length === 0 && preview.requests.length === 0 && (
        <Text>No requests found in pasted text.</Text>
      )}

      {runResult && runResult.errors.length > 0 && (
        <SectionMessage appearance="error" title="Import failed">
          <Stack space="space.050">
            {runResult.errors.map((err, idx) => (
              <Text key={`${err.row}-${idx}`}>{err.message}</Text>
            ))}
          </Stack>
        </SectionMessage>
      )}

      {runResult && runResult.errors.length === 0 && (
        <SectionMessage appearance="success" title="Import complete">
          <Stack space="space.050">
            <Text>
              {runResult.created.length > 0
                ? `Created: ${runResult.created.join(', ')}`
                : 'No new requests created.'}
            </Text>
            {runResult.skipped.length > 0 && (
              <Text>{`Skipped (already exists): ${runResult.skipped.join(', ')}`}</Text>
            )}
          </Stack>
        </SectionMessage>
      )}
      </Stack>
    </Box>
  );
};

const ProjectPage = () => {
  const [selectedTab, setSelectedTab] = useState<number | null>(null);

  useEffect(() => {
    let active = true;
    invoke<unknown>('getDashboard')
      .then((res) => {
        if (!active) return;
        setSelectedTab(resolveInitialProjectTab(res));
      })
      .catch(() => {
        if (active) {
          setSelectedTab(0);
        }
      });
    return () => {
      active = false;
    };
  }, []);

  if (selectedTab === null) {
    return (
      <Box xcss={fullWidthBox}>
        <Spinner label="Loading Vouch" />
      </Box>
    );
  }

  return (
    <Box xcss={fullWidthBox}>
      <Tabs
        id="vouch-project-tabs"
        selected={selectedTab}
        onChange={(index) => setSelectedTab(index)}
      >
        <TabList>
          <Tab>Import</Tab>
          <Tab>Dashboard</Tab>
          <Tab>Register</Tab>
        </TabList>
        <TabPanel>
          <ImportTab />
        </TabPanel>
        <TabPanel>
          <DashboardTab />
        </TabPanel>
        <TabPanel>
          <RegisterTab />
        </TabPanel>
      </Tabs>
    </Box>
  );
};

ForgeReconciler.render(
  <React.StrictMode>
    <ProjectPage />
  </React.StrictMode>
);
