import React, { useCallback, useEffect, useState } from 'react';
import {
  Box,
  Button,
  DonutChart,
  DynamicTable,
  Heading,
  HorizontalStackBarChart,
  Inline,
  Link,
  SectionMessage,
  Spinner,
  Stack,
  Text,
  xcss,
} from '@forge/react';
import { invoke } from '@forge/bridge';
import { dashboardViewModel, type DashboardData } from './dashboardViewModel';

const fullWidthBox = xcss({ width: '100%' });

const tileStyle = xcss({
  backgroundColor: 'elevation.surface.sunken',
  padding: 'space.200',
  borderRadius: 'border.radius',
  borderStyle: 'solid',
  borderWidth: 'border.width',
  borderColor: 'color.border',
  minWidth: '160px',
});

const AREA_TABLE_HEAD = {
  cells: [
    { key: 'area', content: 'Area' },
    { key: 'open', content: 'Open' },
    { key: 'withAuditor', content: 'With auditor' },
    { key: 'accepted', content: 'Accepted' },
    { key: 'total', content: 'Total' },
  ],
};

const WHO_TO_CHASE_HEAD = {
  cells: [
    { key: 'owner', content: 'Owner' },
    { key: 'open', content: 'Open' },
    { key: 'overdue', content: 'Overdue' },
    { key: 'refs', content: 'Refs' },
  ],
};

const TOP_REASONS_HEAD = {
  cells: [
    { key: 'label', content: 'Reason' },
    { key: 'requests', content: 'Requests' },
  ],
};

const OVERDUE_HEAD = {
  cells: [
    { key: 'ref', content: 'Ref' },
    { key: 'title', content: 'Title' },
    { key: 'owner', content: 'Owner' },
    { key: 'due', content: 'Due' },
    { key: 'daysOverdue', content: 'Days overdue' },
  ],
};

function unwrapDashboardResponse(
  raw: unknown
): { data: DashboardData | null; error: string | null } {
  const candidate =
    raw && typeof raw === 'object' && 'body' in raw
      ? (raw as { body?: unknown }).body
      : raw;
  if (!candidate || typeof candidate !== 'object') {
    return { data: null, error: 'Failed to load dashboard.' };
  }
  const obj = candidate as Record<string, unknown>;
  if (typeof obj.error === 'string' && obj.error.trim()) {
    return { data: null, error: obj.error.trim() };
  }
  if (
    typeof obj.engagementName === 'string' &&
    typeof obj.generatedAt === 'string' &&
    obj.status &&
    typeof obj.status === 'object' &&
    obj.blockers &&
    typeof obj.blockers === 'object'
  ) {
    return { data: candidate as DashboardData, error: null };
  }
  return { data: null, error: 'Failed to load dashboard.' };
}

export const DashboardTab = () => {
  const [data, setData] = useState<DashboardData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const raw = await invoke<unknown>('getDashboard');
      const parsed = unwrapDashboardResponse(raw);
      if (parsed.error) {
        setData(null);
        setError(parsed.error);
      } else {
        setData(parsed.data);
      }
    } catch (err: unknown) {
      setData(null);
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  if (loading && !data) {
    return (
      <Box xcss={fullWidthBox}>
        <Inline space="space.100" alignBlock="center">
          <Spinner />
          <Text>Loading dashboard…</Text>
        </Inline>
      </Box>
    );
  }

  if (error) {
    return (
      <Box xcss={fullWidthBox}>
        <Stack space="space.150">
          <SectionMessage appearance="error">
            <Text>{error}</Text>
          </SectionMessage>
          <Inline>
            <Button
              appearance="default"
              isDisabled={loading}
              onClick={() => {
                void load();
              }}
            >
              Refresh
            </Button>
          </Inline>
        </Stack>
      </Box>
    );
  }

  if (!data) {
    return null;
  }

  const vm = dashboardViewModel(data, data.generatedAt.slice(0, 10));

  if (vm.isEmpty) {
    return (
      <Box xcss={fullWidthBox}>
        <Stack space="space.200">
          <SectionMessage appearance="information">
            <Text>{vm.emptyMessage}</Text>
          </SectionMessage>
          <Inline space="space.150" alignBlock="center">
            <Text>{vm.updatedLine}</Text>
            <Button
              appearance="default"
              isDisabled={loading}
              onClick={() => {
                void load();
              }}
            >
              {loading ? 'Refreshing…' : 'Refresh'}
            </Button>
          </Inline>
        </Stack>
      </Box>
    );
  }

  const tileList = [
    vm.tiles.accepted,
    vm.tiles.firstTimeRight,
    vm.tiles.overdue,
    vm.tiles.needsChanges,
  ];

  const areaTableRows = vm.areaRows.map((row) => ({
    key: row.area,
    cells: [
      { key: 'area', content: row.area },
      { key: 'open', content: String(row.open) },
      { key: 'withAuditor', content: String(row.withAuditor) },
      { key: 'accepted', content: String(row.accepted) },
      { key: 'total', content: String(row.total) },
    ],
  }));

  const whoToChaseRows = vm.whoToChase.map((row) => ({
    key: row.owner,
    cells: [
      { key: 'owner', content: row.owner },
      { key: 'open', content: String(row.open) },
      { key: 'overdue', content: String(row.overdue) },
      { key: 'refs', content: row.refsDisplay },
    ],
  }));

  const topReasonsRows = vm.topReasons.map((row) => ({
    key: row.code,
    cells: [
      { key: 'label', content: row.label },
      { key: 'requests', content: String(row.requests) },
    ],
  }));

  const overdueRows = vm.overdue.map((row) => ({
    key: row.issueKey,
    cells: [
      {
        key: 'ref',
        content: <Link href={row.href}>{row.ref}</Link>,
      },
      { key: 'title', content: row.title },
      { key: 'owner', content: row.owner },
      { key: 'due', content: row.dueDisplay },
      { key: 'daysOverdue', content: String(row.daysOverdue) },
    ],
  }));

  return (
    <Box xcss={fullWidthBox}>
      <Stack space="space.250" grow="fill">
        <Stack space="space.100">
          <Text>{vm.summaryLine}</Text>
          <Inline space="space.150" alignBlock="center">
            <Text>{vm.updatedLine}</Text>
            <Button
              appearance="default"
              isDisabled={loading}
              onClick={() => {
                void load();
              }}
            >
              {loading ? 'Refreshing…' : 'Refresh'}
            </Button>
          </Inline>
        </Stack>

        <Inline space="space.150" shouldWrap>
          {tileList.map((tile) => (
            <Box key={tile.label} xcss={tileStyle}>
              <Stack space="space.050">
                <Heading as="h4">{tile.label}</Heading>
                <Text>{tile.value}</Text>
              </Stack>
            </Box>
          ))}
        </Inline>

        {vm.statusChart.data.length > 0 && (
          <DonutChart
            title={vm.statusChart.title}
            subtitle="Requests by status"
            data={vm.statusChart.data}
            colorAccessor="label"
            labelAccessor="label"
            valueAccessor="value"
            colorPalette={vm.statusChart.colorPalette}
          />
        )}

        {vm.areaChart.data.length > 0 && (
          <Stack space="space.100">
            <HorizontalStackBarChart
              title={vm.areaChart.title}
              data={vm.areaChart.data}
              xAccessor="area"
              yAccessor="count"
              colorAccessor="stack"
              colorPalette={vm.areaChart.colorPalette}
            />
            <DynamicTable head={AREA_TABLE_HEAD} rows={areaTableRows} />
          </Stack>
        )}

        <Stack space="space.100">
          <Heading as="h4">Who to chase</Heading>
          <DynamicTable
            head={WHO_TO_CHASE_HEAD}
            rows={whoToChaseRows}
            emptyView={<Text>No open requests assigned to an owner.</Text>}
          />
        </Stack>

        {vm.topReasons.length > 0 && (
          <Stack space="space.100">
            <Heading as="h4">Top reasons for sending back</Heading>
            <DynamicTable head={TOP_REASONS_HEAD} rows={topReasonsRows} />
          </Stack>
        )}

        {vm.overdue.length > 0 && (
          <Stack space="space.100">
            <Heading as="h4">Overdue</Heading>
            <DynamicTable head={OVERDUE_HEAD} rows={overdueRows} />
          </Stack>
        )}
      </Stack>
    </Box>
  );
};
