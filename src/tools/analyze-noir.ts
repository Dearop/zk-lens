import { parseNoirFile, parseNoirSource } from "../parsers/noir-parser.js";
import type { NoirAnalysis } from "../parsers/types.js";

export interface AnalyzeNoirInput {
  file_path?: string;
  source?: string;
}

export async function analyzeNoir(input: AnalyzeNoirInput): Promise<NoirAnalysis> {
  if (input.file_path) {
    return parseNoirFile(input.file_path);
  }
  if (input.source) {
    return parseNoirSource(input.source);
  }
  throw new Error("Provide either file_path or source");
}

export function formatNoirAnalysis(result: NoirAnalysis): string {
  const lines: string[] = [
    `## Noir Analysis: ${result.filePath}`,
    `**Package:** ${result.packageName ?? "unnamed"}`,
    `**Structs:** ${result.structs.length ? result.structs.join(", ") : "none"}`,
    "",
    `**Functions (${result.functions.length}):**`,
  ];

  for (const fn of result.functions) {
    lines.push(`\n### ${fn.isMain ? "main" : fn.name}()`);
    lines.push(`  Lines: ${fn.startLine}–${fn.endLine}`);
    lines.push(`  Constraints (assert/constrain): **${fn.constraintCount}**`);
    lines.push(`  Return type: ${fn.returnType ?? "()"}`)

    if (fn.params.length) {
      lines.push(`  Parameters:`);
      for (const p of fn.params) {
        lines.push(`    • ${p.kind === "public" ? "pub " : ""}${p.name}: ${p.type}`);
      }
    } else {
      lines.push(`  Parameters: none`);
    }
  }

  lines.push("", "---");
  lines.push(`**Total witnesses:** ${result.totalWitnesses}`);
  lines.push(`**Total constraints:** ${result.totalConstraints}`);

  if (result.acir) {
    lines.push("", `**ACIR (compiled):**`);
    lines.push(`  Opcodes:       ${result.acir.opcodeCount}`);
    lines.push(`  Public inputs: ${result.acir.publicInputCount}`);
    lines.push(`  Return values: ${result.acir.returnCount}`);
  } else {
    lines.push("", `_ACIR compilation unavailable — constraint count is a source-level estimate._`);
  }

  return lines.join("\n");
}
