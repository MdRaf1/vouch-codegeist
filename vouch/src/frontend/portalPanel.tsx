import React, { useEffect, useState } from 'react';
import ForgeReconciler, { Stack, Text, useProductContext } from '@forge/react';
import { invoke } from '@forge/bridge';

type ParseFixtureResult = {
  pages: number;
};

const PortalPanel = () => {
  const context = useProductContext();
  const requestKey = context?.extension?.request?.key as string | undefined;
  const [parserLine, setParserLine] = useState<string>('parser: checking...');

  useEffect(() => {
    let active = true;
    invoke<ParseFixtureResult>('parseFixture')
      .then((res) => {
        if (!active) return;
        const data = 'body' in res ? res.body : res;
        setParserLine(`parser OK: ${data.pages} pages`);
      })
      .catch((err: unknown) => {
        if (active) {
          const message = err instanceof Error ? err.message : String(err);
          setParserLine(`parser error: ${message}`);
        }
      });
    return () => {
      active = false;
    };
  }, []);

  return (
    <Stack space="space.100">
      <Text>Vouch check · no result yet</Text>
      <Text>{requestKey ? `Request: ${requestKey}` : 'Loading request context...'}</Text>
      <Text>{parserLine}</Text>
    </Stack>
  );
};

ForgeReconciler.render(
  <React.StrictMode>
    <PortalPanel />
  </React.StrictMode>
);
