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
import { formatAmountMinor, formatDisplayDateTime } from '../domain/messages';
import {
  AUDITOR_EVIDENCE_COLUMNS,
  formatAuditorFileLabel,
  formatLocalTime,
  formatMatchedFile,
  normalizeAuditorView,
  verdictAppearance,
  type AuditorView,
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

const EVIDENCE_HEAD = {
  cells: [...AUDITOR_EVIDENCE_COLUMNS],
};

const SUMMARY_HEAD = {
  cells: [
    { key: 'field', content: 'Item' },
    { key: 'found', content: 'Found' },
    { key: 'expected', content: 'Expected / Source' },
  ],
};

const RUNS_HEAD = {
  cells: [
    { key: 'seq', content: 'Run' },
    { key: 'trigger', content: 'Trigger' },
    { key: 'at', content: 'Checked at' },
    { key: 'overall', content: 'Overall' },
  ],
};

const AuditorPanel = () => {
  const [view, setView] = useState<AuditorView | null>(null);
  const [loading, setLoading] = useState(true);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const [overrideReason, setOverrideReason] = useState('');
  const [showEarlierAcceptances, setShowEarlierAcceptances] = useState(false);
  const [waitingForRunSeq, setWaitingForRunSeq] = useState<number | null>(null);

  const mountedRef = useRef(true);
  const pollTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const waitingForRunSeqRef = useRef<number | null>(null);
  waitingForRunSeqRef.current = waitingForRunSeq;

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
        const normalized = normalizeAuditorView(res);
        setView(normalized);
        setError(null);
        if (
          waitingForRunSeqRef.current !== null &&
          (normalized.runs[0]?.seq ?? 0) > waitingForRunSeqRef.current
        ) {
          setWaitingForRunSeq(null);
          stopPolling();
        }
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
  }, [stopPolling]);

  const startPolling = useCallback(() => {
    stopPolling();
    const startedAt = Date.now();
    pollTimerRef.current = setInterval(() => {
      if (!mountedRef.current || Date.now() - startedAt >= POLL_MAX_MS) {
        stopPolling();
        if (mountedRef.current) {
          setWaitingForRunSeq(null);
        }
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

  const handleOverrideAndAccept = async () => {
    setBusyAction('override');
    setError(null);
    try {
      const res = await invoke<unknown>('overrideAndAccept', { reason: overrideReason });
      if (!mountedRef.current) return;
      const errMsg = extractError(res);
      if (errMsg) {
        setError(errMsg);
      } else {
        setView(normalizeAuditorView(res));
        setOverrideReason('');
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

  const handleConfirmProposal = async (proposalId: string) => {
    setBusyAction(`confirm:${proposalId}`);
    setError(null);
    const prevSeq = view?.runs[0]?.seq ?? 0;
    try {
      const res = await invoke<unknown>('confirmProposal', { proposalId });
      if (!mountedRef.current) return;
      const errMsg = extractError(res);
      if (errMsg) {
        setError(errMsg);
      } else {
        waitingForRunSeqRef.current = prevSeq;
        setWaitingForRunSeq(prevSeq);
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

  const handleRejectProposal = async (proposalId: string) => {
    setBusyAction(`reject:${proposalId}`);
    setError(null);
    try {
      const res = await invoke<unknown>('rejectProposal', { proposalId });
      if (!mountedRef.current) return;
      const errMsg = extractError(res);
      if (errMsg) {
        setError(errMsg);
      } else {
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
        content: formatMatchedFile(row, current.files),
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

  const scheduleRows = current.scheduleEvidence
    ? [
        {
          key: 'scheduleTotal',
          cells: [
            { key: 'field', content: 'Schedule total' },
            {
              key: 'found',
              content:
                current.scheduleEvidence.scheduleTotalMinor !== null
                  ? formatAmountMinor(current.scheduleEvidence.scheduleTotalMinor)
                  : '—',
            },
            { key: 'expected', content: formatAuditorFileLabel(current.scheduleEvidence.scheduleFile, current.files) },
          ],
        },
        {
          key: 'reportTotal',
          cells: [
            { key: 'field', content: 'Report total' },
            {
              key: 'found',
              content:
                current.scheduleEvidence.reportTotalMinor !== null
                  ? formatAmountMinor(current.scheduleEvidence.reportTotalMinor)
                  : '—',
            },
            { key: 'expected', content: formatAuditorFileLabel(current.scheduleEvidence.reportFile, current.files) },
          ],
        },
        {
          key: 'tbAmount',
          cells: [
            { key: 'field', content: 'Trial balance (TB)' },
            {
              key: 'found',
              content:
                current.scheduleEvidence.tbAmountMinor !== null
                  ? formatAmountMinor(current.scheduleEvidence.tbAmountMinor)
                  : '—',
            },
            { key: 'expected', content: 'Request TB' },
          ],
        },
        {
          key: 'asAt',
          cells: [
            { key: 'field', content: 'As-at date' },
            { key: 'found', content: current.scheduleEvidence.asAtFound ?? '—' },
            { key: 'expected', content: current.scheduleEvidence.asAtExpected ?? '—' },
          ],
        },
      ]
    : [];

  const documentRows = current.documentEvidence
    ? [
        {
          key: 'entity',
          cells: [
            { key: 'field', content: 'Entity' },
            { key: 'found', content: current.documentEvidence.entityFound ?? '—' },
            { key: 'expected', content: current.documentEvidence.entityExpected ?? '—' },
          ],
        },
        {
          key: 'account',
          cells: [
            { key: 'field', content: 'Account' },
            { key: 'found', content: current.documentEvidence.accountFound ?? '—' },
            { key: 'expected', content: current.documentEvidence.accountExpected ?? '—' },
          ],
        },
        {
          key: 'period',
          cells: [
            { key: 'field', content: 'Period' },
            { key: 'found', content: current.documentEvidence.periodFound ?? '—' },
            { key: 'expected', content: current.documentEvidence.periodExpected ?? '—' },
          ],
        },
        {
          key: 'pages',
          cells: [
            { key: 'field', content: 'Pages' },
            { key: 'found', content: String(current.documentEvidence.pages) },
            { key: 'expected', content: 'Active files' },
          ],
        },
      ]
    : [];

  const runRows = current.runs.map((runItem) => ({
    key: `run-${runItem.seq}`,
    cells: [
      { key: 'seq', content: `#${runItem.seq}` },
      { key: 'trigger', content: runItem.trigger },
      { key: 'at', content: formatLocalTime(runItem.at) || '—' },
      {
        key: 'overall',
        content: (
          <Lozenge appearance={verdictAppearance(runItem.overall)}>{runItem.overall}</Lozenge>
        ),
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

      {current.reopenedBanner && (
        <SectionMessage appearance="warning">
          <Text>{current.reopenedBanner}</Text>
        </SectionMessage>
      )}

      {current.snapshotHistory.length > 0 && (
        <Stack space="space.100">
          <Inline>
            <Button
              appearance="subtle"
              onClick={() => setShowEarlierAcceptances((prev) => !prev)}
            >
              {`Earlier acceptances (${current.snapshotHistory.length})`}
            </Button>
          </Inline>
          {showEarlierAcceptances && (
            <Stack space="space.050">
              {current.snapshotHistory.map((snap, idx) => (
                <Inline
                  key={`${snap.runId}-${snap.acceptedAt}-${idx}`}
                  space="space.050"
                  alignBlock="center"
                >
                  {snap.acceptedBy &&
                  snap.acceptedBy.trim() &&
                  snap.acceptedBy.trim() !== 'unknown' ? (
                    <User accountId={snap.acceptedBy.trim()} />
                  ) : (
                    <Text>an auditor</Text>
                  )}
                  <Text>
                    {`· ${formatDisplayDateTime(snap.acceptedAt)} · run ${snap.runId} (seq ${snap.seq})`}
                  </Text>
                </Inline>
              ))}
            </Stack>
          )}
        </Stack>
      )}

      {current.status === 'accepted' && current.snapshot && (
        <SectionMessage
          appearance={current.acceptedOverride ? 'warning' : 'success'}
          title="Accepted snapshot"
        >
          <Stack space="space.050">
            {current.acceptedOverride && (
              <Text>{`Accepted with override: ${current.acceptedOverride.reason}`}</Text>
            )}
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

      {current.kind === 'schedule' ? (
        <Stack space="space.100">
          <Heading as="h4">Schedule evidence</Heading>
          {scheduleRows.length > 0 ? (
            <DynamicTable head={SUMMARY_HEAD} rows={scheduleRows} />
          ) : (
            <Text>No schedule evidence parsed yet.</Text>
          )}
        </Stack>
      ) : current.kind === 'document' ? (
        <Stack space="space.100">
          <Heading as="h4">Document evidence</Heading>
          {documentRows.length > 0 ? (
            <DynamicTable head={SUMMARY_HEAD} rows={documentRows} />
          ) : (
            <Text>No document evidence parsed yet.</Text>
          )}
        </Stack>
      ) : (
        <Stack space="space.100">
          <Heading as="h4">Evidence grid</Heading>
          {tableRows.length > 0 ? (
            <DynamicTable head={EVIDENCE_HEAD} rows={tableRows} />
          ) : (
            <Text>No sample lines configured for this request.</Text>
          )}
        </Stack>
      )}

      {current.proposals.length > 0 && (
        <Stack space="space.100">
          <Heading as="h4">Proposed by Rovo</Heading>
          {waitingForRunSeq !== null && (
            <SectionMessage appearance="information">
              <Text>Checks re-running…</Text>
            </SectionMessage>
          )}
          {current.proposals.map((proposal) => {
            const actorId =
              proposal.state === 'proposed' ? proposal.askedBy : proposal.decidedBy;
            const actorTime =
              proposal.state === 'proposed'
                ? proposal.at
                : (proposal.decidedAt ?? proposal.at);
            const actorVerb =
              proposal.state === 'confirmed'
                ? 'Confirmed by'
                : proposal.state === 'rejected'
                  ? 'Rejected by'
                  : 'Asked by';

            return (
              <SectionMessage
                key={proposal.id}
                appearance={proposal.state === 'confirmed' ? 'success' : 'information'}
                title={proposal.fileName}
              >
                <Stack space="space.050">
                  {proposal.fields.map((field) => (
                    <Text key={`${proposal.id}-${field.key}`}>
                      {`${field.label}: ${field.value}`}
                    </Text>
                  ))}
                  <Inline space="space.050" alignBlock="center">
                    <Text>{actorVerb}</Text>
                    {actorId && actorId.trim() && actorId.trim() !== 'unknown' ? (
                      <User accountId={actorId.trim()} />
                    ) : (
                      <Text>an auditor</Text>
                    )}
                    <Text>{`· ${formatDisplayDateTime(actorTime)}`}</Text>
                  </Inline>
                  {proposal.state === 'proposed' && (
                    <Inline space="space.100">
                      <Button
                        appearance="primary"
                        isDisabled={busyAction !== null}
                        onClick={() => {
                          void handleConfirmProposal(proposal.id);
                        }}
                      >
                        {busyAction === `confirm:${proposal.id}` ? 'Confirming…' : 'Confirm'}
                      </Button>
                      <Button
                        appearance="subtle"
                        isDisabled={busyAction !== null}
                        onClick={() => {
                          void handleRejectProposal(proposal.id);
                        }}
                      >
                        {busyAction === `reject:${proposal.id}` ? 'Rejecting…' : 'Reject'}
                      </Button>
                    </Inline>
                  )}
                </Stack>
              </SectionMessage>
            );
          })}
        </Stack>
      )}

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

      {current.canOverride && (
        <Stack space="space.100">
          <Label labelFor="vouch-override-reason">
            Override reason (required, at least 10 characters)
          </Label>
          <TextArea
            id="vouch-override-reason"
            name="overrideReason"
            placeholder="Explain why you are accepting despite failed checks…"
            value={overrideReason}
            onChange={(e) => setOverrideReason(e.target.value)}
          />
          <Inline space="space.100">
            <Button
              appearance="warning"
              isDisabled={busyAction !== null}
              onClick={() => {
                void handleOverrideAndAccept();
              }}
            >
              {busyAction === 'override' ? 'Overriding…' : 'Override and accept'}
            </Button>
          </Inline>
        </Stack>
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

      {runRows.length > 0 && (
        <Stack space="space.100">
          <Heading as="h4">Past check runs</Heading>
          <DynamicTable head={RUNS_HEAD} rows={runRows} />
        </Stack>
      )}
    </Stack>
  );
};

ForgeReconciler.render(
  <React.StrictMode>
    <AuditorPanel />
  </React.StrictMode>
);
