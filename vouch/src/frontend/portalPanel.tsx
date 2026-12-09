import React from 'react';
import ForgeReconciler, { Stack, Text, useProductContext } from '@forge/react';

const PortalPanel = () => {
  const context = useProductContext();
  const requestKey = context?.extension?.request?.key as string | undefined;

  return (
    <Stack space="space.100">
      <Text>Vouch check · no result yet</Text>
      <Text>{requestKey ? `Request: ${requestKey}` : 'Loading request context...'}</Text>
    </Stack>
  );
};

ForgeReconciler.render(
  <React.StrictMode>
    <PortalPanel />
  </React.StrictMode>
);
