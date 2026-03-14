import { readFile } from "fs/promises";
import { parseCircomFile, parseCircomSource } from "../parsers/circom-parser.js";
import { parseNoirFile, parseNoirSource } from "../parsers/noir-parser.js";
import { circomToCir } from "../ir/circom-to-cir.js";
import { noirToCirWithSource } from "../ir/noir-to-cir.js";
import type {
  CircuitAnalysis,
  CircuitDiff,
  Language,
} from "../parsers/types.js";
import type { ConstraintIR } from "../ir/types.js";

export interface CompareCircuitsInput {
  left: { file_path?: string; source?: string; language: Language };
  right: { file_path?: string; source?: string; language: Language };
}

async function load(input: {
  file_path?: string;
  source?: string;
  language: Language;
}): Promise<{ analysis: CircuitAnalysis; source: string }> {
  if (input.language === "circom") {
    if (input.file_path) {
      const source = await readFile(input.file_path, "utf8");
      const analysis = await parseCircomFile(input.file_path);
      return { analysis, source };
    } else {
      const source = input.source!;
      const analysis = await parseCircomSource(source);
      return { analysis, source };
    }
  } else {
    if (input.file_path) {
      const source = await readFile(input.file_path, "utf8");
      const analysis = await parseNoirFile(input.file_path);
      return { analysis, source };
    } else {
      const source = input.source!;
      const analysis = await parseNoirSource(source);
      return { analysis, source };
    }
  }
}

function toLowerIr(analysis: CircuitAnalysis, source: string): ConstraintIR {
  if (analysis.language === "circom") {
    return circomToCir(analysis, source);
  } else {
    return noirToCirWithSource(analysis, source);
  }
}

function componentNames(analysis: CircuitAnalysis): string[] {
  if (analysis.language === "circom") {
    return analysis.templates.map((t) => t.name);
  } else {
    return analysis.functions.map((f) => f.name);
  }
}

function totalConstraints(analysis: CircuitAnalysis): number {
  return analysis.totalConstraints;
}

function totalSignals(analysis: CircuitAnalysis): number {
  if (analysis.language === "circom") return analysis.totalSignals;
  return analysis.totalWitnesses;
}

export async function compareCircuits(input: CompareCircuitsInput): Promise<CircuitDiff> {
  const [leftLoaded, rightLoaded] = await Promise.all([
    load(input.left),
    load(input.right),
  ]);

  const left = leftLoaded.analysis;
  const right = rightLoaded.analysis;

  // Lower both to CIR for signal-level diff
  const leftIr = toLowerIr(left, leftLoaded.source);
  const rightIr = toLowerIr(right, rightLoaded.source);

  const leftComponents = new Set(componentNames(left));
  const rightComponents = new Set(componentNames(right));

  const added = [...rightComponents].filter((c) => !leftComponents.has(c));
  const removed = [...leftComponents].filter((c) => !rightComponents.has(c));
  const common = [...leftComponents].filter((c) => rightComponents.has(c));

  const leftConstraintCount = totalConstraints(left);
  const rightConstraintCount = totalConstraints(right);
  const constraintDelta = rightConstraintCount - leftConstraintCount;

  const leftSignalCount = totalSignals(left);
  const rightSignalCount = totalSignals(right);
  const signalDelta = rightSignalCount - leftSignalCount;

  // Signal-level diff using CIR
  const leftSignalNames = new Set(leftIr.signals.map((s) => s.name));
  const rightSignalNames = new Set(rightIr.signals.map((s) => s.name));

  const signalsOnlyInLeft = [...leftSignalNames].filter((n) => !rightSignalNames.has(n));
  const signalsOnlyInRight = [...rightSignalNames].filter((n) => !leftSignalNames.has(n));

  const summaryParts: string[] = [];

  if (constraintDelta === 0) {
    summaryParts.push("Same constraint count.");
  } else if (constraintDelta > 0) {
    summaryParts.push(`Right circuit adds ${constraintDelta} constraint(s) — likely more secure.`);
  } else {
    summaryParts.push(`Right circuit removes ${Math.abs(constraintDelta)} constraint(s) — review carefully.`);
  }

  if (added.length) summaryParts.push(`New component(s): ${added.join(", ")}.`);
  if (removed.length) summaryParts.push(`Removed component(s): ${removed.join(", ")}.`);

  if (signalsOnlyInLeft.length) {
    summaryParts.push(`Signals removed from right: ${signalsOnlyInLeft.join(", ")}.`);
  }
  if (signalsOnlyInRight.length) {
    summaryParts.push(`New signals in right: ${signalsOnlyInRight.join(", ")}.`);
  }

  if (input.left.language !== input.right.language) {
    summaryParts.push(
      `Cross-language comparison (${input.left.language} → ${input.right.language}): constraint semantics differ — treat counts as estimates.`
    );
  }

  return {
    leftPath: left.filePath,
    rightPath: right.filePath,
    leftLanguage: left.language,
    rightLanguage: right.language,
    constraintDelta,
    signalDelta,
    leftConstraints: leftConstraintCount,
    rightConstraints: rightConstraintCount,
    leftSignals: leftSignalCount,
    rightSignals: rightSignalCount,
    addedComponents: added,
    removedComponents: removed,
    commonComponents: common,
    signalsOnlyInLeft,
    signalsOnlyInRight,
    summary: summaryParts.join(" "),
  };
}

export function formatCircuitDiff(diff: CircuitDiff): string {
  const sign = (n: number) => (n > 0 ? `+${n}` : `${n}`);
  const lines = [
    `## Circuit Comparison`,
    `**Left:**  \`${diff.leftPath}\` (${diff.leftLanguage})`,
    `**Right:** \`${diff.rightPath}\` (${diff.rightLanguage})`,
    "",
    `| Metric | Left | Right | Delta |`,
    `|---|---|---|---|`,
  ];

  lines.push(
    `| Constraints | ${diff.leftConstraints} | ${diff.rightConstraints} | ${sign(diff.constraintDelta)} |`,
    `| Signals/Witnesses | ${diff.leftSignals} | ${diff.rightSignals} | ${sign(diff.signalDelta)} |`,
  );

  lines.push("", `### Components`);

  if (diff.commonComponents.length) {
    lines.push(`**In both:** ${diff.commonComponents.join(", ")}`);
  }
  if (diff.addedComponents.length) {
    lines.push(`**Added in right:** ${diff.addedComponents.join(", ")}`);
  }
  if (diff.removedComponents.length) {
    lines.push(`**Removed from right:** ${diff.removedComponents.join(", ")}`);
  }

  if (diff.signalsOnlyInLeft.length) {
    lines.push("", `### Signals Only in Left`);
    lines.push(diff.signalsOnlyInLeft.map((s) => `  - ${s}`).join("\n"));
  }

  if (diff.signalsOnlyInRight.length) {
    lines.push("", `### Signals Only in Right`);
    lines.push(diff.signalsOnlyInRight.map((s) => `  - ${s}`).join("\n"));
  }

  lines.push("", `### Summary`, diff.summary);

  return lines.join("\n");
}
