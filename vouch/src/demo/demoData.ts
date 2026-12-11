import type { DateOrder, RequestKind, RequestMeta, SampleLine } from '../domain/types';

export type DemoTargetState =
  | 'requested'
  | 'requested_overdue'
  | 'needs_changes'
  | 'ready_review'
  | 'ready_manual'
  | 'accepted'
  | 'changed_after_acceptance';

export type DemoSeedAction = 'none' | 'submit' | 'accept' | 'reopen';

export interface DemoSeed {
  target: DemoTargetState;
  action: DemoSeedAction;
  files: string[];
  extraFiles?: string[];
  bounceTwice?: boolean;
  overrideReason?: string;
}

export interface DemoRequest {
  ref: string;
  area: string;
  owner: string;
  kind: RequestKind;
  title: string;
  dueOffsetDays: number;
  sampleLines: SampleLine[];
  schedule?: RequestMeta['schedule'];
  document?: RequestMeta['document'];
  seed: DemoSeed;
}

export interface DemoEngagement {
  name: string;
  entityName: string;
  periodStart: string;
  periodEnd: string;
  currency: string;
  dateOrder: DateOrder;
  amountToleranceMinor: number;
  requests: DemoRequest[];
}

export const DEMO_OVERRIDE_REASON =
  "Difference of 0.50 explained by rounding in the client's ERP; agreed with finance manager.";

export function resolveDemoDueDate(offsetDays: number, todayIso: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(todayIso.trim());
  if (!match) {
    throw new Error(`Invalid todayIso date: ${todayIso}`);
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const utcMs = Date.UTC(year, month - 1, day + offsetDays);
  return new Date(utcMs).toISOString().slice(0, 10);
}

export const DEMO_ENGAGEMENT: DemoEngagement = {
  name: 'FY2026 audit — Acme Trading Ltd',
  entityName: 'Acme Trading Ltd',
  periodStart: '2026-01-01',
  periodEnd: '2026-12-31',
  currency: 'BDT',
  dateOrder: 'DMY',
  amountToleranceMinor: 0,
  requests: [
    // ==================== CASH (6) — Sumi (Cash) ====================
    {
      ref: 'PBC-001',
      area: 'Cash',
      owner: 'Sumi (Cash)',
      kind: 'document',
      title: 'Bank statement, Harbour Commercial Bank acc 4471, Dec 2026',
      dueOffsetDays: -14,
      sampleLines: [],
      document: {
        entityName: 'Acme Trading Ltd',
        accountRef: '4471',
        periodStart: '2026-12-01',
        periodEnd: '2026-12-31',
        monthly: false,
      },
      seed: {
        target: 'accepted',
        action: 'accept',
        files: ['PBC-001-bank-stmt-4471.pdf'],
      },
    },
    {
      ref: 'PBC-002',
      area: 'Cash',
      owner: 'Sumi (Cash)',
      kind: 'document',
      title: 'Bank statement, Crescent National Bank acc 8812, Dec 2026',
      dueOffsetDays: 4,
      sampleLines: [],
      document: {
        entityName: 'Acme Trading Ltd',
        accountRef: '8812',
        periodStart: '2026-12-01',
        periodEnd: '2026-12-31',
        monthly: false,
      },
      seed: {
        target: 'needs_changes',
        action: 'submit',
        files: ['PBC-002-bank-stmt-8812-short.pdf'],
      },
    },
    {
      ref: 'PBC-003',
      area: 'Cash',
      owner: 'Sumi (Cash)',
      kind: 'document',
      title: 'Bank statement, Metro Trust Bank acc 3309, Dec 2026',
      dueOffsetDays: 5,
      sampleLines: [],
      document: {
        entityName: 'Acme Trading Ltd',
        accountRef: '3309',
        periodStart: '2026-12-01',
        periodEnd: '2026-12-31',
        monthly: false,
      },
      seed: {
        target: 'needs_changes',
        action: 'submit',
        files: ['PBC-003-bank-stmt-3309-missing-page.pdf'],
      },
    },
    {
      ref: 'PBC-004',
      area: 'Cash',
      owner: 'Sumi (Cash)',
      kind: 'schedule',
      title: 'Bank reconciliation schedule as at 31 Dec 2026',
      dueOffsetDays: 5,
      sampleLines: [],
      schedule: {
        asAt: '2026-12-31',
        tbAmountMinor: 42500000,
      },
      seed: {
        target: 'ready_review',
        action: 'submit',
        files: ['PBC-004-bank-recon-schedule.xlsx', 'PBC-004-bank-recon-report.pdf'],
      },
    },
    {
      ref: 'PBC-005',
      area: 'Cash',
      owner: 'Sumi (Cash)',
      kind: 'document',
      title: 'Bank confirmation letter, Harbour Commercial Bank acc 4471',
      dueOffsetDays: -9,
      sampleLines: [],
      document: {
        entityName: 'Acme Trading Ltd',
        accountRef: '4471',
        periodStart: '2026-12-01',
        periodEnd: '2026-12-31',
        monthly: false,
      },
      seed: {
        target: 'requested_overdue',
        action: 'none',
        files: [],
      },
    },
    {
      ref: 'PBC-006',
      area: 'Cash',
      owner: 'Sumi (Cash)',
      kind: 'document',
      title: 'Petty cash count certificate as at 31 Dec 2026',
      dueOffsetDays: 10,
      sampleLines: [],
      document: {
        entityName: 'Acme Trading Ltd',
        accountRef: '1010',
        periodStart: '2026-12-01',
        periodEnd: '2026-12-31',
        monthly: false,
      },
      seed: {
        target: 'requested',
        action: 'none',
        files: [],
      },
    },

    // ==================== REVENUE (6) — Tanvir (Sales) ====================
    {
      ref: 'PBC-007',
      area: 'Revenue',
      owner: 'Tanvir (Sales)',
      kind: 'sample',
      title: 'Sales invoices, sample S-01 to S-03',
      dueOffsetDays: -12,
      sampleLines: [
        {
          id: 'S-01',
          docNumber: 'INV-2026-001',
          date: '2026-01-15',
          amountMinor: 11500000,
          counterparty: 'Northbridge Logistics Ltd',
        },
        {
          id: 'S-02',
          docNumber: 'INV-2026-002',
          date: '2026-02-04',
          amountMinor: 9200000,
          counterparty: 'Harbour Freight Co',
        },
        {
          id: 'S-03',
          docNumber: 'INV-2026-003',
          date: '2026-02-19',
          amountMinor: 17250000,
          counterparty: 'Meridian Retail Group',
        },
      ],
      seed: {
        target: 'accepted',
        action: 'accept',
        files: ['PBC-007-S-01.pdf', 'PBC-007-S-02.pdf', 'PBC-007-S-03.pdf'],
      },
    },
    {
      ref: 'PBC-008',
      area: 'Revenue',
      owner: 'Tanvir (Sales)',
      kind: 'sample',
      title: 'Sales invoices, sample S-04 to S-06',
      dueOffsetDays: -10,
      sampleLines: [
        {
          id: 'S-04',
          docNumber: 'INV-2026-004',
          date: '2026-03-10',
          amountMinor: 7360000,
          counterparty: 'Summit Packaging Inc',
        },
        {
          id: 'S-05',
          docNumber: 'INV-2026-005',
          date: '2026-03-27',
          amountMinor: 25300000,
          counterparty: 'Bluewater Foods Ltd',
        },
        {
          id: 'S-06',
          docNumber: 'INV-2026-006',
          date: '2026-04-14',
          amountMinor: 14375000,
          counterparty: 'Crestline Textiles Ltd',
        },
      ],
      seed: {
        target: 'accepted',
        action: 'accept',
        files: ['PBC-008-S-04.pdf', 'PBC-008-S-05.pdf', 'PBC-008-S-06.pdf'],
      },
    },
    {
      ref: 'PBC-009',
      area: 'Revenue',
      owner: 'Tanvir (Sales)',
      kind: 'sample',
      title: 'Sales invoices, sample S-07 to S-09',
      dueOffsetDays: -8,
      sampleLines: [
        {
          id: 'S-07',
          docNumber: 'INV-2026-007',
          date: '2026-05-06',
          amountMinor: 10580000,
          counterparty: 'Orion Electronics PLC',
        },
        {
          id: 'S-08',
          docNumber: 'INV-2026-008',
          date: '2026-05-21',
          amountMinor: 20700000,
          counterparty: 'Vanguard Industrial Co',
        },
        {
          id: 'S-09',
          docNumber: 'INV-2026-009',
          date: '2026-06-18',
          amountMinor: 16100000,
          counterparty: 'Beacon Hardware Ltd',
        },
      ],
      seed: {
        target: 'changed_after_acceptance',
        action: 'reopen',
        files: ['PBC-009-S-07.pdf', 'PBC-009-S-08.pdf', 'PBC-009-S-09.pdf'],
        extraFiles: ['PBC-009-extra-remittance.pdf'],
      },
    },
    {
      ref: 'PBC-010',
      area: 'Revenue',
      owner: 'Tanvir (Sales)',
      kind: 'sample',
      title: 'Sales invoices, sample S-10 to S-12',
      dueOffsetDays: 6,
      sampleLines: [
        {
          id: 'S-10',
          docNumber: 'INV-2026-010',
          date: '2026-07-09',
          amountMinor: 34500000,
          counterparty: 'Atlas Distribution Ltd',
        },
        {
          id: 'S-11',
          docNumber: 'INV-2026-011',
          date: '2026-08-15',
          amountMinor: 54200000,
          counterparty: 'Pacific Rim Traders',
        },
        {
          id: 'S-12',
          docNumber: 'INV-2026-012',
          date: '2026-08-28',
          amountMinor: 12650000,
          counterparty: 'Silverline Exports Ltd',
        },
      ],
      seed: {
        target: 'needs_changes',
        action: 'submit',
        // Missing S-12 (missing items #1)
        files: ['PBC-010-S-10.pdf', 'PBC-010-S-11.pdf'],
      },
    },
    {
      ref: 'PBC-011',
      area: 'Revenue',
      owner: 'Tanvir (Sales)',
      kind: 'sample',
      title: 'Sales credit notes, sample CN-01 to CN-02',
      dueOffsetDays: 4,
      sampleLines: [
        {
          id: 'CN-01',
          docNumber: 'CN-2026-001',
          date: '2026-09-14',
          amountMinor: 4200000,
          counterparty: 'Redwood Supply Co',
        },
        {
          id: 'CN-02',
          docNumber: 'CN-2026-002',
          date: '2026-10-05',
          amountMinor: 3150000,
          counterparty: 'Crown Cold Storage',
        },
      ],
      seed: {
        target: 'ready_review',
        action: 'submit',
        files: ['PBC-011-CN-01.pdf', 'PBC-011-CN-02.pdf'],
      },
    },
    {
      ref: 'PBC-012',
      area: 'Revenue',
      owner: 'Tanvir (Sales)',
      kind: 'sample',
      title: 'Export sales invoices, sample S-13 to S-15',
      dueOffsetDays: 12,
      sampleLines: [
        {
          id: 'S-13',
          docNumber: 'INV-2026-013',
          date: '2026-10-22',
          amountMinor: 28750000,
          counterparty: 'Keystone Beverages Ltd',
        },
        {
          id: 'S-14',
          docNumber: 'INV-2026-014',
          date: '2026-11-11',
          amountMinor: 19400000,
          counterparty: 'Coastal Wholesale Group',
        },
        {
          id: 'S-15',
          docNumber: 'INV-2026-015',
          date: '2026-12-03',
          amountMinor: 22100000,
          counterparty: 'Northern Maritime Trading',
        },
      ],
      seed: {
        target: 'requested',
        action: 'none',
        files: [],
      },
    },

    // ==================== RECEIVABLES (6) — Farhana (AR) ====================
    {
      ref: 'PBC-013',
      area: 'Receivables',
      owner: 'Farhana (AR)',
      kind: 'schedule',
      title: 'Trade receivables ageing at 31 Dec 2026',
      dueOffsetDays: -11,
      sampleLines: [],
      schedule: {
        asAt: '2026-12-31',
        tbAmountMinor: 128435000,
      },
      seed: {
        target: 'accepted',
        action: 'accept',
        files: ['PBC-013-ar-ageing-schedule.xlsx', 'PBC-013-ar-ageing-report.pdf'],
      },
    },
    {
      ref: 'PBC-014',
      area: 'Receivables',
      owner: 'Farhana (AR)',
      kind: 'schedule',
      title: 'Allowance for doubtful debts at 31 Dec 2026',
      dueOffsetDays: -9,
      sampleLines: [],
      schedule: {
        asAt: '2026-12-31',
        tbAmountMinor: 6420050,
      },
      seed: {
        target: 'accepted',
        action: 'accept',
        // Schedule & report total 6,420,000 (0.50 rounding diff vs TB 6,420,050) -> fails checks, then accepted with override
        files: ['PBC-014-doubtful-debts-schedule.xlsx', 'PBC-014-doubtful-debts-report.pdf'],
        overrideReason: DEMO_OVERRIDE_REASON,
      },
    },
    {
      ref: 'PBC-015',
      area: 'Receivables',
      owner: 'Farhana (AR)',
      kind: 'schedule',
      title: 'Customer deposits schedule at 31 Dec 2026',
      dueOffsetDays: 7,
      sampleLines: [],
      schedule: {
        asAt: '2026-12-31',
        tbAmountMinor: 15200000,
      },
      seed: {
        target: 'needs_changes',
        action: 'submit',
        // No system report uploaded (NO_REPORT)
        files: ['PBC-015-customer-deposits-schedule.xlsx'],
      },
    },
    {
      ref: 'PBC-016',
      area: 'Receivables',
      owner: 'Farhana (AR)',
      kind: 'sample',
      title: 'Cash receipts after year-end, sample R-01 to R-02',
      dueOffsetDays: 6,
      sampleLines: [
        {
          id: 'R-01',
          docNumber: 'RCPT-2026-301',
          date: '2026-12-28',
          amountMinor: 18500000,
          counterparty: 'Northbridge Logistics Ltd',
        },
        {
          id: 'R-02',
          docNumber: 'RCPT-2026-302',
          date: '2026-12-30',
          amountMinor: 14200000,
          counterparty: 'Meridian Retail Group',
        },
      ],
      seed: {
        target: 'ready_review',
        action: 'submit',
        files: ['PBC-016-R-01.pdf', 'PBC-016-R-02.pdf'],
      },
    },
    {
      ref: 'PBC-017',
      area: 'Receivables',
      owner: 'Farhana (AR)',
      kind: 'sample',
      title: 'Customer balance confirmations, sample AR-01 to AR-03',
      dueOffsetDays: -7,
      sampleLines: [
        {
          id: 'AR-01',
          docNumber: 'CONF-2026-01',
          date: '2026-12-31',
          amountMinor: 31000000,
          counterparty: 'Bluewater Foods Ltd',
        },
        {
          id: 'AR-02',
          docNumber: 'CONF-2026-02',
          date: '2026-12-31',
          amountMinor: 24500000,
          counterparty: 'Orion Electronics PLC',
        },
        {
          id: 'AR-03',
          docNumber: 'CONF-2026-03',
          date: '2026-12-31',
          amountMinor: 19800000,
          counterparty: 'Atlas Distribution Ltd',
        },
      ],
      seed: {
        target: 'requested_overdue',
        action: 'none',
        files: [],
      },
    },
    {
      ref: 'PBC-018',
      area: 'Receivables',
      owner: 'Farhana (AR)',
      kind: 'sample',
      title: 'Bad debt write-off approvals, sample BD-01 to BD-02',
      dueOffsetDays: 9,
      sampleLines: [
        {
          id: 'BD-01',
          docNumber: 'WO-2026-01',
          date: '2026-11-15',
          amountMinor: 2100000,
          counterparty: 'Eastgate Retailers Ltd',
        },
        {
          id: 'BD-02',
          docNumber: 'WO-2026-02',
          date: '2026-12-10',
          amountMinor: 1850000,
          counterparty: 'Valley Traders Co',
        },
      ],
      seed: {
        target: 'requested',
        action: 'none',
        files: [],
      },
    },

    // ==================== PAYABLES (6) — Nadia (AP) ====================
    {
      ref: 'PBC-019',
      area: 'Payables',
      owner: 'Nadia (AP)',
      kind: 'sample',
      title: 'Purchase invoices, sample P-01 to P-03',
      dueOffsetDays: -13,
      sampleLines: [
        {
          id: 'P-01',
          docNumber: 'BILL-2026-101',
          date: '2026-03-19',
          amountMinor: 5750000,
          counterparty: 'Delta Raw Materials Ltd',
        },
        {
          id: 'P-02',
          docNumber: 'BILL-2026-102',
          date: '2026-05-12',
          amountMinor: 13800000,
          counterparty: 'Metro Freight Services',
        },
        {
          id: 'P-03',
          docNumber: 'BILL-2026-103',
          date: '2026-07-24',
          amountMinor: 9775000,
          counterparty: 'Apex Packaging Corp',
        },
      ],
      seed: {
        target: 'accepted',
        action: 'accept',
        files: ['PBC-019-P-01.pdf', 'PBC-019-P-02.pdf', 'PBC-019-P-03.pdf'],
      },
    },
    {
      ref: 'PBC-020',
      area: 'Payables',
      owner: 'Nadia (AP)',
      kind: 'sample',
      title: 'Purchase invoices, sample P-04 to P-06',
      dueOffsetDays: 8,
      sampleLines: [
        {
          id: 'P-04',
          docNumber: 'BILL-2026-104',
          date: '2026-09-30',
          amountMinor: 21850000,
          counterparty: 'Global Utilities Group',
        },
        {
          id: 'P-05',
          docNumber: 'BILL-2026-105',
          date: '2026-11-18',
          amountMinor: 4830000,
          counterparty: 'Rapid Maintenance Ltd',
        },
        {
          id: 'P-06',
          docNumber: 'BILL-2026-106',
          date: '2026-12-04',
          amountMinor: 7600000,
          counterparty: 'Clearview Logistics Ltd',
        },
      ],
      seed: {
        target: 'needs_changes',
        action: 'submit',
        bounceTwice: true,
        // P-05 has wrong amount (AMOUNT_MISMATCH) + bounced twice
        files: ['PBC-020-P-04.pdf', 'PBC-020-P-05-wrong-amount.pdf', 'PBC-020-P-06.pdf'],
      },
    },
    {
      ref: 'PBC-021',
      area: 'Payables',
      owner: 'Nadia (AP)',
      kind: 'sample',
      title: 'Purchase invoices, sample P-21 to P-23',
      dueOffsetDays: 3,
      sampleLines: [
        {
          id: 'P-21',
          docNumber: 'BILL-2026-221',
          date: '2026-06-12',
          amountMinor: 8500000,
          counterparty: 'Riverstone Packaging Ltd',
        },
        {
          id: 'P-22',
          docNumber: 'BILL-2026-222',
          date: '2026-07-18',
          amountMinor: 12500000,
          counterparty: 'Emerald Freight Carriers',
        },
        {
          id: 'P-23',
          docNumber: 'BILL-2026-223',
          date: '2026-08-25',
          amountMinor: 6400000,
          counterparty: 'Silverline Industrial Supplies',
        },
      ],
      seed: {
        target: 'ready_manual',
        action: 'submit',
        // Rovo rescue request: P-22 shows amount in words only ("One Hundred Twenty-Five Thousand Taka Only")
        files: ['PBC-021-P-21.pdf', 'PBC-021-P-22-words-only.pdf', 'PBC-021-P-23.pdf'],
      },
    },
    {
      ref: 'PBC-022',
      area: 'Payables',
      owner: 'Nadia (AP)',
      kind: 'schedule',
      title: 'Trade payables ageing at 31 Dec 2026',
      dueOffsetDays: 7,
      sampleLines: [],
      schedule: {
        asAt: '2026-12-31',
        tbAmountMinor: 84650000,
      },
      seed: {
        target: 'ready_review',
        action: 'submit',
        files: ['PBC-022-ap-ageing-schedule.xlsx', 'PBC-022-ap-ageing-report.pdf'],
      },
    },
    {
      ref: 'PBC-023',
      area: 'Payables',
      owner: 'Nadia (AP)',
      kind: 'sample',
      title: 'Supplier statements reconciliation, sample AP-01 to AP-02',
      dueOffsetDays: -6,
      sampleLines: [
        {
          id: 'AP-01',
          docNumber: 'STMT-2026-401',
          date: '2026-12-31',
          amountMinor: 19200000,
          counterparty: 'Delta Raw Materials Ltd',
        },
        {
          id: 'AP-02',
          docNumber: 'STMT-2026-402',
          date: '2026-12-31',
          amountMinor: 15400000,
          counterparty: 'Apex Packaging Corp',
        },
      ],
      seed: {
        target: 'requested_overdue',
        action: 'none',
        files: [],
      },
    },
    {
      ref: 'PBC-024',
      area: 'Payables',
      owner: 'Nadia (AP)',
      kind: 'sample',
      title: 'Unrecorded liabilities cut-off, sample UL-01 to UL-02',
      dueOffsetDays: 14,
      sampleLines: [
        {
          id: 'UL-01',
          docNumber: 'BILL-2027-001',
          date: '2027-01-05',
          amountMinor: 4900000,
          counterparty: 'Metro Freight Services',
        },
        {
          id: 'UL-02',
          docNumber: 'BILL-2027-002',
          date: '2027-01-08',
          amountMinor: 6100000,
          counterparty: 'Rapid Maintenance Ltd',
        },
      ],
      seed: {
        target: 'requested',
        action: 'none',
        files: [],
      },
    },

    // ==================== PAYROLL (6) — Karim (HR) ====================
    {
      ref: 'PBC-025',
      area: 'Payroll',
      owner: 'Karim (HR)',
      kind: 'schedule',
      title: 'Payroll summary reconciliation at 31 Dec 2026',
      dueOffsetDays: -15,
      sampleLines: [],
      schedule: {
        asAt: '2026-12-31',
        tbAmountMinor: 38900000,
      },
      seed: {
        target: 'accepted',
        action: 'accept',
        files: ['PBC-025-payroll-summary-schedule.xlsx', 'PBC-025-payroll-summary-report.pdf'],
      },
    },
    {
      ref: 'PBC-026',
      area: 'Payroll',
      owner: 'Karim (HR)',
      kind: 'sample',
      title: 'Payroll register sign-offs, sample PR-01 to PR-02',
      dueOffsetDays: 4,
      sampleLines: [
        {
          id: 'PR-01',
          docNumber: 'PAY-2026-11',
          date: '2026-11-30',
          amountMinor: 32400000,
          counterparty: 'Acme Trading Staff Payroll',
        },
        {
          id: 'PR-02',
          docNumber: 'PAY-2026-12',
          date: '2026-12-31',
          amountMinor: 33100000,
          counterparty: 'Acme Trading Staff Payroll',
        },
      ],
      seed: {
        target: 'ready_manual',
        action: 'submit',
        // Scanned PDF for PR-02 -> SCANNED_PDF / NOT_FOUND_YET -> ready_manual
        files: ['PBC-026-PR-01.pdf', 'PBC-026-PR-02-scanned.pdf'],
      },
    },
    {
      ref: 'PBC-027',
      area: 'Payroll',
      owner: 'Karim (HR)',
      kind: 'document',
      title: 'Monthly withholding tax filing statement, Dec 2026',
      dueOffsetDays: 6,
      sampleLines: [],
      document: {
        entityName: 'Acme Trading Ltd',
        accountRef: '7710',
        periodStart: '2026-12-01',
        periodEnd: '2026-12-31',
        monthly: false,
      },
      seed: {
        target: 'ready_review',
        action: 'submit',
        files: ['PBC-027-wht-statement-7710.pdf'],
      },
    },
    {
      ref: 'PBC-028',
      area: 'Payroll',
      owner: 'Karim (HR)',
      kind: 'schedule',
      title: 'Staff bonus accrual schedule as at 05 Jun 2026',
      dueOffsetDays: 5,
      sampleLines: [],
      schedule: {
        asAt: '2026-06-05',
        tbAmountMinor: 12300000,
      },
      seed: {
        target: 'ready_manual',
        action: 'submit',
        // Ambiguous date: files print "As at: 06/05/2026" under DMY -> AS_AT_UNREAD -> ready_manual
        files: ['PBC-028-bonus-accrual-schedule.xlsx', 'PBC-028-bonus-accrual-report.pdf'],
      },
    },
    {
      ref: 'PBC-029',
      area: 'Payroll',
      owner: 'Karim (HR)',
      kind: 'document',
      title: 'Provident fund remittance statements, Q4 2026',
      dueOffsetDays: -3,
      sampleLines: [],
      document: {
        entityName: 'Acme Trading Ltd',
        accountRef: '6620',
        periodStart: '2026-10-01',
        periodEnd: '2026-12-31',
        monthly: true,
      },
      seed: {
        target: 'requested_overdue',
        action: 'none',
        files: [],
      },
    },
    {
      ref: 'PBC-030',
      area: 'Payroll',
      owner: 'Karim (HR)',
      kind: 'document',
      title: 'Annual employee headcount and joiners/leavers letter, FY2026',
      dueOffsetDays: 11,
      sampleLines: [],
      document: {
        entityName: 'Acme Trading Ltd',
        accountRef: '6600',
        periodStart: '2026-01-01',
        periodEnd: '2026-12-31',
        monthly: false,
      },
      seed: {
        target: 'requested',
        action: 'none',
        files: [],
      },
    },

    // ==================== FIXED ASSETS (6) — Rahim (FA) ====================
    {
      ref: 'PBC-031',
      area: 'Fixed assets',
      owner: 'Rahim (FA)',
      kind: 'schedule',
      title: 'Fixed assets register at 31 Dec 2026',
      dueOffsetDays: -16,
      sampleLines: [],
      schedule: {
        asAt: '2026-12-31',
        tbAmountMinor: 215600000,
      },
      seed: {
        target: 'accepted',
        action: 'accept',
        files: ['PBC-031-fa-register-schedule.xlsx', 'PBC-031-fa-register-report.pdf'],
      },
    },
    {
      ref: 'PBC-032',
      area: 'Fixed assets',
      owner: 'Rahim (FA)',
      kind: 'sample',
      title: 'Fixed asset additions, sample FA-01 to FA-03',
      dueOffsetDays: 9,
      sampleLines: [
        {
          id: 'FA-01',
          docNumber: 'FA-2026-001',
          date: '2026-02-20',
          amountMinor: 45000000,
          counterparty: 'Apex Machinery Works',
        },
        {
          id: 'FA-02',
          docNumber: 'FA-2026-002',
          date: '2026-06-14',
          amountMinor: 28500000,
          counterparty: 'Coastal Builders Ltd',
        },
        {
          id: 'FA-03',
          docNumber: 'FA-2026-003',
          date: '2026-09-25',
          amountMinor: 16200000,
          counterparty: 'Northern Equipment Co',
        },
      ],
      seed: {
        target: 'needs_changes',
        action: 'submit',
        bounceTwice: true,
        // Missing FA-02 and FA-03 (missing items #2) + bounced twice
        files: ['PBC-032-FA-01.pdf'],
      },
    },
    {
      ref: 'PBC-033',
      area: 'Fixed assets',
      owner: 'Rahim (FA)',
      kind: 'schedule',
      title: 'Depreciation expense schedule at 31 Dec 2026',
      dueOffsetDays: 8,
      sampleLines: [],
      schedule: {
        asAt: '2026-12-31',
        tbAmountMinor: 24800000,
      },
      seed: {
        target: 'ready_review',
        action: 'submit',
        files: ['PBC-033-depreciation-schedule.xlsx', 'PBC-033-depreciation-report.pdf'],
      },
    },
    {
      ref: 'PBC-034',
      area: 'Fixed assets',
      owner: 'Rahim (FA)',
      kind: 'document',
      title: 'Capital commitment and lease register statement, FY2026',
      dueOffsetDays: 7,
      sampleLines: [],
      document: {
        entityName: 'Acme Trading Ltd',
        accountRef: '9100',
        periodStart: '2026-01-01',
        periodEnd: '2026-12-31',
        monthly: false,
      },
      seed: {
        target: 'requested',
        action: 'none',
        files: [],
      },
    },
    {
      ref: 'PBC-035',
      area: 'Fixed assets',
      owner: 'Rahim (FA)',
      kind: 'sample',
      title: 'Fixed asset disposals, sample FD-01 to FD-02',
      dueOffsetDays: 13,
      sampleLines: [
        {
          id: 'FD-01',
          docNumber: 'DISP-2026-01',
          date: '2026-07-10',
          amountMinor: 4200000,
          counterparty: 'Midland Scrap & Salvage',
        },
        {
          id: 'FD-02',
          docNumber: 'DISP-2026-02',
          date: '2026-10-19',
          amountMinor: 3650000,
          counterparty: 'Eastern Fleet Resellers',
        },
      ],
      seed: {
        target: 'requested',
        action: 'none',
        files: [],
      },
    },
    {
      ref: 'PBC-036',
      area: 'Fixed assets',
      owner: 'Rahim (FA)',
      kind: 'sample',
      title: 'Capitalisation policy approvals, sample CP-01 to CP-02',
      dueOffsetDays: 3,
      sampleLines: [
        {
          id: 'CP-01',
          docNumber: 'CAP-2026-01',
          date: '2026-04-02',
          amountMinor: 11200000,
          counterparty: 'Apex Machinery Works',
        },
        {
          id: 'CP-02',
          docNumber: 'CAP-2026-02',
          date: '2026-08-17',
          amountMinor: 8900000,
          counterparty: 'Northern Equipment Co',
        },
      ],
      seed: {
        target: 'requested',
        action: 'none',
        files: [],
      },
    },
  ],
};
