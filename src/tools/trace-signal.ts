import { readFile } from "fs/promises";
import { parseCircomFile, parseCircomSource } from "../parsers/circom-parser.js";
import { parseNoirFile, parseNoirSource } from "../parsers/noir-parser.js";
import { circomToCir } from "../ir/circom-to-cir.js";
import { noirToCirWithSource } from "../ir/noir-to-cir.js";
import { analyzeProvenance } from "../ir/provenance.js";
import type { TraceSignalResult, CirConstraint, CirSignal } from "../ir/types.js";
import type { Language } from "../parsers/types.js";

// ─── Public API ───────────────────────────────────────────────────────────────

export interface TraceSignalInput {
  file_path?: string;
  source?: string;
  language: Language;
  signal_name: string;
}

export async function traceSignal(input: TraceSignalInput): Promise<TraceSignalResult> {
  const { language, signal_name } = input;

  if (language === "circom") {
    let source: string;
    let filePath: string;

    if (input.file_path) {
      source = await readFile(input.file_path, "utf8");
      filePath = input.file_path;
    } else if (input.source) {
      source = input.source;
      filePath = "<inline>";
    } else {
      throw new Error("Provide either file_path or source");
    }

    const analysis = await parseCircomSource(source, filePath);
    const ir = circomToCir(analysis, source);
    return analyzeProvenance(ir, signal_name);
  } else {
    // Noir
    let source: string;
    let filePath: string;

    if (input.file_path) {
      source = await readFile(input.file_path, "utf8");
      filePath = input.file_path;
    } else if (input.source) {
      source = input.source;
      filePath = "<inline>";
    } else {
      throw new Error("Provide either file_path or source");
    }

    const analysis = await parseNoirSource(source, filePath);
    const ir = noirToCirWithSource(analysis, source);
    return analyzeProvenance(ir, signal_name);
  }
}

// ─── Formatter ────────────────────────────────────────────────────────────────

export function formatTraceSignalResult(result: TraceSignalResult): string {
  const lines: string[] = [
    `## Signal Trace: \`${result.queriedSignal}\``,
    `**Source:** ${result.sourceFile}`,
    `**Language:** ${result.language}`,
    "",
  ];

  if (!result.found) {
    lines.push(`Signal \`${result.queriedSignal}\` was not found in this circuit.`);
    return lines.join("\n");
  }

  const { provenance, siblingSignals } = result;
  if (!provenance) return lines.join("\n");

  const { signal, constrainedBy, isConstrained, reachesOutput, reachableFromInputs, issues } =
    provenance;

  // Signal metadata
  lines.push(`### Signal Metadata`);
  lines.push(`| Property | Value |`);
  lines.push(`|---|---|`);
  lines.push(`| ID | \`${signal.id}\` |`);
  lines.push(`| Kind | ${signal.kind} |`);
  lines.push(`| Component | ${signal.componentName} |`);
  lines.push(`| Line | ${signal.line} |`);
  lines.push(`| Constrained | ${isConstrained ? "Yes" : "**No — potential vulnerability**"} |`);
  lines.push(`| Reaches Output | ${reachesOutput || signal.kind === "output" || signal.kind === "public" ? "Yes" : "No"} |`);
  lines.push("");

  // Constraints
  lines.push(`### Constraints Referencing This Signal (${constrainedBy.length})`);
  if (constrainedBy.length === 0) {
    lines.push("_No constraints reference this signal._");
  } else {
    for (const c of constrainedBy) {
      const icon = c.kind === "equality" ? "=" : "≡";
      lines.push(`- **[${c.id}]** \`${c.expressionText}\` _(${c.kind}, line ${c.line})_`);
    }
  }
  lines.push("");

  // Data flow
  lines.push(`### Data Flow`);
  if (reachableFromInputs.length > 0) {
    lines.push(`**Inputs that flow into this signal:**`);
    lines.push(reachableFromInputs.map((id) => `  - \`${id}\``).join("\n"));
  } else {
    lines.push("_No input signals flow into this signal through constraints._");
  }
  lines.push("");

  // Issues
  lines.push(`### Analysis Issues (${issues.length})`);
  for (const issue of issues) {
    const icon = issue.severity === "error" ? "🔴" : issue.severity === "warning" ? "🟡" : "🔵";
    lines.push(`${icon} **[${issue.code}]** ${issue.message}`);
  }
  lines.push("");

  // Sibling signals for context
  if (siblingSignals && siblingSignals.length > 0) {
    lines.push(`### Sibling Signals in \`${signal.componentName}\``);
    const byKind = groupByKind(siblingSignals);
    for (const [kind, sigs] of Object.entries(byKind)) {
      if (sigs.length > 0) {
        lines.push(`**${kind}:** ${sigs.map((s) => s.name).join(", ")}`);
      }
    }
  }

  return lines.join("\n");
}

function groupByKind(signals: CirSignal[]): Record<string, CirSignal[]> {
  const groups: Record<string, CirSignal[]> = {
    input: [],
    output: [],
    intermediate: [],
    public: [],
    private: [],
  };
  for (const sig of signals) {
    groups[sig.kind]?.push(sig);
  }
  // Remove empty groups
  return Object.fromEntries(Object.entries(groups).filter(([, v]) => v.length > 0));
}
