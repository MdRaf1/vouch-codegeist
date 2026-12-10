import React, { useState } from 'react';
import ForgeReconciler, { Button, Link, Stack, Text } from '@forge/react';
import { invoke } from '@forge/bridge';
import type { DemoRequestResult } from '../lib/demo';

type DemoResolverResponse = DemoRequestResult | { error: string };

const AdminPage = () => {
  const [creating, setCreating] = useState(false);
  const [result, setResult] = useState<DemoRequestResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  const handleCreate = async () => {
    setCreating(true);
    setError(null);
    setResult(null);
    try {
      const res = await invoke<DemoResolverResponse>('createDemoRequest');
      const data =
        res && typeof res === 'object' && 'body' in res
          ? (res as { body: DemoResolverResponse }).body
          : res;
      if (data && typeof data === 'object' && 'error' in data) {
        setError(data.error);
      } else {
        setResult(data);
      }
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setCreating(false);
    }
  };

  return (
    <Stack space="space.200">
      <Button appearance="primary" isDisabled={creating} onClick={handleCreate}>
        {creating ? 'Creating demo request...' : 'Create demo request'}
      </Button>
      {error && <Text>{`Error: ${error}`}</Text>}
      {result && (
        <Stack space="space.100">
          <Text>{`Created request: ${result.issueKey}`}</Text>
          <Text>
            <Link href={result.portalUrl} openNewTab>
              {result.portalUrl}
            </Link>
          </Text>
        </Stack>
      )}
    </Stack>
  );
};

ForgeReconciler.render(
  <React.StrictMode>
    <AdminPage />
  </React.StrictMode>
);
