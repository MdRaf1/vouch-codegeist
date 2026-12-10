import React, { useEffect, useState } from 'react';
import ForgeReconciler, { Stack, Text, useProductContext } from '@forge/react';
import { invoke } from '@forge/bridge';
import type { SpikeResult } from './normalizeResult';
import { normalizeResult } from './normalizeResult';

const PortalPanel = () => {
  const context = useProductContext();
  const requestKey = context?.extension?.request?.key as string | undefined;
  const [result, setResult] = useState<SpikeResult | null | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    invoke<unknown>('getSpikeResult')
      .then((res) => {
        if (!active) return;
        setResult(normalizeResult(res));
      })
      .catch((err: unknown) => {
        if (active) {
          setError(err instanceof Error ? err.message : String(err));
        }
      });
    return () => {
      active = false;
    };
  }, []);

  const files = result && Array.isArray(result.files) ? result.files : [];

  return (
    <Stack space="space.100">
      <Text>{requestKey ? `Request: ${requestKey}` : 'Loading request context...'}</Text>
      {error ? (
        <Text>{`Vouch check error: ${error}`}</Text>
      ) : result === undefined ? (
        <Text>Vouch check · loading...</Text>
      ) : result === null ? (
        <Text>Vouch check · no result yet</Text>
      ) : (
        <>
          <Text>{`Vouch check · checked ${result.checkedAt}`}</Text>
          {files.length === 0 ? (
            <Text>No PDF files checked yet.</Text>
          ) : (
            files.map((file) => (
              <Text key={file.id}>
                {`${file.name} — ${file.pages} ${file.pages === 1 ? 'page' : 'pages'} · ${
                  file.scanned ? 'scanned' : 'readable text'
                }`}
              </Text>
            ))
          )}
        </>
      )}
    </Stack>
  );
};

ForgeReconciler.render(
  <React.StrictMode>
    <PortalPanel />
  </React.StrictMode>
);
