import { compareReports, type Comparison } from '../domain/compare.js';
import { isValidId, type Report } from '../domain/schemas.js';
import type { Store } from '../domain/store.js';
import {
  capabilityRows,
  modelVerdict,
  unassignedCells,
  type CapabilityRow,
  type EvalCell,
  type Verdict,
} from '../domain/verdict.js';
import { reportToAgentYaml } from '../domain/report-export.js';
import { computeDataHash } from '../runner/report.js';
import { loadWorkspace } from './shared.js';

export interface ReportListRow {
  report: Report;
  verdict: Verdict;
}

/** Newest first. */
export async function reportList(store: Store): Promise<ReportListRow[]> {
  const ws = await loadWorkspace(store);
  return ws.reports
    .map((report) => ({
      report,
      verdict: modelVerdict(
        capabilityRows({
          report,
          evals: ws.evals,
          capabilities: ws.capabilities,
          ledger: ws.ledger,
        }),
        report,
      ),
    }))
    .sort((a, b) => b.report.startedAt.localeCompare(a.report.startedAt));
}

export interface ReportView {
  report: Report;
  verdict: Verdict;
  rows: CapabilityRow[];
  unassigned: EvalCell[];
  /** The evals or capabilities were edited after this run, so the page may not match what ran. */
  dataChanged: boolean;
  changedEvals: number;
}

export async function reportView(store: Store, runId: string): Promise<ReportView | null> {
  if (!isValidId(runId)) return null;
  const ws = await loadWorkspace(store);
  const report = ws.reports.find((r) => r.runId === runId);
  if (!report) return null;
  const input = { report, evals: ws.evals, capabilities: ws.capabilities, ledger: ws.ledger };
  const rows = capabilityRows(input);
  const unassigned = unassignedCells(input);
  return {
    report,
    verdict: modelVerdict(rows, report),
    rows,
    unassigned,
    dataChanged:
      report.dataHash !== undefined &&
      report.dataHash !== computeDataHash(ws.evals, ws.capabilities),
    changedEvals: [...rows.flatMap((r) => r.cells), ...unassigned].filter((c) => c.changed).length,
  };
}

/** The run as one YAML document for a coding agent, or null for an unknown run. */
export async function reportExport(
  store: Store,
  runId: string,
): Promise<{ filename: string; yaml: string } | null> {
  const view = await reportView(store, runId);
  if (!view) return null;
  const ws = await loadWorkspace(store);
  return {
    filename: `${view.report.runId}.yaml`,
    yaml: reportToAgentYaml({ ...view, evals: ws.evals }),
  };
}

export type CompareViewResult =
  | { ok: true; a: Report; b: Report; comparison: Comparison }
  | { ok: false; error: string; options: Report[] };

export async function compareView(
  store: Store,
  aId: string,
  bId: string,
): Promise<CompareViewResult> {
  const ws = await loadWorkspace(store);
  const options = [...ws.reports].sort((x, y) => y.startedAt.localeCompare(x.startedAt));
  const a = ws.reports.find((r) => r.runId === aId);
  const b = ws.reports.find((r) => r.runId === bId);
  if (!a || !b) return { ok: false, error: 'Pick two runs to compare.', options };
  if (a.runId === b.runId) return { ok: false, error: 'Pick two different runs.', options };
  return {
    ok: true,
    a,
    b,
    comparison: compareReports({
      a,
      b,
      evals: ws.evals,
      capabilities: ws.capabilities,
      ledger: ws.ledger,
    }),
  };
}
