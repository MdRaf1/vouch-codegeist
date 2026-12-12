import React, { useEffect, useRef, useState } from 'react';
import ForgeReconciler, {
  Button,
  DatePicker,
  Form,
  FormFooter,
  FormSection,
  HelperMessage,
  Inline,
  Label,
  SectionMessage,
  Select,
  Spinner,
  Stack,
  Text,
  Textfield,
  useForm,
} from '@forge/react';
import { invoke } from '@forge/bridge';
import type { AdminServiceProject } from '../lib/demo';
import {
  extractFormDateValue,
  extractFormTextValue,
  normalizeAdminServiceProjects,
  normalizeDemoProgress,
  normalizeProjectRequestTypes,
  normalizeSetup,
  pickDefaultRequestType,
  resolveInitialProjectKey,
  type NormalizedDemoProgress,
  type ServiceDeskRequestType,
  type SetupFormState,
} from './normalizeSetup';

const POLL_INTERVAL_MS = 2500;

interface SetupTextFields {
  entityName: string;
  periodStart: string;
  periodEnd: string;
  manualProjectKey: string;
  manualRequestTypeName: string;
}

interface SetupFormProps {
  initialSetup: SetupFormState;
  initialProjectKey: string;
  projects: AdminServiceProject[];
  loadError: string | null;
}

function readSelectOptionValue(opt: unknown): string {
  if (
    opt &&
    typeof opt === 'object' &&
    'value' in opt &&
    typeof (opt as { value?: unknown }).value === 'string'
  ) {
    return (opt as { value: string }).value;
  }
  return '';
}

const SetupForm = ({
  initialSetup,
  initialProjectKey,
  projects,
  loadError,
}: SetupFormProps) => {
  const { register, handleSubmit, getValues, getFieldId } = useForm<SetupTextFields>({
    defaultValues: {
      entityName: initialSetup.entityName,
      periodStart: initialSetup.periodStart,
      periodEnd: initialSetup.periodEnd,
      manualProjectKey: initialProjectKey,
      manualRequestTypeName: initialSetup.requestTypeName,
    },
  });

  const [selectedProjectKey, setSelectedProjectKey] = useState<string>(initialProjectKey);
  const [requestTypes, setRequestTypes] = useState<ServiceDeskRequestType[]>([]);
  const [loadingRequestTypes, setLoadingRequestTypes] = useState<boolean>(
    Boolean(initialProjectKey)
  );
  const [requestTypesFailed, setRequestTypesFailed] = useState<boolean>(false);
  const [selectedRequestTypeName, setSelectedRequestTypeName] = useState<string>(
    initialSetup.requestTypeName
  );
  const [saving, setSaving] = useState(false);
  const [saveMessage, setSaveMessage] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(loadError);
  const [startingDemo, setStartingDemo] = useState(false);
  const [demoProgress, setDemoProgress] = useState<NormalizedDemoProgress | null>(null);
  const [demoError, setDemoError] = useState<string | null>(null);

  const preferSavedTypeRef = useRef<boolean>(Boolean(initialSetup.projectKey));
  const reqTypesSeqRef = useRef<number>(0);

  useEffect(() => {
    const projectKey = selectedProjectKey.trim();
    const seq = ++reqTypesSeqRef.current;

    if (!projectKey) {
      setRequestTypes([]);
      setSelectedRequestTypeName('');
      setRequestTypesFailed(false);
      setLoadingRequestTypes(false);
      setDemoProgress(null);
      return;
    }

    let active = true;
    const matchedProject = projects.find(
      (p) => p.projectKey.toUpperCase() === projectKey.toUpperCase()
    );
    const serviceDeskId =
      matchedProject?.serviceDeskId ||
      (initialSetup.projectKey &&
      initialSetup.projectKey.toUpperCase() === projectKey.toUpperCase()
        ? initialSetup.serviceDeskId
        : '');

    setLoadingRequestTypes(true);
    setRequestTypesFailed(false);

    invoke<unknown>('listProjectRequestTypes', {
      projectKey,
      ...(serviceDeskId ? { serviceDeskId } : {}),
    })
      .then((res) => {
        if (!active || reqTypesSeqRef.current !== seq) return;
        const normalized = normalizeProjectRequestTypes(res);
        if (normalized.error || normalized.requestTypes.length === 0) {
          setRequestTypes([]);
          setRequestTypesFailed(true);
          return;
        }
        setRequestTypes(normalized.requestTypes);
        setRequestTypesFailed(false);
        const preferred = preferSavedTypeRef.current
          ? {
              requestTypeId: initialSetup.requestTypeId,
              requestTypeName: initialSetup.requestTypeName,
            }
          : undefined;
        preferSavedTypeRef.current = false;
        const picked = pickDefaultRequestType(normalized.requestTypes, preferred);
        setSelectedRequestTypeName(picked?.name ?? '');
      })
      .catch(() => {
        if (!active || reqTypesSeqRef.current !== seq) return;
        setRequestTypes([]);
        setRequestTypesFailed(true);
      })
      .finally(() => {
        if (active && reqTypesSeqRef.current === seq) {
          setLoadingRequestTypes(false);
        }
      });

    invoke<unknown>('getDemoProgress', { projectKey })
      .then((progRes) => {
        if (!active || reqTypesSeqRef.current !== seq) return;
        const prog = normalizeDemoProgress(progRes);
        if (!prog.error) {
          setDemoProgress(prog);
        }
      })
      .catch(() => {
        // Ignore transient errors when switching project
      });

    return () => {
      active = false;
    };
  }, [
    selectedProjectKey,
    projects,
    initialSetup.projectKey,
    initialSetup.serviceDeskId,
    initialSetup.requestTypeId,
    initialSetup.requestTypeName,
  ]);

  useEffect(() => {
    const projectKey = selectedProjectKey.trim();
    if (demoProgress?.state !== 'running' || !projectKey) {
      return;
    }
    let active = true;
    const timer = setInterval(() => {
      invoke<unknown>('getDemoProgress', { projectKey })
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
  }, [demoProgress?.state, selectedProjectKey]);

  const handleProjectSelect = (nextKey: string) => {
    preferSavedTypeRef.current = false;
    setSelectedProjectKey(nextKey);
    setSelectedRequestTypeName('');
    setDemoError(null);
    setSaveMessage(null);
  };

  const buildPayload = (values?: Partial<SetupTextFields>) => {
    const currentValues = values ?? getValues();
    const projectKey =
      projects.length > 0
        ? selectedProjectKey.trim()
        : extractFormTextValue(currentValues.manualProjectKey);
    const useDropdownRequestType = !requestTypesFailed && requestTypes.length > 0;
    const requestTypeName = useDropdownRequestType
      ? selectedRequestTypeName.trim()
      : extractFormTextValue(currentValues.manualRequestTypeName);

    const matchedProject = projects.find(
      (p) => p.projectKey.toUpperCase() === projectKey.toUpperCase()
    );
    const matchedRequestType = useDropdownRequestType
      ? requestTypes.find((t) => t.name.toLowerCase() === requestTypeName.toLowerCase())
      : undefined;

    return {
      projectKey,
      requestTypeName,
      ...(matchedProject?.serviceDeskId ? { serviceDeskId: matchedProject.serviceDeskId } : {}),
      ...(matchedRequestType?.id ? { requestTypeId: matchedRequestType.id } : {}),
      entityName: extractFormTextValue(currentValues.entityName),
      periodStart: extractFormDateValue(currentValues.periodStart),
      periodEnd: extractFormDateValue(currentValues.periodEnd),
    };
  };

  const onSave = async (values: SetupTextFields) => {
    setSaving(true);
    setSaveMessage(null);
    setSaveError(null);
    try {
      const payload = buildPayload(values);
      const res = await invoke<unknown>('saveSetup', payload);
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
      const payload = buildPayload();
      const res = await invoke<unknown>('loadDemoEngagement', payload);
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
    label:
      p.projectName && p.projectName !== p.projectKey
        ? `${p.projectName} (${p.projectKey})`
        : p.projectKey,
    value: p.projectKey,
  }));
  if (
    selectedProjectKey &&
    !projectOptions.some((o) => o.value.toUpperCase() === selectedProjectKey.toUpperCase())
  ) {
    projectOptions.unshift({ label: selectedProjectKey, value: selectedProjectKey });
  }
  const selectedProjectOption =
    projectOptions.find((o) => o.value.toUpperCase() === selectedProjectKey.toUpperCase()) ?? null;

  const requestTypeOptions = requestTypes.map((t) => ({
    label: t.name,
    value: t.name,
  }));
  const selectedRequestTypeOption =
    requestTypeOptions.find(
      (o) => o.value.toLowerCase() === selectedRequestTypeName.toLowerCase()
    ) ?? null;

  const manualProjectReg = register('manualProjectKey');
  const isRunning = demoProgress?.state === 'running';

  return (
    <Stack space="space.200">
      <Form onSubmit={handleSubmit(onSave)}>
        <FormSection>
          <Stack space="space.200">
            <Stack space="space.100">
              <Label
                labelFor={projects.length > 0 ? 'vouch-project-key' : getFieldId('manualProjectKey')}
              >
                JSM project
              </Label>
              {projects.length > 0 ? (
                <Select
                  inputId="vouch-project-key"
                  name="projectKey"
                  options={projectOptions}
                  value={selectedProjectOption}
                  placeholder="Choose a JSM project"
                  onChange={(opt: unknown) => {
                    const value = readSelectOptionValue(opt);
                    if (value) {
                      handleProjectSelect(value);
                    }
                  }}
                />
              ) : (
                <>
                  <Textfield
                    {...manualProjectReg}
                    placeholder="e.g. VAD"
                    onBlur={() => {
                      manualProjectReg.onBlur();
                      const typed = extractFormTextValue(getValues('manualProjectKey'));
                      if (typed.toUpperCase() !== selectedProjectKey.toUpperCase()) {
                        handleProjectSelect(typed);
                      }
                    }}
                  />
                  <HelperMessage>
                    No JSM projects with admin permission were found. Enter a JSM project key.
                  </HelperMessage>
                </>
              )}
            </Stack>

            <Stack space="space.100">
              <Label
                labelFor={
                  requestTypesFailed ? getFieldId('manualRequestTypeName') : 'vouch-request-type'
                }
              >
                Request type
              </Label>
              {!requestTypesFailed ? (
                <Select
                  inputId="vouch-request-type"
                  name="requestTypeName"
                  isLoading={loadingRequestTypes}
                  isDisabled={loadingRequestTypes || !selectedProjectKey}
                  options={requestTypeOptions}
                  value={selectedRequestTypeOption}
                  placeholder={
                    loadingRequestTypes ? 'Loading request types…' : 'Choose a request type'
                  }
                  onChange={(opt: unknown) => {
                    const value = readSelectOptionValue(opt);
                    if (value) {
                      setSelectedRequestTypeName(value);
                      setSaveMessage(null);
                    }
                  }}
                />
              ) : (
                <>
                  <Textfield
                    {...register('manualRequestTypeName')}
                    placeholder="e.g. Ask a question"
                  />
                  <HelperMessage>
                    Could not load request types for this project. Enter the exact request type
                    name.
                  </HelperMessage>
                </>
              )}
            </Stack>

            <Stack space="space.100">
              <Label labelFor={getFieldId('entityName')}>Entity name</Label>
              <Textfield {...register('entityName')} />
            </Stack>

            <Inline space="space.200">
              <Stack space="space.100">
                <Label labelFor={getFieldId('periodStart')}>Period start</Label>
                <DatePicker shouldShowCalendarButton {...register('periodStart')} />
              </Stack>
              <Stack space="space.100">
                <Label labelFor={getFieldId('periodEnd')}>Period end</Label>
                <DatePicker shouldShowCalendarButton {...register('periodEnd')} />
              </Stack>
            </Inline>
          </Stack>
        </FormSection>

        <FormFooter align="start">
          <Inline space="space.100">
            <Button type="submit" appearance="default" isDisabled={saving || startingDemo}>
              {saving ? 'Saving…' : 'Save settings'}
            </Button>
            <Button
              type="button"
              appearance="primary"
              isDisabled={startingDemo || saving || loadingRequestTypes}
              onClick={handleLoadDemo}
            >
              {startingDemo ? 'Starting…' : isRunning ? 'Loading demo…' : 'Load demo engagement'}
            </Button>
          </Inline>
        </FormFooter>
      </Form>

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

const AdminPage = () => {
  const [loaded, setLoaded] = useState<{
    setup: SetupFormState;
    projects: AdminServiceProject[];
    loadError: string | null;
  } | null>(null);

  useEffect(() => {
    let active = true;

    const setupPromise = invoke<unknown>('getSetup')
      .then((res) => ({ setup: normalizeSetup(res), error: null as string | null }))
      .catch((err: unknown) => ({
        setup: normalizeSetup(null),
        error: err instanceof Error ? err.message : String(err),
      }));

    const projectsPromise = invoke<unknown>('listAdminServiceProjects')
      .then((res) => normalizeAdminServiceProjects(res))
      .catch(() => [] as AdminServiceProject[]);

    Promise.all([setupPromise, projectsPromise]).then(([setupRes, projects]) => {
      if (!active) return;
      setLoaded({
        setup: setupRes.setup,
        projects,
        loadError: setupRes.error,
      });
    });

    return () => {
      active = false;
    };
  }, []);

  if (!loaded) {
    return <Spinner label="Loading Vouch setup" />;
  }

  const initialProjectKey = resolveInitialProjectKey(loaded.setup.projectKey, loaded.projects);

  return (
    <SetupForm
      initialSetup={loaded.setup}
      initialProjectKey={initialProjectKey}
      projects={loaded.projects}
      loadError={loaded.loadError}
    />
  );
};

ForgeReconciler.render(
  <React.StrictMode>
    <AdminPage />
  </React.StrictMode>
);
