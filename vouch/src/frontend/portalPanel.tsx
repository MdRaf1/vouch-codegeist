import React, { useCallback, useEffect, useRef, useState } from 'react';
import ForgeReconciler, {
  Button,
  Heading,
  Inline,
  Lozenge,
  SectionMessage,
  Stack,
  Text,
} from '@forge/react';
import { invoke } from '@forge/bridge';
import { formatAmountMinor, formatDisplayDate } from '../domain/messages';
import {
  formatLastChecked,
  formatPortalFileCount,
  normalizePortalView,
  type PortalView,
} from './viewModel';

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

const PortalPanel = () => {
  const [view, setView] = useState<PortalView | null>(null);
  const [loading, setLoading] = useState(true);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const mountedRef = useRef(true);
  const pollTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const stopPolling = useCallback(() => {
    if (pollTimerRef.current !== null) {
      clearInterval(pollTimerRef.current);
      pollTimerRef.current = null;
    }
  }, []);

  const fetchPortalView = useCallback(async () => {
    try {
      const res = await invoke<unknown>('getPortalView');
      if (!mountedRef.current) return;
      const errMsg = extractError(res);
      if (errMsg) {
        setError(errMsg);
      } else {
        const normalized = normalizePortalView(res);
        setView(normalized);
        setError(null);
        if (!normalized.isSubmitting && pollTimerRef.current !== null) {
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
  }, []);

  const startPolling = useCallback(() => {
    stopPolling();
    const startedAt = Date.now();
    pollTimerRef.current = setInterval(() => {
      if (!mountedRef.current || Date.now() - startedAt >= POLL_MAX_MS) {
        stopPolling();
        return;
      }
      void fetchPortalView();
    }, POLL_INTERVAL_MS);
  }, [fetchPortalView, stopPolling]);

  useEffect(() => {
    mountedRef.current = true;
    void fetchPortalView();
    return () => {
      mountedRef.current = false;
      stopPolling();
    };
  }, [fetchPortalView, stopPolling]);

  useEffect(() => {
    if (view?.isSubmitting && pollTimerRef.current === null) {
      startPolling();
    }
  }, [view?.isSubmitting, startPolling]);

  const handleSubmit = async () => {
    setBusyAction('submit');
    setError(null);
    try {
      const res = await invoke<unknown>('submitForReview');
      if (!mountedRef.current) return;
      const errMsg = extractError(res);
      if (errMsg) {
        setError(errMsg);
      } else {
        setView(normalizePortalView(res));
        startPolling();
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

  const handleWithdraw = async (attachmentId: string) => {
    setBusyAction(`withdraw:${attachmentId}`);
    setError(null);
    try {
      const res = await invoke<unknown>('withdrawFile', { attachmentId });
      if (!mountedRef.current) return;
      const errMsg = extractError(res);
      if (errMsg) {
        setError(errMsg);
      } else {
        setView(normalizePortalView(res));
        startPolling();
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
        <Text>Loading Vouch check…</Text>
      </Stack>
    );
  }

  const current = view ?? normalizePortalView(null);
  const submitPending = current.isSubmitting || busyAction === 'submit';
  const lastCheckedText = formatLastChecked(current.lastCheckedAt);

  return (
    <Stack space="space.200">
      <Inline space="space.100" alignBlock="center">
        <Lozenge appearance={current.statusAppearance}>{current.statusLabel}</Lozenge>
        {lastCheckedText && <Text>{lastCheckedText}</Text>}
      </Inline>

      {current.acceptedMessage && (
        <SectionMessage appearance="success">
          <Text>{current.acceptedMessage}</Text>
        </SectionMessage>
      )}

      {error && (
        <SectionMessage appearance="error">
          <Text>{error}</Text>
        </SectionMessage>
      )}

      {current.reopenedNotice && (
        <SectionMessage appearance="information">
          <Text>{current.reopenedNotice}</Text>
        </SectionMessage>
      )}

      {current.notice && (
        <SectionMessage appearance="information">
          <Text>{current.notice}</Text>
        </SectionMessage>
      )}

      {current.emptyMessage && <Text>{current.emptyMessage}</Text>}

      {current.checklist.length > 0 && (
        <Stack space="space.100">
          <Heading as="h4">Checklist</Heading>
          {current.checklist.map((row) => (
            <Inline key={row.id} space="space.100" alignBlock="center">
              <Text>
                {`${row.id} · ${row.docNumber} · ${formatDisplayDate(row.date)} · ${formatAmountMinor(row.amountMinor)}`}
              </Text>
              <Lozenge appearance={row.appearance}>{row.label}</Lozenge>
            </Inline>
          ))}
        </Stack>
      )}

      {current.requiredFiles.length > 0 && (
        <Stack space="space.100">
          <Heading as="h4">Required files</Heading>
          {current.requiredFiles.map((item) => (
            <Inline key={item.id} space="space.100" alignBlock="center">
              <Text>{item.label}</Text>
              <Lozenge appearance={item.appearance}>{item.statusLabel}</Lozenge>
            </Inline>
          ))}
        </Stack>
      )}

      {current.files.length > 0 && (
        <Stack space="space.100">
          <Heading as="h4">Files</Heading>
          {current.files.map((file) => {
            const countText = formatPortalFileCount(file, { showChecking: true });
            const withdrawing = busyAction === `withdraw:${file.attachmentId}`;
            return (
              <Inline key={file.attachmentId} space="space.100" alignBlock="center">
                <Text>{countText ? `${file.name} (${countText})` : file.name}</Text>
                {current.canWithdraw && current.status !== 'accepted' && (
                  <Button
                    appearance="subtle"
                    isDisabled={busyAction !== null}
                    onClick={() => {
                      void handleWithdraw(file.attachmentId);
                    }}
                  >
                    {withdrawing ? 'Withdrawing…' : 'Withdraw'}
                  </Button>
                )}
              </Inline>
            );
          })}
        </Stack>
      )}

      {current.withdrawnFiles.length > 0 && (
        <Stack space="space.100">
          <Heading as="h5">Withdrawn (ignored by the checks)</Heading>
          {current.withdrawnFiles.map((file) => {
            const countText = formatPortalFileCount(file, { showChecking: false });
            return (
              <Inline key={file.attachmentId} space="space.100" alignBlock="center">
                <Text color="color.text.subtlest">
                  {countText ? `${file.name} (${countText})` : file.name}
                </Text>
                <Lozenge appearance="default">Withdrawn</Lozenge>
              </Inline>
            );
          })}
        </Stack>
      )}

      {current.warnings.length > 0 && (
        <SectionMessage appearance="warning">
          <Stack space="space.050">
            {current.warnings.map((warning, idx) => (
              <Text key={`${warning.code}-${warning.lineId ?? idx}`}>{warning.message}</Text>
            ))}
          </Stack>
        </SectionMessage>
      )}

      {current.status !== 'accepted' && (
        <Inline space="space.100">
          <Button
            appearance="primary"
            isDisabled={!current.canSubmit || busyAction !== null}
            onClick={() => {
              void handleSubmit();
            }}
          >
            {submitPending ? 'Checking…' : 'Submit for review'}
          </Button>
        </Inline>
      )}
    </Stack>
  );
};

ForgeReconciler.render(
  <React.StrictMode>
    <PortalPanel />
  </React.StrictMode>
);
