import React, { useEffect, useState } from 'react';
import ForgeReconciler, {
  Button,
  Heading,
  Inline,
  Label,
  SectionMessage,
  Stack,
  Text,
  Textfield,
} from '@forge/react';
import { invoke } from '@forge/bridge';
import {
  normalizeLoadDemoResult,
  normalizeSetup,
  type NormalizedLoadDemoResult,
  type SetupFormState,
} from './normalizeSetup';

const INITIAL_FORM: SetupFormState = normalizeSetup(null);

const AdminPage = () => {
  const [form, setForm] = useState<SetupFormState>(INITIAL_FORM);
  const [saving, setSaving] = useState(false);
  const [saveMessage, setSaveMessage] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [loadingDemo, setLoadingDemo] = useState(false);
  const [demoResult, setDemoResult] = useState<NormalizedLoadDemoResult | null>(null);
  const [demoError, setDemoError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    invoke<unknown>('getSetup')
      .then((res) => {
        if (!active) return;
        setForm(normalizeSetup(res));
      })
      .catch((err: unknown) => {
        if (active) {
          setSaveError(err instanceof Error ? err.message : String(err));
        }
      });
    return () => {
      active = false;
    };
  }, []);

  const updateField = (field: keyof SetupFormState, value: string) => {
    setForm((prev) => ({ ...prev, [field]: value }));
  };

  const handleSave = async () => {
    setSaving(true);
    setSaveMessage(null);
    setSaveError(null);
    try {
      const res = await invoke<unknown>('saveSetup', { ...form });
      const unwrapped =
        res && typeof res === 'object' && 'body' in res
          ? (res as { body?: unknown }).body
          : res;
      if (
        unwrapped &&
        typeof unwrapped === 'object' &&
        'error' in unwrapped &&
        typeof (unwrapped as { error?: unknown }).error === 'string'
      ) {
        setSaveError((unwrapped as { error: string }).error);
      } else {
        setForm(normalizeSetup(res));
        setSaveMessage('Settings saved.');
      }
    } catch (err: unknown) {
      setSaveError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  const handleLoadDemo = async () => {
    setLoadingDemo(true);
    setDemoResult(null);
    setDemoError(null);
    try {
      const res = await invoke<unknown>('loadDemoEngagement', { ...form });
      const normalized = normalizeLoadDemoResult(res);
      if (normalized.error) {
        setDemoError(normalized.error);
      } else {
        setDemoResult(normalized);
      }
    } catch (err: unknown) {
      setDemoError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoadingDemo(false);
    }
  };

  return (
    <Stack space="space.200">
      <Heading as="h2">Vouch setup</Heading>

      <Stack space="space.100">
        <Label labelFor="vouch-project-key">Project key</Label>
        <Textfield
          id="vouch-project-key"
          name="projectKey"
          value={form.projectKey}
          onChange={(e) => updateField('projectKey', e.target.value)}
        />
      </Stack>

      <Stack space="space.100">
        <Label labelFor="vouch-request-type">Request type</Label>
        <Textfield
          id="vouch-request-type"
          name="requestTypeName"
          value={form.requestTypeName}
          onChange={(e) => updateField('requestTypeName', e.target.value)}
        />
      </Stack>

      <Stack space="space.100">
        <Label labelFor="vouch-entity-name">Entity name</Label>
        <Textfield
          id="vouch-entity-name"
          name="entityName"
          value={form.entityName}
          onChange={(e) => updateField('entityName', e.target.value)}
        />
      </Stack>

      <Inline space="space.200">
        <Stack space="space.100">
          <Label labelFor="vouch-period-start">Period start</Label>
          <Textfield
            id="vouch-period-start"
            name="periodStart"
            value={form.periodStart}
            onChange={(e) => updateField('periodStart', e.target.value)}
          />
        </Stack>
        <Stack space="space.100">
          <Label labelFor="vouch-period-end">Period end</Label>
          <Textfield
            id="vouch-period-end"
            name="periodEnd"
            value={form.periodEnd}
            onChange={(e) => updateField('periodEnd', e.target.value)}
          />
        </Stack>
      </Inline>

      <Inline space="space.100">
        <Button appearance="default" isDisabled={saving || loadingDemo} onClick={handleSave}>
          {saving ? 'Saving…' : 'Save settings'}
        </Button>
        <Button appearance="primary" isDisabled={loadingDemo || saving} onClick={handleLoadDemo}>
          {loadingDemo ? 'Loading…' : 'Load demo engagement'}
        </Button>
      </Inline>

      {saveMessage && <Text>{saveMessage}</Text>}
      {saveError && (
        <SectionMessage appearance="error">
          <Text>{`Settings error: ${saveError}`}</Text>
        </SectionMessage>
      )}
      {demoError && (
        <SectionMessage appearance="error">
          <Text>{`Demo load error: ${demoError}`}</Text>
        </SectionMessage>
      )}
      {demoResult && (
        <SectionMessage appearance="success">
          <Stack space="space.050">
            <Text>
              {demoResult.created.length > 0
                ? `Created: ${demoResult.created.join(', ')}`
                : 'No new requests created.'}
            </Text>
            {demoResult.skipped.length > 0 && (
              <Text>{`Skipped (already exists): ${demoResult.skipped.join(', ')}`}</Text>
            )}
          </Stack>
        </SectionMessage>
      )}
    </Stack>
  );
};

ForgeReconciler.render(
  <React.StrictMode>
    <AdminPage />
  </React.StrictMode>
);
