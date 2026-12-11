import React, { useCallback, useEffect, useRef, useState } from 'react';
import ForgeReconciler, {
  Button,
  DynamicTable,
  Heading,
  Inline,
  Label,
  Lozenge,
  SectionMessage,
  Stack,
  Text,
  TextArea,
  User,
} from '@forge/react';
import { invoke } from '@forge/bridge';
import { formatAmountMinor } from '../domain/messages';
import {
  AUDITOR_EVIDENCE_COLUMNS,
  formatLocalTime,
  normalizeAuditorView,
  type AuditorView,
  type EvidenceRow,
} from './auditorViewModel';

const POLL_INTERVAL_MS = 5000;
const POLL_MAX_MS = 60000;

function extractError(raw: unknown): string | null {
  const candidate =
    raw && typeof raw === 'object' && 'body' in raw
      ? (raw as { body?: unknown }).body
      : raw;
  if (
    candidate &&
    typeof candidate === 'object' &&
    'error' in candidate &&
    typeof (candidate as { error?: unknown }).error === 'string' &&
    (candidate as { error: string }).error.trim()
  ) {
    return (candidate as { error: string }).error.trim();
  }
  return null;
}

function formatMatchedFile(row: EvidenceRow): string {
  if (!row.matchedFile) {
    return '—';
  }
  if (row.matchedPages.length === 0) {
    return row.matchedFile;
  }
  const pagesLabel =
    row.matchedPages.length === 1
      ? `p. ${row.matchedPages[0]}`
      : `pp. ${row.matchedPages[0]}–${row.matchedPages[row.matchedPages.length - 1]}`;
  return `${row.matchedFile} (${pagesLabel})`;
}

const EVIDENCE_HEAD = {
  cells: [...AUDITOR_EVIDENCE_COLUMNS],
};

const AuditorPanel = () => {
  const [view, setView] = useState<AuditorView | null>(null);
  const [loading, setLoading] = useState(true);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState('');

  const mountedRef = useRef(true);
  const pollTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const stopPolling = useCallback(() => {
    if (pollTimerRef.current !== null) {
      clearInterval(pollTimerRef.current);
      pollTimerRef.current = null;
    }
  }, []);

  const fetchAuditorView = useCallback(async () => {
    try {
      const res = await invoke<unknown>('getAuditorView');
      if (!mountedRef.current) return;
      const errMsg = extractError(res);
      if (errMsg) {
        setError(errMsg);
      } else {
        setView(normalizeAuditorView(res));
        setError(null);
      }
    } catch (err: unknown) {
      if (mountedRef.current) {
        setError(err instanceof Error ? err.message : String(err));
      }
    } finally {
      if (mountedRef.current) {
        setLoading(false);
      }
    }
  }, []);

  const startPolling = useCallback(() => {
    stopPolling();
    const startedAt = Date.now();
    pollTimerRef.current = setInterval(() => {
      if (!mountedRef.current || Date.now() - startedAt >= POLL_MAX_MS) {
        stopPolling();
        return;
      }
      void fetchAuditorView();
    }, POLL_INTERVAL_MS);
  }, [fetchAuditorView, stopPolling]);

  useEffect(() => {
    mountedRef.current = true;
    void fetchAuditorView();
    return () => {
      mountedRef.current = false;
      stopPolling();
    };
  }, [fetchAuditorView, stopPolling]);

  const handleAccept = async () => {
    setBusyAction('accept');
    setError(null);
    try {
      const res = await invoke<unknown>('acceptEvidence');
      if (!mountedRef.current) return;
      const errMsg = extractError(res);
      if (errMsg) {
        setError(errMsg);
      } else {
        setView(normalizeAuditorView(res));
      }
    } catch (err: unknown) {
      if (mountedRef.current) {
        setError(err instanceof Error ? err.message : String(err));
      }
    } finally {
      if (mountedRef.current) {
        setBusyAction(null);
      }
    }
  };

  const handleSendBack = async () => {
    setBusyAction('sendBack');
    setError(null);
    try {
      const res = await invoke<unknown>('sendBack', { note });
      if (!mountedRef.current) return;
      const errMsg = extractError(res);
      if (errMsg) {
        setError(errMsg);
      } else {
        setView(normalizeAuditorView(res));
        setNote('');
      }
    } catch (err: unknown) {
      if (mountedRef.current) {
        setError(err instanceof Error ? err.message : String(err));
      }
    } finally {
      if (mountedRef.current) {
        setBusyAction(null);
      }
    }
  };

  const handleRecheck = async () => {
    setBusyAction('recheck');
    setError(null);
    try {
      const res = await invoke<unknown>('recheck');
      if (!mountedRef.current) return;
      const errMsg = extractError(res);
      if (errMsg) {
        setError(errMsg);
      } else {
        startPolling();
        await fetchAuditorView();
      }
    } catch (err: unknown) {
      if (mountedRef.current) {
        setError(err instanceof Error ? err.message : String(err));
      }
    } finally {
      if (mountedRef.current) {
        setBusyAction(null);
      }
    }
  };

  if (loading && !view) {
    return (
      <Stack space="space.100">
        <Text>Loading Vouch evidence…</Text>
      </Stack>
    );
  }

  if (!view && error) {
    return (
      <SectionMessage appearance="error">
        <Text>{error}</Text>
      </SectionMessage>
    );
  }

  const current = view ?? normalizeAuditorView(null);

  if (!current.isVouchRequest) {
    return (
      <Stack space="space.100">
        <Text>Not a Vouch request.</Text>
      </Stack>
    );
  }

  const tableRows = current.evidenceRows.map((row) => ({
    key: row.lineId,
    cells: [
      {
        key: 'line',
        content: `${row.lineId} (${row.docNumber})`,
      },
      {
        key: 'file',
        content: formatMatchedFile(row),
      },
      {
        key: 'docAmount',
        content: row.docAmountMinor !== null ? formatAmountMinor(row.docAmountMinor) : '—',
      },
      {
        key: 'ledgerAmount',
        content: formatAmountMinor(row.ledgerAmountMinor),
      },
      {
        key: 'docDate',
        content: row.docDate ?? '—',
      },
      {
        key: 'ledgerDate',
        content: row.ledgerDate || '—',
      },
      {
        key: 'status',
        content: <Lozenge appearance={row.statusAppearance}>{row.statusLabel}</Lozenge>,
      },
    ],
  }));

  return (
    <Stack space="space.200">
      <Inline space="space.100" alignBlock="center">
        <Lozenge appearance={current.statusAppearance}>{current.statusLabel}</Lozenge>
        {current.ref && (
          <Text>{current.title ? `${current.ref} · ${current.title}` : current.ref}</Text>
        )}
        {current.lastCheckedAt && (
          <Text color="color.text.subtlest">
            {`Last checked ${formatLocalTime(current.lastCheckedAt)}`}
          </Text>
        )}
      </Inline>

      {error && (
        <SectionMessage appearance="error">
          <Text>{error}</Text>
        </SectionMessage>
      )}

      {current.status === 'accepted' && current.snapshot && (
        <SectionMessage appearance="success" title="Accepted snapshot">
          <Stack space="space.050">
            <Inline space="space.050" alignBlock="center">
              <Text>Accepted by</Text>
              {current.snapshot.acceptedBy &&
              current.snapshot.acceptedBy.trim() &&
              current.snapshot.acceptedBy.trim() !== 'unknown' ? (
                <User accountId={current.snapshot.acceptedBy.trim()} />
              ) : (
                <Text>an auditor</Text>
              )}
              <Text>{`at ${formatLocalTime(current.snapshot.acceptedAt)}`}</Text>
            </Inline>
            <Text>
              {`Locked files: ${Object.keys(current.snapshot.fileHashes).length}`}
            </Text>
            <Text size="small" color="color.text.subtlest">
              {`Details: run ${current.snapshot.runId} (seq ${current.snapshot.seq})`}
            </Text>
          </Stack>
        </SectionMessage>
      )}

      <Stack space="space.100">
        <Heading as="h4">Evidence grid</Heading>
        {tableRows.length > 0 ? (
          <DynamicTable head={EVIDENCE_HEAD} rows={tableRows} />
        ) : (
          <Text>No sample lines configured for this request.</Text>
        )}
      </Stack>

      {current.results.length > 0 && (
        <Stack space="space.100">
          <Heading as="h4">Check results</Heading>
          {current.results.map((result) => (
            <Stack key={result.check} space="space.050">
              <Inline space="space.100" alignBlock="center">
                <Text>{result.check}</Text>
                <Lozenge appearance={result.verdictAppearance}>{result.verdict}</Lozenge>
              </Inline>
              {result.reasons.map((reason, idx) => (
                <Inline
                  key={`${result.check}-${reason.code}-${reason.lineId ?? idx}`}
                  space="space.100"
                  alignBlock="center"
                >
                  <Lozenge appearance="default">{reason.audience}</Lozenge>
                  <Text>{reason.message}</Text>
                </Inline>
              ))}
            </Stack>
          ))}
        </Stack>
      )}

      {current.warnings.length > 0 && (
        <SectionMessage appearance="warning" title="Warnings">
          <Stack space="space.050">
            {current.warnings.map((warning, idx) => (
              <Inline
                key={`${warning.code}-${warning.lineId ?? idx}`}
                space="space.100"
                alignBlock="center"
              >
                <Lozenge appearance="default">{warning.audience}</Lozenge>
                <Text>{warning.message}</Text>
              </Inline>
            ))}
          </Stack>
        </SectionMessage>
      )}

      <Stack space="space.100">
        <Label labelFor="vouch-send-back-note">Note for client (required to send back)</Label>
        <TextArea
          id="vouch-send-back-note"
          name="note"
          placeholder="Explain what the client needs to upload or clarify…"
          value={note}
          onChange={(e) => setNote(e.target.value)}
        />
      </Stack>

      <Inline space="space.100">
        <Button
          appearance="primary"
          isDisabled={busyAction !== null || current.status === 'accepted'}
          onClick={() => {
            void handleAccept();
          }}
        >
          {busyAction === 'accept' ? 'Accepting…' : 'Accept'}
        </Button>
        <Button
          appearance="warning"
          isDisabled={busyAction !== null}
          onClick={() => {
            void handleSendBack();
          }}
        >
          {busyAction === 'sendBack' ? 'Sending back…' : 'Send back'}
        </Button>
        <Button
          appearance="default"
          isDisabled={busyAction !== null}
          onClick={() => {
            void handleRecheck();
          }}
        >
          {busyAction === 'recheck' ? 'Re-checking…' : 'Re-check'}
        </Button>
      </Inline>
    </Stack>
  );
};

ForgeReconciler.render(
  <React.StrictMode>
    <AuditorPanel />
  </React.StrictMode>
);
