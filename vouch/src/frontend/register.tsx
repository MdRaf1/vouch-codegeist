import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Box,
  Button,
  DynamicTable,
  FileCard,
  Heading,
  Inline,
  Link,
  Lozenge,
  SectionMessage,
  Spinner,
  Stack,
  Text,
  xcss,
} from '@forge/react';
import { invoke } from '@forge/bridge';
import { formatDisplayDate, formatDisplayDateTime } from '../domain/messages';
import { saveBlobAs } from './download';
import {
  registerFileName,
  toCsv,
  toPrintableHtml,
  type RegisterData,
  type RegisterRequest,
} from '../domain/registerExport';
import type { VouchStatus } from '../domain/types';

export const EMPTY_REGISTER_MESSAGE =
  'No Vouch requests yet. Load the demo engagement in Vouch setup, or paste a request list on the Import tab.';

const fullWidthBox = xcss({ width: '100%' });

type LozengeAppearance = 'default' | 'inprogress' | 'moved' | 'removed' | 'success';

const STATUS_APPEARANCES: Record<VouchStatus, LozengeAppearance> = {
  requested: 'default',
  submitted: 'inprogress',
  needs_changes: 'removed',
  ready_review: 'moved',
  ready_manual: 'moved',
  accepted: 'success',
};

const REGISTER_HEAD = {
  cells: [
    { key: 'ref', content: 'Ref' },
    { key: 'title', content: 'Title' },
    { key: 'area', content: 'Area' },
    { key: 'status', content: 'Status' },
    { key: 'files', content: 'Files' },
    { key: 'lastCheck', content: 'Last check' },
    { key: 'accepted', content: 'Accepted' },
  ],
};

function unwrapRegisterResponse(
  raw: unknown
): { data: RegisterData | null; error: string | null } {
  const candidate =
    raw && typeof raw === 'object' && 'body' in raw
      ? (raw as { body?: unknown }).body
      : raw;
  if (!candidate || typeof candidate !== 'object') {
    return { data: null, error: 'Failed to load evidence register.' };
  }
  const obj = candidate as Record<string, unknown>;
  if (typeof obj.error === 'string' && obj.error.trim()) {
    return { data: null, error: obj.error.trim() };
  }
  if (
    typeof obj.engagementName === 'string' &&
    typeof obj.generatedAt === 'string' &&
    Array.isArray(obj.requests)
  ) {
    return { data: candidate as RegisterData, error: null };
  }
  return { data: null, error: 'Failed to load evidence register.' };
}

function formatFilesCell(req: RegisterRequest): string {
  if (req.files.length === 0) return '0';
  const activeCount = req.files.filter((f) => f.state === 'active').length;
  if (activeCount === req.files.length) {
    return String(req.files.length);
  }
  return `${activeCount} active (${req.files.length} total)`;
}

function formatLastCheckCell(req: RegisterRequest): string {
  if (!req.lastRun) return '—';
  const datePart = formatDisplayDate(req.lastRun.at.slice(0, 10));
  return `${req.lastRun.overall} · ${datePart}`;
}

function formatAcceptedCell(req: RegisterRequest): string {
  if (!req.accepted) return '—';
  const datePart = formatDisplayDate(req.accepted.at.slice(0, 10));
  const parts = [`${req.accepted.byName} · ${datePart}`];
  if (req.accepted.overrideReason) {
    parts.push('with override');
  }
  if (req.accepted.demo) {
    parts.push('(demo data)');
  }
  return parts.join(' ');
}

function deriveProjectKey(data: RegisterData): string {
  if (data.project && data.project.trim()) {
    return data.project.trim();
  }
  const firstKey = data.requests[0]?.issueKey ?? '';
  const dash = firstKey.indexOf('-');
  if (dash > 0) {
    return firstKey.slice(0, dash);
  }
  return 'vouch';
}

export const RegisterTab = () => {
  const [data, setData] = useState<RegisterData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [downloadError, setDownloadError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const raw = await invoke<unknown>('getRegister');
      const parsed = unwrapRegisterResponse(raw);
      if (parsed.error) {
        setData(null);
        setError(parsed.error);
      } else {
        setData(parsed.data);
      }
    } catch (err: unknown) {
      setData(null);
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const exportsMemo = useMemo(() => {
    if (!data) return null;
    const project = deriveProjectKey(data);
    const csvText = toCsv(data);
    const htmlText = toPrintableHtml(data);
    const csvBlob = new Blob([csvText], { type: 'text/csv;charset=utf-8' });
    const htmlBlob = new Blob([htmlText], { type: 'text/html;charset=utf-8' });
    return {
      csvFileName: registerFileName(project, data.generatedAt, 'csv'),
      csvSize: csvBlob.size,
      csvText,
      htmlFileName: registerFileName(project, data.generatedAt, 'html'),
      htmlSize: htmlBlob.size,
      htmlText,
    };
  }, [data]);

  if (loading && !data) {
    return (
      <Box xcss={fullWidthBox}>
        <Inline space="space.100" alignBlock="center">
          <Spinner />
          <Text>Loading register…</Text>
        </Inline>
      </Box>
    );
  }

  if (error) {
    return (
      <Box xcss={fullWidthBox}>
        <Stack space="space.150">
          <SectionMessage appearance="error">
            <Text>{error}</Text>
          </SectionMessage>
          <Inline>
            <Button
              appearance="default"
              isDisabled={loading}
              onClick={() => {
                void load();
              }}
            >
              Refresh
            </Button>
          </Inline>
        </Stack>
      </Box>
    );
  }

  if (!data) {
    return null;
  }

  const updatedLine = `Updated ${formatDisplayDateTime(data.generatedAt)}`;

  if (data.requests.length === 0) {
    return (
      <Box xcss={fullWidthBox}>
        <Stack space="space.200">
          <SectionMessage appearance="information">
            <Text>{EMPTY_REGISTER_MESSAGE}</Text>
          </SectionMessage>
          <Inline space="space.150" alignBlock="center">
            <Text>{updatedLine}</Text>
            <Button
              appearance="default"
              isDisabled={loading}
              onClick={() => {
                void load();
              }}
            >
              {loading ? 'Refreshing…' : 'Refresh'}
            </Button>
          </Inline>
        </Stack>
      </Box>
    );
  }

  const rows = data.requests.map((req) => ({
    key: req.issueKey,
    cells: [
      {
        key: 'ref',
        content: <Link href={`/browse/${req.issueKey}`}>{req.ref}</Link>,
      },
      { key: 'title', content: req.title },
      { key: 'area', content: req.area },
      {
        key: 'status',
        content: (
          <Lozenge appearance={STATUS_APPEARANCES[req.status] ?? 'default'}>
            {req.statusLabel || req.status}
          </Lozenge>
        ),
      },
      { key: 'files', content: formatFilesCell(req) },
      { key: 'lastCheck', content: formatLastCheckCell(req) },
      { key: 'accepted', content: formatAcceptedCell(req) },
    ],
  }));

  return (
    <Box xcss={fullWidthBox}>
      <Stack space="space.250" grow="fill">
        <Stack space="space.100">
          <Heading as="h3">{`Evidence register: ${data.engagementName}`}</Heading>
          <Inline space="space.150" alignBlock="center">
            <Text>{updatedLine}</Text>
            <Button
              appearance="default"
              isDisabled={loading}
              onClick={() => {
                void load();
              }}
            >
              {loading ? 'Refreshing…' : 'Refresh'}
            </Button>
          </Inline>
        </Stack>

        <DynamicTable head={REGISTER_HEAD} rows={rows} />

        {exportsMemo && (
          <Stack space="space.100">
            <Heading as="h4">Exports</Heading>
            <Inline space="space.150" shouldWrap>
              <FileCard
                fileName={exportsMemo.csvFileName}
                fileType="text/csv"
                fileSize={exportsMemo.csvSize}
                onDownload={() => {
                  setDownloadError(null);
                  try {
                    const blob = new Blob([exportsMemo.csvText], {
                      type: 'text/csv;charset=utf-8',
                    });
                    saveBlobAs(blob, exportsMemo.csvFileName);
                  } catch {
                    setDownloadError('Your browser blocked the download.');
                  }
                }}
              />
              <FileCard
                fileName={exportsMemo.htmlFileName}
                fileType="text/html"
                fileSize={exportsMemo.htmlSize}
                onDownload={() => {
                  setDownloadError(null);
                  try {
                    const blob = new Blob([exportsMemo.htmlText], {
                      type: 'text/html;charset=utf-8',
                    });
                    saveBlobAs(blob, exportsMemo.htmlFileName);
                  } catch {
                    setDownloadError('Your browser blocked the download.');
                  }
                }}
              />
            </Inline>
            {downloadError && (
              <SectionMessage appearance="warning">
                <Text>{downloadError}</Text>
              </SectionMessage>
            )}
          </Stack>
        )}
      </Stack>
    </Box>
  );
};
