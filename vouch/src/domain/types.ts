import type { ProposedFields } from './proposals';
import type { SheetSummary } from './sheet';
export type { SheetSummary, SheetMetaDate } from './sheet';

export type RequestKind = 'sample' | 'schedule' | 'document';
export type VouchStatus =
  | 'requested'
  | 'submitted'
  | 'needs_changes'
  | 'ready_review'
  | 'ready_manual'
  | 'accepted';
export type Verdict = 'pass' | 'fail' | 'review';
export type DateOrder = 'DMY' | 'MDY';

export interface Settings {
  projectKey: string;
  serviceDeskId: string;
  requestTypeId: string;
  requestTypeName?: string;
  entityName: string;
  periodStart: string;
  periodEnd: string;
  currency: string;
  amountToleranceMinor: number;
  dateOrder: DateOrder;
  statusMap: Partial<Record<VouchStatus, string>>; // Vouch status -> target Jira status name
}

export interface SampleLine {
  id: string;
  docNumber: string;
  date: string;
  amountMinor: number;
  counterparty?: string;
}

export interface Override {
  runId: string;
  by: string;
  at: string;
  reason: string;
  checks: ('linked' | 'complete' | 'source')[];
}

export interface RequestMeta {
  issueKey: string;
  ref: string;
  area: string;
  kind: RequestKind;
  title: string;
  sampleLines: SampleLine[];
  status: VouchStatus;
  snapshot?: Snapshot;
  snapshotHistory?: Snapshot[];
  reopened?: ReopenedInfo;
  lastPostedFingerprint?: string;
  changedAfterSubmit?: boolean;
  submittedAt?: string;
  owner?: string;
  dueDate?: string;
  createdAt?: string;
  schedule?: { asAt: string; tbAmountMinor?: number };
  document?: {
    entityName?: string;
    accountRef?: string;
    periodStart: string;
    periodEnd: string;
    monthly: boolean;
  };
  overrides?: Override[];
}

export interface ExtractedDoc {
  pages: number[];
  docNumber: string | null;
  date: string | null;
  dateAmbiguous: boolean;
  amountMinor: number | null;
  counterparty: string | null;
  unreadable: boolean;
}

export type FileState = 'active' | 'withdrawn' | 'deleted';

export interface ConfirmedFields {
  fields: ProposedFields;
  by: string;
  at: string;
  proposalId: string;
}

export interface FileRecord {
  attachmentId: string;
  issueKey: string;
  displayName: string;
  sha256: string;
  mime: string;
  size: number;
  state: FileState;
  uploadedAt: string;
  parse?: {
    pageCount: number;
    scannedPages: number[];
    docs: ExtractedDoc[];
    sheets?: SheetSummary[];
    error?: string;
    parsedAt: string;
  };
  confirmedFields?: ConfirmedFields;
}

export interface Evidence {
  attachmentId: string;
  displayName: string;
  pages?: number[];
  confirmedByAuditor?: boolean;
}

export interface Reason {
  code: string;
  message: string;
  lineId?: string;
  evidence?: Evidence[];
  audience: 'client' | 'auditor' | 'both';
}

export interface CheckResult {
  check: 'linked' | 'complete' | 'source';
  verdict: Verdict;
  reasons: Reason[];
}

export interface LineMatch {
  lineId: string;
  status: 'matched' | 'mismatch' | 'missing' | 'unknown' | 'unverified';
  evidence?: Evidence;
  docNumber?: string | null;
  amountMinor?: number | null;
  date?: string | null;
}

export type Trigger = 'upload' | 'submit' | 'withdraw' | 'recheck' | 'reopen' | 'confirm';

export interface ReopenedInfo {
  at: string;
  reason: 'new_file' | 'deleted_file';
  files: string[];
}

export interface CheckRun {
  id: string;
  issueKey: string;
  seq: number;
  trigger: Trigger;
  at: string;
  ruleVersion: string;
  files: { attachmentId: string; sha256: string; state: FileState }[];
  lines: LineMatch[];
  results: CheckResult[];
  warnings: Reason[];
  overall: Verdict;
}

export interface Snapshot {
  runId: string;
  seq: number;
  acceptedBy: string;
  acceptedAt: string;
  fileHashes: Record<string, string>;
  note?: string;
}
