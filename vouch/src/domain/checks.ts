import {
  amountMismatchMessage,
  amountUnreadMessage,
  dateMismatchMessage,
  dateUncertainMessage,
  dateUnreadMessage,
  duplicateFileMessage,
  foreignCurrencyMessage,
  missingLinesMessage,
  notFoundYetMessage,
  possibleMatchMessage,
  scannedPdfMessage,
  twoDocsOneLineMessage,
  unmatchedDocMessage,
  unreadableFileMessage,
} from './messages';
import { normalizeDocNumber, parseDate } from './parse';
import type {
  CheckResult,
  CheckRun,
  Evidence,
  ExtractedDoc,
  FileRecord,
  LineMatch,
  Reason,
  RequestMeta,
  SampleLine,
  Settings,
  Verdict,
} from './types';
import { runDocumentChecks } from './documentChecks';
import { runScheduleChecks } from './scheduleChecks';
import {
  DATE_TOKEN_RE,
  referenceYearFromSettings,
  scanMoneyTokens,
  vouchConfirmedDoc,
  vouchDocs,
  type DocEvidence,
} from './vouch';

export { runDocumentChecks } from './documentChecks';
export { runScheduleChecks } from './scheduleChecks';

export const RULE_VERSION = 'v2';

interface MatchedDoc {
  file: FileRecord;
  doc: ExtractedDoc;
}

interface MatchedEvidence {
  file: FileRecord;
  doc: DocEvidence;
}

function docEvidence(file: FileRecord, pages: number[]): Evidence {
  const confirmed = Boolean(file.confirmedFields);
  return {
    attachmentId: file.attachmentId,
    displayName: confirmed ? `${file.displayName} (confirmed by auditor)` : file.displayName,
    pages,
    ...(confirmed ? { confirmedByAuditor: true } : {}),
  };
}

function isFileUnreadable(file: FileRecord): boolean {
  if (!file.parse) return true;
  if (file.parse.error) return true;
  if (file.parse.scannedPages.length > 0) return true;
  return file.parse.docs.some((d) => d.unreadable);
}

function worstVerdict(verdicts: Verdict[]): Verdict {
  if (verdicts.includes('fail')) return 'fail';
  if (verdicts.includes('review')) return 'review';
  return 'pass';
}

function deduplicateActiveFiles(
  files: FileRecord[],
  warnings: Reason[]
): FileRecord[] {
  const seenByHash = new Map<string, FileRecord>();
  const effectiveFiles: FileRecord[] = [];

  for (const file of files) {
    if (file.state !== 'active') continue;
    if (file.sha256) {
      const earlier = seenByHash.get(file.sha256);
      if (earlier) {
        warnings.push({
          code: 'DUPLICATE_FILE',
          message: duplicateFileMessage(file.displayName, earlier.displayName),
          evidence: [
            { attachmentId: file.attachmentId, displayName: file.displayName },
            { attachmentId: earlier.attachmentId, displayName: earlier.displayName },
          ],
          audience: 'both',
        });
        continue;
      }
      seenByHash.set(file.sha256, file);
    }
    effectiveFiles.push(file);
  }

  return effectiveFiles;
}

function textHasLineAmountOrDate(
  text: string,
  line: SampleLine,
  settings: Settings,
  refYear: number
): boolean {
  const moneyTokens = scanMoneyTokens(text);
  for (const tok of moneyTokens) {
    if (Math.abs(tok.minor - line.amountMinor) <= settings.amountToleranceMinor) {
      return true;
    }
  }

  DATE_TOKEN_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = DATE_TOKEN_RE.exec(text)) !== null) {
    const parsed = parseDate(m[0], settings.dateOrder, refYear);
    if (parsed && parsed.iso === line.date) {
      return true;
    }
  }

  return false;
}

function runSampleChecksWithEvidence(
  meta: RequestMeta,
  effectiveFiles: FileRecord[],
  settings: Settings,
  evidenceByFile: Record<string, DocEvidence[]>,
  warnings: Reason[],
  pagesByFile?: Record<string, string[]>
): Pick<CheckRun, 'lines' | 'results' | 'warnings' | 'overall'> {
  let unreadableFileCount = 0;
  const scannedFiles: FileRecord[] = [];
  const nonScannedUnreadableFiles: FileRecord[] = [];

  for (const file of effectiveFiles) {
    if (file.confirmedFields) continue;
    const fileEvidence = evidenceByFile[file.attachmentId] ?? [];
    const hasParseError = !file.parse || Boolean(file.parse.error);
    const isScanned = Boolean(file.parse && file.parse.scannedPages.length > 0);
    const hasUnreadableDoc = fileEvidence.some((d) => !d.readable);

    if (hasParseError || isScanned || hasUnreadableDoc) {
      unreadableFileCount += 1;
    }
    if (isScanned) {
      scannedFiles.push(file);
    } else if (hasParseError || hasUnreadableDoc) {
      nonScannedUnreadableFiles.push(file);
    }
  }

  const matchesByLineId = new Map<string, MatchedEvidence[]>();
  const addMatch = (lineId: string, entry: MatchedEvidence) => {
    const existing = matchesByLineId.get(lineId);
    if (existing) {
      existing.push(entry);
    } else {
      matchesByLineId.set(lineId, [entry]);
    }
  };

  for (const file of effectiveFiles) {
    if (!file.confirmedFields && (!file.parse || file.parse.error)) continue;
    const docs = evidenceByFile[file.attachmentId] ?? [];
    for (const doc of docs) {
      if (doc.lineId !== null) {
        addMatch(doc.lineId, { file, doc });
      } else if (doc.readable && doc.otherDocNumbers.length > 0) {
        warnings.push({
          code: 'UNMATCHED_DOC',
          message: unmatchedDocMessage(file.displayName, doc.pages),
          evidence: [docEvidence(file, doc.pages)],
          audience: 'both',
        });
      }
    }
  }

  const unmatchedReadableDocs: { file: FileRecord; doc: DocEvidence; text: string }[] = [];
  if (pagesByFile) {
    for (const file of effectiveFiles) {
      if (!file.confirmedFields && (!file.parse || file.parse.error)) continue;
      const filePages = pagesByFile[file.attachmentId];
      if (!filePages || filePages.length === 0) continue;
      const docs = evidenceByFile[file.attachmentId] ?? [];
      for (const doc of docs) {
        if (doc.lineId === null && doc.readable && doc.otherDocNumbers.length === 0) {
          const text = doc.pages.map((p) => filePages[p - 1] ?? '').join('\n');
          unmatchedReadableDocs.push({ file, doc, text });
        }
      }
    }
  }
  const refYear = referenceYearFromSettings(settings);

  const lines: LineMatch[] = [];
  const linkedReasons: Reason[] = [];
  let linkedVerdict: Verdict = 'pass';
  const unmatchedLineIds: string[] = [];
  const possibleMatchReasons: Reason[] = [];

  for (const line of meta.sampleLines) {
    const matches = matchesByLineId.get(line.id) ?? [];

    if (matches.length === 0) {
      const candidate = unmatchedReadableDocs.find((entry) =>
        textHasLineAmountOrDate(entry.text, line, settings, refYear)
      );
      if (candidate) {
        const ev = docEvidence(candidate.file, candidate.doc.pages);
        lines.push({
          lineId: line.id,
          status: 'unverified',
          evidence: ev,
        });
        possibleMatchReasons.push({
          code: 'POSSIBLE_MATCH',
          message: possibleMatchMessage(candidate.file.displayName, line.id),
          lineId: line.id,
          evidence: [ev],
          audience: 'auditor',
        });
        continue;
      }

      unmatchedLineIds.push(line.id);
      lines.push({
        lineId: line.id,
        status: unreadableFileCount > 0 ? 'unknown' : 'missing',
      });
      continue;
    }

    if (matches.length > 1) {
      linkedVerdict = 'fail';
      linkedReasons.push({
        code: 'TWO_DOCS_ONE_LINE',
        message: twoDocsOneLineMessage(line.id, line.docNumber),
        lineId: line.id,
        evidence: matches.map((m) => docEvidence(m.file, m.doc.pages)),
        audience: 'both',
      });
      const first = matches[0];
      lines.push({
        lineId: line.id,
        status: 'mismatch',
        evidence: docEvidence(first.file, first.doc.pages),
        docNumber: line.docNumber,
        amountMinor: first.doc.amount.foundMinor,
        date: first.doc.date.foundIso,
      });
      continue;
    }

    const { file, doc } = matches[0];
    const ev = docEvidence(file, doc.pages);
    let hasMismatch = false;
    let hasUnreadField = false;

    if (doc.amount.status === 'foreign_currency') {
      hasUnreadField = true;
      if (linkedVerdict === 'pass') linkedVerdict = 'review';
      const engCurr = (settings.currency || 'USD').trim().toUpperCase();
      linkedReasons.push({
        code: 'FOREIGN_CURRENCY',
        message: foreignCurrencyMessage(line.docNumber, doc.amount.currency, engCurr),
        lineId: line.id,
        evidence: [ev],
        audience: 'auditor',
      });
    } else if (doc.amount.status === 'mismatch' && doc.amount.foundMinor !== null) {
      hasMismatch = true;
      linkedVerdict = 'fail';
      linkedReasons.push({
        code: 'AMOUNT_MISMATCH',
        message: amountMismatchMessage(line.docNumber, doc.amount.foundMinor, line.amountMinor, line.id),
        lineId: line.id,
        evidence: [ev],
        audience: 'both',
      });
    } else if (doc.amount.status === 'unread') {
      hasUnreadField = true;
      if (linkedVerdict === 'pass') linkedVerdict = 'review';
      linkedReasons.push({
        code: 'AMOUNT_UNREAD',
        message: amountUnreadMessage(line.docNumber, line.id, line.amountMinor),
        lineId: line.id,
        evidence: [ev],
        audience: 'auditor',
      });
    }

    if (doc.date.status === 'mismatch' && doc.date.foundIso !== null) {
      hasMismatch = true;
      linkedVerdict = 'fail';
      linkedReasons.push({
        code: 'DATE_MISMATCH',
        message: dateMismatchMessage(line.docNumber, doc.date.foundIso, line.date, line.id),
        lineId: line.id,
        evidence: [ev],
        audience: 'both',
      });
    } else if (doc.date.status === 'unread') {
      hasUnreadField = true;
      if (linkedVerdict === 'pass') linkedVerdict = 'review';
      linkedReasons.push({
        code: 'DATE_UNREAD',
        message: dateUnreadMessage(line.docNumber, line.id, line.date),
        lineId: line.id,
        evidence: [ev],
        audience: 'auditor',
      });
    }

    lines.push({
      lineId: line.id,
      status: hasMismatch ? 'mismatch' : hasUnreadField ? 'unverified' : 'matched',
      evidence: ev,
      docNumber: line.docNumber,
      amountMinor: doc.amount.foundMinor,
      date: doc.date.foundIso,
    });
  }

  const completeReasons: Reason[] = [...possibleMatchReasons];
  let completeVerdict: Verdict = possibleMatchReasons.length > 0 ? 'review' : 'pass';

  if (unmatchedLineIds.length > 0) {
    if (unreadableFileCount > 0) {
      completeVerdict = 'review';
      completeReasons.push({
        code: 'NOT_FOUND_YET',
        message: notFoundYetMessage(unreadableFileCount),
        audience: 'both',
      });
    } else {
      completeVerdict = 'fail';
      const total = meta.sampleLines.length;
      const received = total - unmatchedLineIds.length;
      completeReasons.push({
        code: 'MISSING_LINES',
        message: missingLinesMessage(received, total, unmatchedLineIds),
        audience: 'both',
      });
    }
  }

  for (const file of scannedFiles) {
    completeReasons.push({
      code: 'SCANNED_PDF',
      message: scannedPdfMessage(file.displayName),
      evidence: [
        {
          attachmentId: file.attachmentId,
          displayName: file.displayName,
          pages: file.parse!.scannedPages,
        },
      ],
      audience: 'client',
    });
  }

  for (const file of nonScannedUnreadableFiles) {
    completeReasons.push({
      code: 'UNREADABLE_FILE',
      message: unreadableFileMessage(file.displayName),
      evidence: [
        {
          attachmentId: file.attachmentId,
          displayName: file.displayName,
        },
      ],
      audience: 'client',
    });
  }

  const results: CheckResult[] = [
    { check: 'linked', verdict: linkedVerdict, reasons: linkedReasons },
    { check: 'complete', verdict: completeVerdict, reasons: completeReasons },
  ];

  const overall = worstVerdict([linkedVerdict, completeVerdict]);

  return { lines, results, warnings, overall };
}

export function runSampleChecks(
  meta: RequestMeta,
  files: FileRecord[],
  settings: Settings,
  evidenceByFile?: Record<string, DocEvidence[]>,
  pagesByFile?: Record<string, string[]>
): Pick<CheckRun, 'lines' | 'results' | 'warnings' | 'overall'> {
  const warnings: Reason[] = [];
  const effectiveFiles = deduplicateActiveFiles(files, warnings);

  if (evidenceByFile !== undefined) {
    return runSampleChecksWithEvidence(
      meta,
      effectiveFiles,
      settings,
      evidenceByFile,
      warnings,
      pagesByFile
    );
  }

  // Legacy path when evidenceByFile is omitted (used by legacy unit tests).
  let unreadableFileCount = 0;
  const scannedFiles: FileRecord[] = [];
  for (const file of effectiveFiles) {
    if (isFileUnreadable(file)) {
      unreadableFileCount += 1;
    }
    if (file.parse && file.parse.scannedPages.length > 0) {
      scannedFiles.push(file);
    }
  }

  const lineByNormDoc = new Map<string, SampleLine>();
  for (const line of meta.sampleLines) {
    const norm = normalizeDocNumber(line.docNumber);
    if (norm && !lineByNormDoc.has(norm)) {
      lineByNormDoc.set(norm, line);
    }
  }

  const matchesByLineId = new Map<string, MatchedDoc[]>();
  const addMatch = (lineId: string, entry: MatchedDoc) => {
    const existing = matchesByLineId.get(lineId);
    if (existing) {
      existing.push(entry);
    } else {
      matchesByLineId.set(lineId, [entry]);
    }
  };

  for (const file of effectiveFiles) {
    if (!file.parse || file.parse.error) continue;
    for (const doc of file.parse.docs) {
      if (doc.unreadable) continue;

      const normDoc = doc.docNumber ? normalizeDocNumber(doc.docNumber) : '';
      let matchedLine: SampleLine | undefined;

      if (normDoc) {
        matchedLine = lineByNormDoc.get(normDoc);
      } else if (doc.amountMinor !== null && doc.date !== null) {
        const candidates = meta.sampleLines.filter(
          (line) =>
            Math.abs(doc.amountMinor! - line.amountMinor) <= settings.amountToleranceMinor &&
            doc.date === line.date
        );
        matchedLine = candidates.find((c) => !matchesByLineId.has(c.id)) ?? candidates[0];
      }

      if (matchedLine) {
        addMatch(matchedLine.id, { file, doc });
      } else {
        warnings.push({
          code: 'UNMATCHED_DOC',
          message: unmatchedDocMessage(file.displayName, doc.pages),
          evidence: [docEvidence(file, doc.pages)],
          audience: 'both',
        });
      }
    }
  }

  const lines: LineMatch[] = [];
  const linkedReasons: Reason[] = [];
  let linkedVerdict: Verdict = 'pass';
  const unmatchedLineIds: string[] = [];

  for (const line of meta.sampleLines) {
    const matches = matchesByLineId.get(line.id) ?? [];

    if (matches.length === 0) {
      unmatchedLineIds.push(line.id);
      lines.push({
        lineId: line.id,
        status: unreadableFileCount > 0 ? 'unknown' : 'missing',
      });
      continue;
    }

    if (matches.length > 1) {
      linkedVerdict = 'fail';
      linkedReasons.push({
        code: 'TWO_DOCS_ONE_LINE',
        message: twoDocsOneLineMessage(line.id, line.docNumber),
        lineId: line.id,
        evidence: matches.map((m) => docEvidence(m.file, m.doc.pages)),
        audience: 'both',
      });
      const first = matches[0];
      lines.push({
        lineId: line.id,
        status: 'mismatch',
        evidence: docEvidence(first.file, first.doc.pages),
        docNumber: first.doc.docNumber,
        amountMinor: first.doc.amountMinor,
        date: first.doc.date,
      });
      continue;
    }

    const { file, doc } = matches[0];
    const ev = docEvidence(file, doc.pages);
    const displayDocNum = doc.docNumber ?? line.docNumber;
    let hasMismatch = false;
    let hasUnreadField = false;

    if (doc.amountMinor === null) {
      hasUnreadField = true;
      if (linkedVerdict === 'pass') linkedVerdict = 'review';
      linkedReasons.push({
        code: 'AMOUNT_UNREAD',
        message: amountUnreadMessage(displayDocNum, line.id, line.amountMinor),
        lineId: line.id,
        evidence: [ev],
        audience: 'auditor',
      });
    } else if (Math.abs(doc.amountMinor - line.amountMinor) > settings.amountToleranceMinor) {
      hasMismatch = true;
      linkedVerdict = 'fail';
      linkedReasons.push({
        code: 'AMOUNT_MISMATCH',
        message: amountMismatchMessage(displayDocNum, doc.amountMinor, line.amountMinor, line.id),
        lineId: line.id,
        evidence: [ev],
        audience: 'both',
      });
    }

    if (doc.date === null) {
      hasUnreadField = true;
      if (linkedVerdict === 'pass') linkedVerdict = 'review';
      linkedReasons.push({
        code: 'DATE_UNREAD',
        message: dateUnreadMessage(displayDocNum, line.id, line.date),
        lineId: line.id,
        evidence: [ev],
        audience: 'auditor',
      });
    } else if (doc.date !== line.date) {
      if (doc.dateAmbiguous) {
        if (linkedVerdict === 'pass') linkedVerdict = 'review';
        linkedReasons.push({
          code: 'DATE_UNCERTAIN',
          message: dateUncertainMessage(displayDocNum, doc.date, line.date, line.id),
          lineId: line.id,
          evidence: [ev],
          audience: 'both',
        });
      } else {
        hasMismatch = true;
        linkedVerdict = 'fail';
        linkedReasons.push({
          code: 'DATE_MISMATCH',
          message: dateMismatchMessage(displayDocNum, doc.date, line.date, line.id),
          lineId: line.id,
          evidence: [ev],
          audience: 'both',
        });
      }
    }

    lines.push({
      lineId: line.id,
      status: hasMismatch ? 'mismatch' : hasUnreadField ? 'unverified' : 'matched',
      evidence: ev,
      docNumber: doc.docNumber,
      amountMinor: doc.amountMinor,
      date: doc.date,
    });
  }

  const completeReasons: Reason[] = [];
  let completeVerdict: Verdict = 'pass';

  if (unmatchedLineIds.length > 0) {
    if (unreadableFileCount > 0) {
      completeVerdict = 'review';
      completeReasons.push({
        code: 'NOT_FOUND_YET',
        message: notFoundYetMessage(unreadableFileCount),
        audience: 'both',
      });
    } else {
      completeVerdict = 'fail';
      const total = meta.sampleLines.length;
      const received = total - unmatchedLineIds.length;
      completeReasons.push({
        code: 'MISSING_LINES',
        message: missingLinesMessage(received, total, unmatchedLineIds),
        audience: 'both',
      });
    }
  }

  for (const file of scannedFiles) {
    completeReasons.push({
      code: 'SCANNED_PDF',
      message: scannedPdfMessage(file.displayName),
      evidence: [
        {
          attachmentId: file.attachmentId,
          displayName: file.displayName,
          pages: file.parse!.scannedPages,
        },
      ],
      audience: 'client',
    });
  }

  const results: CheckResult[] = [
    { check: 'linked', verdict: linkedVerdict, reasons: linkedReasons },
    { check: 'complete', verdict: completeVerdict, reasons: completeReasons },
  ];

  const overall = worstVerdict([linkedVerdict, completeVerdict]);

  return { lines, results, warnings, overall };
}

export function runChecks(
  meta: RequestMeta,
  files: FileRecord[],
  pagesByFile: Record<string, string[]>,
  settings: Settings
): Pick<CheckRun, 'lines' | 'results' | 'warnings' | 'overall'> {
  if (meta.kind === 'sample') {
    const evidenceByFile: Record<string, DocEvidence[]> = {};
    for (const file of files) {
      if (file.state !== 'active') continue;
      if (file.confirmedFields) {
        evidenceByFile[file.attachmentId] = [
          vouchConfirmedDoc(
            file.confirmedFields.fields,
            file.parse?.pageCount ?? 1,
            meta.sampleLines,
            settings
          ),
        ];
        continue;
      }
      if (!file.parse || file.parse.error) continue;
      const pages = pagesByFile[file.attachmentId];
      if (pages !== undefined) {
        evidenceByFile[file.attachmentId] = vouchDocs(
          pages,
          file.parse.scannedPages,
          meta.sampleLines,
          settings
        );
      } else {
        evidenceByFile[file.attachmentId] = [
          {
            pages: [1],
            lineId: null,
            amount: { status: 'unread', foundMinor: null },
            date: { status: 'unread', foundIso: null },
            otherDocNumbers: [],
            readable: false,
          },
        ];
      }
    }
    return runSampleChecks(meta, files, settings, evidenceByFile, pagesByFile);
  }
  if (meta.kind === 'schedule') {
    return runScheduleChecks(meta, files, pagesByFile, settings);
  }
  if (meta.kind === 'document') {
    return runDocumentChecks(meta, files, pagesByFile, settings);
  }
  throw new Error(`Unknown request kind: ${String(meta.kind)}`);
}
