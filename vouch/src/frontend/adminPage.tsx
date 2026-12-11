import React, { useEffect, useState } from 'react';
import ForgeReconciler, {
  Button,
  Inline,
  Label,
  SectionMessage,
  Select,
  Stack,
  Text,
  Textfield,
} from '@forge/react';
import { invoke } from '@forge/bridge';
import type { AdminServiceProject } from '../lib/demo';
import {
  normalizeAdminServiceProjects,
  normalizeDemoProgress,
  normalizeSetup,
  type NormalizedDemoProgress,
  type SetupFormState,
} from './normalizeSetup';

const INITIAL_FORM: SetupFormState = normalizeSetup(null);
const POLL_INTERVAL_MS = 2500;

const AdminPage = () => {
  const [form, setForm] = useState<SetupFormState>(INITIAL_FORM);
  const [projects, setProjects] = useState<AdminServiceProject[]>([]);
  const [loadingProjects, setLoadingProjects] = useState(true);
  const [saving, setSaving] = useState(false);
  const [saveMessage, setSaveMessage] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [startingDemo, setStartingDemo] = useState(false);
  const [demoProgress, setDemoProgress] = useState<NormalizedDemoProgress | null>(null);
  const [demoError, setDemoError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;

    invoke<unknown>('getSetup')
      .then((res) => {
        if (!active) return;
        const normalized = normalizeSetup(res);
        setForm(normalized);
        return invoke<unknown>('getDemoProgress', { projectKey: normalized.projectKey });
      })
      .then((progRes) => {
        if (!active || !progRes) return;
        const prog = normalizeDemoProgress(progRes);
        if (!prog.error) {
          setDemoProgress(prog);
        }
      })
      .catch((err: unknown) => {
        if (active) {
          setSaveError(err instanceof Error ? err.message : String(err));
        }
      });

    invoke<unknown>('listAdminServiceProjects')
      .then((res) => {
        if (!active) return;
        setProjects(normalizeAdminServiceProjects(res));
      })
      .catch(() => {
        // Fallback to manual project key entry if listing fails
      })
      .finally(() => {
        if (active) {
          setLoadingProjects(false);
        }
      });

    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (demoProgress?.state !== 'running') {
      return;
    }
    let active = true;
    const timer = setInterval(() => {
      invoke<unknown>('getDemoProgress', { projectKey: form.projectKey })
        .then((res) => {
          if (!active) return;
          const next = normalizeDemoProgress(res);
          if (next.error) {
            setDemoError(next.error);
          } else {
            setDemoProgress(next);
          }
        })
        .catch((err: unknown) => {
          if (active) {
            setDemoError(err instanceof Error ? err.message : String(err));
          }
        });
    }, POLL_INTERVAL_MS);

    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [demoProgress?.state, form.projectKey]);

  const updateField = (field: keyof SetupFormState, value: string) => {
    setForm((prev) => ({ ...prev, [field]: value }));
  };

  const handleProjectChange = (nextKey: string) => {
    setForm((prev) => ({ ...prev, projectKey: nextKey }));
    setDemoError(null);
    invoke<unknown>('getDemoProgress', { projectKey: nextKey })
      .then((res) => {
        const next = normalizeDemoProgress(res);
        if (!next.error) {
          setDemoProgress(next);
        }
      })
      .catch(() => {
        // Ignore transient errors when switching project
      });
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
    setStartingDemo(true);
    setDemoError(null);
    try {
      const res = await invoke<unknown>('loadDemoEngagement', { ...form });
      const normalized = normalizeDemoProgress(res);
      if (normalized.error) {
        setDemoError(normalized.error);
      } else {
        setDemoProgress(normalized);
      }
    } catch (err: unknown) {
      setDemoError(err instanceof Error ? err.message : String(err));
    } finally {
      setStartingDemo(false);
    }
  };

  const projectOptions = projects.map((p) => ({
    label: p.projectName && p.projectName !== p.projectKey
      ? `${p.projectName} (${p.projectKey})`
      : p.projectKey,
    value: p.projectKey,
  }));
  if (
    form.projectKey &&
    !projectOptions.some((o) => o.value.toUpperCase() === form.projectKey.toUpperCase())
  ) {
    projectOptions.unshift({ label: form.projectKey, value: form.projectKey });
  }
  const selectedProjectOption =
    projectOptions.find((o) => o.value.toUpperCase() === form.projectKey.toUpperCase()) ?? null;

  const isRunning = demoProgress?.state === 'running';

  return (
    <Stack space="space.200">
      <Stack space="space.100">
        <Label labelFor="vouch-project-key">JSM project</Label>
        {projectOptions.length > 0 ? (
          <Select
            inputId="vouch-project-key"
            name="projectKey"
            isLoading={loadingProjects}
            options={projectOptions}
            value={selectedProjectOption}
            onChange={(opt: unknown) => {
              const value =
                opt && typeof opt === 'object' && 'value' in opt && typeof (opt as { value?: unknown }).value === 'string'
                  ? (opt as { value: string }).value
                  : '';
              if (value) {
                handleProjectChange(value);
              }
            }}
          />
        ) : (
          <Textfield
            id="vouch-project-key"
            name="projectKey"
            value={form.projectKey}
            onChange={(e) => updateField('projectKey', e.target.value)}
          />
        )}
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
        <Button appearance="default" isDisabled={saving || startingDemo} onClick={handleSave}>
          {saving ? 'Saving…' : 'Save settings'}
        </Button>
        <Button appearance="primary" isDisabled={startingDemo || saving} onClick={handleLoadDemo}>
          {startingDemo ? 'Starting…' : isRunning ? 'Loading demo…' : 'Load demo engagement'}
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

      {demoProgress && demoProgress.state === 'running' && (
        <SectionMessage appearance="information">
          <Text>
            {`Loading demo: ${demoProgress.created} of ${demoProgress.total}${demoProgress.current ? ` (${demoProgress.current})` : ''}`}
          </Text>
        </SectionMessage>
      )}

      {demoProgress && demoProgress.state === 'done' && (
        <SectionMessage appearance={demoProgress.problems.length > 0 ? 'warning' : 'success'}>
          <Stack space="space.050">
            <Text>
              {`Demo loaded: ${demoProgress.total} requests. Open the Vouch page in the project to see the dashboard.`}
            </Text>
            {demoProgress.problems.map((problem, idx) => (
              <Text key={idx}>{problem}</Text>
            ))}
          </Stack>
        </SectionMessage>
      )}

      {demoProgress && demoProgress.state === 'failed' && (
        <SectionMessage appearance="error">
          <Stack space="space.050">
            <Text>
              {`Demo load failed after ${demoProgress.created} of ${demoProgress.total} requests. Press Load demo engagement again to resume.`}
            </Text>
            {demoProgress.problems.map((problem, idx) => (
              <Text key={idx}>{problem}</Text>
            ))}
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
