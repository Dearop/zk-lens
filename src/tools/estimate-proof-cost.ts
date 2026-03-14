import { parseCircomFile, parseCircomSource } from "../parsers/circom-parser.js";
import { parseNoirFile, parseNoirSource } from "../parsers/noir-parser.js";
import type { Language, ProofCostEstimate } from "../parsers/types.js";

export interface EstimateProofCostInput {
  file_path?: string;
  source?: string;
  language: Language;
}

// Rough empirical constants (2024 hardware, single core, no GPU):
// Groth16 proving:  ~1ms per 10k constraints
// PLONK proving:    ~1ms per  3k constraints  (larger constant factor, better UX)
// Groth16 verify:   ~1ms flat (constant time O(1) pairings)
// PLONK verify:     ~2–5ms   (depends on polycommit scheme)
const GROTH16_MS_PER_CONSTRAINT = 1 / 10_000;
const PLONK_MS_PER_CONSTRAINT = 1 / 3_000;

export async function estimateProofCost(
  input: EstimateProofCostInput
): Promise<ProofCostEstimate> {
  let constraintCount: number;
  let language: Language;
  let filePath: string;
  const notes: string[] = [];

  if (input.language === "circom") {
    const analysis = input.file_path
      ? await parseCircomFile(input.file_path)
      : await parseCircomSource(input.source!);
    constraintCount = analysis.totalConstraints;
    language = "circom";
    filePath = analysis.filePath;
    notes.push("Circom compiles to R1CS → constraint count maps directly to Groth16/PLONK gate count.");
  } else {
    const analysis = input.file_path
      ? await parseNoirFile(input.file_path)
      : await parseNoirSource(input.source!);
    constraintCount = analysis.totalConstraints;
    language = "noir";
    filePath = analysis.filePath;
    if (analysis.acir) {
      notes.push(`ACIR opcode count: ${analysis.acir.opcodeCount} (used as constraint proxy).`);
    } else {
      notes.push("ACIR unavailable — using source-level assert count as constraint estimate. May undercount.");
    }
    notes.push("Noir targets UltraPlonk/Barretenberg by default; Groth16 requires a separate backend.");
  }

  if (constraintCount === 0) {
    notes.push("⚠ 0 constraints detected — circuit may be empty or analysis failed.");
  }

  const grothProvingMs = constraintCount * GROTH16_MS_PER_CONSTRAINT * 1000;
  const plonkProvingMs = constraintCount * PLONK_MS_PER_CONSTRAINT * 1000;

  const fmtTime = (ms: number): string => {
    if (ms < 1) return "<1ms";
    if (ms < 1000) return `~${ms.toFixed(0)}ms`;
    return `~${(ms / 1000).toFixed(1)}s`;
  };

  // Size-based notes
  if (constraintCount > 1_000_000) {
    notes.push("Circuit is large (>1M constraints) — consider splitting or using recursion.");
  } else if (constraintCount > 100_000) {
    notes.push("Circuit is medium-sized — GPU proving recommended above 100k constraints.");
  } else {
    notes.push("Circuit is small — CPU proving should be comfortable.");
  }

  notes.push("All estimates assume single-core CPU, ~3GHz, 2024 hardware. GPU can be 10–100× faster.");

  return {
    language,
    filePath,
    constraintCount,
    estimatedProvingTimeSec: {
      groth16: fmtTime(grothProvingMs),
      plonk: fmtTime(plonkProvingMs),
    },
    estimatedVerifyingTimeMsec: {
      groth16: "<5ms",
      plonk: "<10ms",
    },
    notes,
  };
}

export function formatProofCostEstimate(estimate: ProofCostEstimate): string {
  return [
    `## Proof Cost Estimate: ${estimate.filePath}`,
    `**Language:** ${estimate.language}`,
    `**Constraint count:** ${estimate.constraintCount.toLocaleString()}`,
    "",
    `### Proving time (CPU, single-core)`,
    `| Backend | Proving | Verifying |`,
    `|---|---|---|`,
    `| Groth16 | ${estimate.estimatedProvingTimeSec.groth16} | ${estimate.estimatedVerifyingTimeMsec.groth16} |`,
    `| PLONK   | ${estimate.estimatedProvingTimeSec.plonk} | ${estimate.estimatedVerifyingTimeMsec.plonk} |`,
    "",
    `### Notes`,
    ...estimate.notes.map((n) => `- ${n}`),
  ].join("\n");
}
