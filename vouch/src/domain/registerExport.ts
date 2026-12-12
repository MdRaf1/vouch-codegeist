import { formatDisplayDate, formatDisplayDateTime } from './messages';
import type { VouchStatus } from './types';

export interface RegisterFile {
  name: string;
  state: 'active' | 'withdrawn' | 'deleted';
  sha256: string;
  pages: number;
  confirmedFields: boolean;
}

export interface RegisterCheckResult {
  check: string;
  result: string;
}

export interface RegisterLastRun {
  id: string;
  at: string;
  overall: 'pass' | 'review' | 'fail';
  checks: RegisterCheckResult[];
}

export interface RegisterAccepted {
  byName: string;
  at: string;
  runId: string;
  overrideReason: string | null;
  demo: boolean;
}

export interface RegisterRequest {
  ref: string;
  issueKey: string;
  title: string;
  area: string;
  kind: string;
  owner: string | null;
  dueDate: string | null;
  status: VouchStatus;
  statusLabel: string;
  files: RegisterFile[];
  lastRun: RegisterLastRun | null;
  accepted: RegisterAccepted | null;
  earlierAcceptances: number;
}

export interface RegisterData {
  project?: string;
  engagementName: string;
  generatedAt: string;
  requests: RegisterRequest[];
}

export const REGISTER_CSV_HEADER =
  'ref,issue_key,title,area,kind,owner,due_date,status,file_name,file_state,sha256,pages,fields_confirmed_by_auditor,last_run_id,last_run_at,last_overall,checks,accepted_by,accepted_at,accepted_run_id,override_reason,demo_data';

export const REGISTER_HTML_FOOTER =
  "Vouch checks presence, linkage and reconciliation. Authenticity and sufficiency remain the auditor's judgement.";

const FORMULA_PREFIX_RE = /^[=+\-@]/;

function csvCell(value: string): string {
  const safe = FORMULA_PREFIX_RE.test(value) ? `'${value}` : value;
  return `"${safe.replace(/"/g, '""')}"`;
}

function formatChecksSummary(lastRun: RegisterLastRun | null): string {
  if (!lastRun || lastRun.checks.length === 0) return '';
  return lastRun.checks.map((c) => `${c.check}:${c.result}`).join('; ');
}

function buildCsvRow(req: RegisterRequest, file: RegisterFile | null): string {
  const cells = [
    req.ref,
    req.issueKey,
    req.title,
    req.area,
    req.kind,
    req.owner ?? '',
    req.dueDate ?? '',
    req.statusLabel || req.status,
    file ? file.name : '',
    file ? file.state : '',
    file ? file.sha256 : '',
    file ? String(file.pages) : '',
    file ? (file.confirmedFields ? 'yes' : 'no') : '',
    req.lastRun?.id ?? '',
    req.lastRun?.at ?? '',
    req.lastRun?.overall ?? '',
    formatChecksSummary(req.lastRun),
    req.accepted?.byName ?? '',
    req.accepted?.at ?? '',
    req.accepted?.runId ?? '',
    req.accepted?.overrideReason ?? '',
    req.accepted ? (req.accepted.demo ? 'yes' : 'no') : '',
  ];
  return cells.map(csvCell).join(',');
}

export function toCsv(data: RegisterData): string {
  const lines: string[] = [REGISTER_CSV_HEADER];
  for (const req of data.requests) {
    if (req.files.length === 0) {
      lines.push(buildCsvRow(req, null));
    } else {
      for (const file of req.files) {
        lines.push(buildCsvRow(req, file));
      }
    }
  }
  return lines.join('\n');
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function renderFilesSection(files: RegisterFile[]): string {
  if (files.length === 0) {
    return '<p class="muted">No files uploaded.</p>';
  }
  const rows = files
    .map((f) => {
      const shortHash = f.sha256 ? f.sha256.slice(0, 12) : '—';
      const confirmed = f.confirmedFields ? ' (fields confirmed)' : '';
      return `<tr><td>${escapeHtml(f.name)}${confirmed}</td><td>${escapeHtml(f.state)}</td><td class="mono">${escapeHtml(shortHash)}</td><td class="num">${escapeHtml(String(f.pages))}</td></tr>`;
    })
    .join('');
  return `<table><thead><tr><th>File</th><th>State</th><th>SHA-256 (12)</th><th class="num">Pages</th></tr></thead><tbody>${rows}</tbody></table>`;
}

function renderLastRun(lastRun: RegisterLastRun | null): string {
  if (!lastRun) {
    return '<p class="detail"><strong>Last check:</strong> Not checked yet.</p>';
  }
  const checks = lastRun.checks
    .map((c) => `${escapeHtml(c.check)}: ${escapeHtml(c.result)}`)
    .join(' · ');
  return `<p class="detail"><strong>Last check:</strong> ${escapeHtml(lastRun.overall)} (${escapeHtml(formatDisplayDateTime(lastRun.at))}) — ${checks || 'no checks'}</p>`;
}

function renderAccepted(req: RegisterRequest): string {
  if (!req.accepted) {
    return '<p class="detail"><strong>Acceptance:</strong> Not accepted.</p>';
  }
  const parts = [
    `Accepted by ${escapeHtml(req.accepted.byName)}`,
    `on ${escapeHtml(formatDisplayDateTime(req.accepted.at))}`,
    `(run ${escapeHtml(req.accepted.runId)})`,
  ];
  if (req.accepted.overrideReason) {
    parts.push(`— Override reason: ${escapeHtml(req.accepted.overrideReason)}`);
  }
  if (req.accepted.demo) {
    parts.push('(demo data)');
  }
  if (req.earlierAcceptances > 0) {
    parts.push(`— ${req.earlierAcceptances} earlier acceptance${req.earlierAcceptances === 1 ? '' : 's'}`);
  }
  return `<p class="detail"><strong>Acceptance:</strong> ${parts.join(' ')}</p>`;
}

export function toPrintableHtml(data: RegisterData): string {
  const titleText = `Evidence register: ${data.engagementName}`;
  const generatedText = `Generated ${formatDisplayDateTime(data.generatedAt)} by Vouch`;

  const bodySections =
    data.requests.length === 0
      ? '<p class="muted">No Vouch requests recorded for this engagement.</p>'
      : data.requests
          .map((req) => {
            const metaBits = [
              `Area: ${escapeHtml(req.area)}`,
              `Status: ${escapeHtml(req.statusLabel || req.status)}`,
            ];
            if (req.owner) {
              metaBits.push(`Owner: ${escapeHtml(req.owner)}`);
            }
            if (req.dueDate) {
              metaBits.push(`Due: ${escapeHtml(formatDisplayDate(req.dueDate))}`);
            }
            return [
              '<section class="request">',
              `<h2>${escapeHtml(req.ref)} — ${escapeHtml(req.title)}</h2>`,
              `<p class="req-meta">${metaBits.join(' · ')}</p>`,
              renderFilesSection(req.files),
              renderLastRun(req.lastRun),
              renderAccepted(req),
              '</section>',
            ].join('');
          })
          .join('');

  return [
    '<!DOCTYPE html>',
    '<html lang="en">',
    '<head>',
    '<meta charset="utf-8">',
    `<title>${escapeHtml(titleText)}</title>`,
    '<style>',
    '@page { size: A4 portrait; margin: 15mm; }',
    'body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; color: #172b4d; font-size: 11pt; line-height: 1.4; margin: 0; padding: 16px; }',
    'h1 { font-size: 18pt; margin: 0 0 4px 0; }',
    'h2 { font-size: 12pt; margin: 0 0 4px 0; }',
    '.meta { color: #5e6c84; margin: 0 0 16px 0; font-size: 10pt; }',
    '.request { border: 1px solid #dfe1e6; border-radius: 4px; padding: 10px 12px; margin-bottom: 12px; page-break-inside: avoid; break-inside: avoid; }',
    '.req-meta { color: #42526e; font-size: 9.5pt; margin: 0 0 8px 0; }',
    'table { width: 100%; border-collapse: collapse; margin: 6px 0 8px 0; font-size: 9.5pt; }',
    'th, td { border: 1px solid #dfe1e6; padding: 4px 6px; text-align: left; }',
    'th { background: #f4f5f7; font-weight: 600; }',
    '.mono { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; }',
    '.num { text-align: right; }',
    '.detail { margin: 4px 0; font-size: 9.5pt; }',
    '.muted { color: #5e6c84; font-size: 9.5pt; margin: 4px 0; }',
    'footer { margin-top: 20px; padding-top: 8px; border-top: 1px solid #dfe1e6; color: #5e6c84; font-size: 9pt; }',
    '</style>',
    '</head>',
    '<body>',
    `<h1>${escapeHtml(titleText)}</h1>`,
    `<p class="meta">${escapeHtml(generatedText)}</p>`,
    bodySections,
    `<footer>${REGISTER_HTML_FOOTER}</footer>`,
    '</body>',
    '</html>',
  ].join('\n');
}

export function registerFileName(
  project: string,
  generatedAt: string,
  ext: 'csv' | 'html'
): string {
  const safeProject = (project.trim() || 'vouch').replace(/[^A-Za-z0-9_-]/g, '');
  const datePart = /^\d{4}-\d{2}-\d{2}/.test(generatedAt)
    ? generatedAt.slice(0, 10)
    : new Date().toISOString().slice(0, 10);
  return `vouch-register-${safeProject}-${datePart}.${ext}`;
}

/**
 * Build an async FileCard onDownload callback returning Promise<Blob>.
 * Forge UI Kit FileCard docs specify Promise<Blob> to trigger automatic browser download.
 */
export function createRegisterExportDownload(
  content: string,
  mimeType: string
): () => Promise<Blob> {
  return async () => new Blob([content], { type: mimeType });
}
