import { parseCircomFile, parseCircomSource } from "../parsers/circom-parser.js";
import { parseNoirFile, parseNoirSource } from "../parsers/noir-parser.js";
import type {
  Language,
  UnderconstrainedReport,
  ConstraintIssue,
  CircomAnalysis,
  NoirAnalysis,
} from "../parsers/types.js";

export interface CheckUnderconstrainedInput {
  file_path?: string;
  source?: string;
  language: Language;
}

export async function checkUnderconstrained(
  input: CheckUnderconstrainedInput
): Promise<UnderconstrainedReport> {
  if (input.language === "circom") {
    const analysis = input.file_path
      ? await parseCircomFile(input.file_path)
      : await parseCircomSource(input.source!);
    return analyzeCircomConstraints(analysis);
  } else {
    const analysis = input.file_path
      ? await parseNoirFile(input.file_path)
      : await parseNoirSource(input.source!);
    return analyzeNoirConstraints(analysis);
  }
}

function analyzeCircomConstraints(analysis: CircomAnalysis): UnderconstrainedReport {
  const issues: ConstraintIssue[] = [];
  const unconstrainedSignals: string[] = [];
  const unsatisfiedOutputs: string[] = [];

  for (const template of analysis.templates) {
    // Heuristic: a template with inputs but 0 constraints is always wrong.
    if (template.constraintCount === 0 && template.signals.length > 0) {
      issues.push({
        severity: "error",
        code: "CC001",
        message: `Template "${template.name}" has ${template.signals.length} signal(s) but 0 constraints — all signals are unconstrained.`,
        location: { line: template.startLine, name: template.name },
      });
      unconstrainedSignals.push(
        ...template.signals.map((s) => `${template.name}.${s.name}`)
      );
    }

    // Outputs must appear in at least one constraint.
    // With a real constraint graph we'd trace data flow; here we flag outputs
    // in templates where constraint count < output count (can't satisfy all).
    const outputSignals = template.signals.filter((s) => s.visibility === "output");
    if (outputSignals.length > 0 && template.constraintCount < outputSignals.length) {
      for (const out of outputSignals) {
        issues.push({
          severity: "warning",
          code: "CC002",
          message: `Output signal "${out.name}" in template "${template.name}" may not be fully constrained (${template.constraintCount} constraints for ${outputSignals.length} output(s)).`,
          location: { line: out.line, name: `${template.name}.${out.name}` },
        });
        unsatisfiedOutputs.push(`${template.name}.${out.name}`);
      }
    }

    // Intermediate signals with no constraints are suspicious.
    const intermediates = template.signals.filter((s) => s.visibility === "intermediate");
    for (const sig of intermediates) {
      // We can only flag this at analysis level; true detection needs a full
      // constraint graph. Mark as info for human review.
      if (template.constraintCount === 0) {
        unconstrainedSignals.push(`${template.name}.${sig.name}`);
      }
    }

    // No inputs at all is unusual and worth noting.
    const inputs = template.signals.filter((s) => s.visibility === "input");
    if (inputs.length === 0 && template.signals.length > 0) {
      issues.push({
        severity: "info",
        code: "CC003",
        message: `Template "${template.name}" has no input signals — it produces outputs from template parameters only.`,
        location: { line: template.startLine, name: template.name },
      });
    }
  }

  if (issues.length === 0) {
    issues.push({
      severity: "info",
      code: "CC000",
      message: "No obvious underconstrained patterns detected. Manual review recommended for complex templates.",
    });
  }

  return {
    language: "circom",
    filePath: analysis.filePath,
    issues,
    unconstrainedSignals: [...new Set(unconstrainedSignals)],
    unsatisfiedOutputs: [...new Set(unsatisfiedOutputs)],
  };
}

function analyzeNoirConstraints(analysis: NoirAnalysis): UnderconstrainedReport {
  const issues: ConstraintIssue[] = [];
  const unconstrainedSignals: string[] = [];
  const unsatisfiedOutputs: string[] = [];

  for (const fn of analysis.functions) {
    if (fn.params.length > 0 && fn.constraintCount === 0) {
      issues.push({
        severity: "error",
        code: "NC001",
        message: `Function "${fn.name}" has ${fn.params.length} parameter(s) but 0 assert/constrain statements — witnesses are unconstrained.`,
        location: { line: fn.startLine, name: fn.name },
      });
      unconstrainedSignals.push(...fn.params.map((p) => `${fn.name}.${p.name}`));
    }

    // Private inputs with no constraints are the most dangerous pattern in Noir.
    const privateParams = fn.params.filter((p) => p.kind === "private");
    if (privateParams.length > 0 && fn.constraintCount < privateParams.length) {
      issues.push({
        severity: "warning",
        code: "NC002",
        message: `Function "${fn.name}" has ${privateParams.length} private witness(es) but only ${fn.constraintCount} constraint(s) — some may be unconstrained.`,
        location: { line: fn.startLine, name: fn.name },
      });
    }

    // If ACIR is available, cross-check opcode count vs source-level assertions.
    if (analysis.acir && fn.isMain && analysis.acir.opcodeCount === 0 && fn.params.length > 0) {
      issues.push({
        severity: "error",
        code: "NC003",
        message: `ACIR compilation produced 0 opcodes despite ${fn.params.length} witness(es) — circuit has no constraints at the IR level.`,
        location: { line: fn.startLine, name: fn.name },
      });
    }
  }

  if (issues.length === 0) {
    issues.push({
      severity: "info",
      code: "NC000",
      message: "No obvious underconstrained patterns detected.",
    });
  }

  return {
    language: "noir",
    filePath: analysis.filePath,
    issues,
    unconstrainedSignals: [...new Set(unconstrainedSignals)],
    unsatisfiedOutputs,
  };
}

export function formatUnderconstrainedReport(report: UnderconstrainedReport): string {
  const lines = [
    `## Underconstrained Check: ${report.filePath}`,
    `**Language:** ${report.language}`,
    "",
    `### Issues (${report.issues.length})`,
  ];

  const bySeverity = ["error", "warning", "info"] as const;
  for (const sev of bySeverity) {
    const group = report.issues.filter((i) => i.severity === sev);
    if (!group.length) continue;
    const icon = sev === "error" ? "🔴" : sev === "warning" ? "🟡" : "🔵";
    for (const issue of group) {
      const loc = issue.location ? ` _(line ${issue.location.line})_` : "";
      lines.push(`${icon} **[${issue.code}]** ${issue.message}${loc}`);
    }
  }

  if (report.unconstrainedSignals.length) {
    lines.push("", `**Unconstrained signals/witnesses:**`);
    lines.push(report.unconstrainedSignals.map((s) => `  • ${s}`).join("\n"));
  }

  if (report.unsatisfiedOutputs.length) {
    lines.push("", `**Potentially unsatisfied outputs:**`);
    lines.push(report.unsatisfiedOutputs.map((s) => `  • ${s}`).join("\n"));
  }

  return lines.join("\n");
}
