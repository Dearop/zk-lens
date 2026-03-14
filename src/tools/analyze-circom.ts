import { parseCircomFile, parseCircomSource } from "../parsers/circom-parser.js";
import type { CircomAnalysis } from "../parsers/types.js";

export interface AnalyzeCircomInput {
  /** Absolute or cwd-relative file path */
  file_path?: string;
  /** Inline source code (used when file_path is not provided) */
  source?: string;
}

export async function analyzeCircom(input: AnalyzeCircomInput): Promise<CircomAnalysis> {
  if (input.file_path) {
    return parseCircomFile(input.file_path);
  }
  if (input.source) {
    return parseCircomSource(input.source);
  }
  throw new Error("Provide either file_path or source");
}

export function formatCircomAnalysis(result: CircomAnalysis): string {
  const lines: string[] = [
    `## Circom Analysis: ${result.filePath}`,
    `**Pragma version:** ${result.pragmaVersion ?? "not specified"}`,
    `**Includes:** ${result.includes.length ? result.includes.join(", ") : "none"}`,
    `**Functions:** ${result.functions.length ? result.functions.join(", ") : "none"}`,
    "",
    `**Templates (${result.templates.length}):**`,
  ];

  for (const t of result.templates) {
    lines.push(`\n### ${t.name}(${t.params.join(", ")})`);
    lines.push(`  Lines: ${t.startLine}–${t.endLine}`);
    lines.push(`  Constraints: **${t.constraintCount}**`);

    const inputs = t.signals.filter((s) => s.visibility === "input");
    const outputs = t.signals.filter((s) => s.visibility === "output");
    const intermediates = t.signals.filter((s) => s.visibility === "intermediate");

    lines.push(`  Signals: ${t.signals.length} total`);
    lines.push(`    • Input:        ${inputs.map((s) => s.name).join(", ") || "none"}`);
    lines.push(`    • Output:       ${outputs.map((s) => s.name).join(", ") || "none"}`);
    lines.push(`    • Intermediate: ${intermediates.map((s) => s.name).join(", ") || "none"}`);

    if (t.componentInstances.length) {
      lines.push(`  Components: ${t.componentInstances.join(", ")}`);
    }
  }

  lines.push(
    "",
    `---`,
    `**Total signals:** ${result.totalSignals}`,
    `**Total constraints:** ${result.totalConstraints}`,
  );

  return lines.join("\n");
}
