// ─── Shared domain types ────────────────────────────────────────────────────
// Both Circom and Noir analysis results conform to these interfaces so that
// compare_circuits can work across languages.

export type Language = "circom" | "noir";

export type SignalVisibility = "input" | "output" | "intermediate";
export type WitnessKind = "public" | "private";

// ─── Circom ─────────────────────────────────────────────────────────────────

export interface CircomSignal {
  name: string;
  visibility: SignalVisibility;
  /** Array dimensions, e.g. [3, 4] for signal[3][4] */
  dimensions: number[];
  /** Line in source where this signal is declared */
  line: number;
}

export interface CircomTemplate {
  name: string;
  params: string[];
  signals: CircomSignal[];
  /** Number of constraint expressions found in the body */
  constraintCount: number;
  /** Names of other templates instantiated inside */
  componentInstances: string[];
  startLine: number;
  endLine: number;
}

export interface CircomAnalysis {
  language: "circom";
  filePath: string;
  pragmaVersion: string | null;
  templates: CircomTemplate[];
  /** Top-level functions (not templates) */
  functions: string[];
  includes: string[];
  totalSignals: number;
  totalConstraints: number;
}

// ─── Noir ────────────────────────────────────────────────────────────────────

export interface NoirWitness {
  name: string;
  type: string;
  kind: WitnessKind;
  line: number;
}

export interface NoirFunction {
  name: string;
  isMain: boolean;
  params: NoirWitness[];
  returnType: string | null;
  /** Constraint expressions (assert, constrain) found in body */
  constraintCount: number;
  startLine: number;
  endLine: number;
}

export interface NoirAnalysis {
  language: "noir";
  filePath: string;
  packageName: string | null;
  functions: NoirFunction[];
  structs: string[];
  totalWitnesses: number;
  totalConstraints: number;
  /** Populated when compiled via noir_wasm */
  acir?: AcirInfo;
}

export interface AcirInfo {
  opcodeCount: number;
  publicInputCount: number;
  returnCount: number;
  /** Raw ACIR JSON for further inspection */
  raw: unknown;
}

// ─── Unified surface ─────────────────────────────────────────────────────────

export type CircuitAnalysis = CircomAnalysis | NoirAnalysis;

export interface ConstraintIssue {
  severity: "error" | "warning" | "info";
  code: string;
  message: string;
  location?: { line: number; name: string };
}

export interface UnderconstrainedReport {
  language: Language;
  filePath: string;
  issues: ConstraintIssue[];
  /** Signals/witnesses that appear in 0 constraints */
  unconstrainedSignals: string[];
  /** Signals that are output but never assigned via === */
  unsatisfiedOutputs: string[];
}

export interface ProofCostEstimate {
  language: Language;
  filePath: string;
  constraintCount: number;
  /** Rough log2(constraints) → bits of security for the prover */
  estimatedProvingTimeSec: { plonk: string; groth16: string };
  estimatedVerifyingTimeMsec: { plonk: string; groth16: string };
  notes: string[];
}

export interface CircuitDiff {
  leftPath: string;
  rightPath: string;
  leftLanguage: Language;
  rightLanguage: Language;
  constraintDelta: number;
  signalDelta: number;
  leftConstraints: number;
  rightConstraints: number;
  leftSignals: number;
  rightSignals: number;
  addedComponents: string[];
  removedComponents: string[];
  commonComponents: string[];
  /** Signals (by local name) only in the left circuit */
  signalsOnlyInLeft: string[];
  /** Signals (by local name) only in the right circuit */
  signalsOnlyInRight: string[];
  summary: string;
}
