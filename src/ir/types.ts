// ─── Constraint Intermediate Representation (CIR) ───────────────────────────
// A language-agnostic IR that both Circom and Noir lower into.
// This enables cross-language analysis of ZK circuits.

export interface CirSignal {
  /** Globally unique: "ComponentName.signalName" */
  id: string;
  /** Local name within the component */
  name: string;
  kind: "input" | "output" | "intermediate" | "public" | "private";
  line: number;
  componentName: string;
}

export interface CirConstraint {
  /** e.g. "ComponentName.c0", "ComponentName.c1" */
  id: string;
  componentName: string;
  kind: "equality" | "assertion";
  expressionText: string;
  /** Which CirSignal ids appear in this constraint */
  referencedSignalIds: string[];
  line: number;
}

export interface CirCallEdge {
  caller: string;
  callee: string;
  instanceName: string;
}

export interface CirComponent {
  name: string;
  params: string[];
  signalIds: string[];
  constraintIds: string[];
  startLine: number;
  endLine: number;
}

export interface ConstraintIR {
  language: "circom" | "noir";
  sourceFile: string;
  components: CirComponent[];
  /** Use array (not Map) for JSON serializability */
  signals: CirSignal[];
  constraints: CirConstraint[];
  callgraph: CirCallEdge[];
  totalSignals: number;
  totalConstraints: number;
}

// ─── Provenance types ─────────────────────────────────────────────────────────

export interface ProvenanceIssue {
  severity: "error" | "warning" | "info";
  code: string;
  message: string;
}

export interface SignalProvenance {
  signal: CirSignal;
  constrainedBy: CirConstraint[];
  isConstrained: boolean;
  /** BFS reachability: can this signal reach any output/public signal? */
  reachesOutput: boolean;
  /** Which input/public signals can reach this signal through constraints */
  reachableFromInputs: string[];
  issues: ProvenanceIssue[];
}

export interface TraceSignalResult {
  language: "circom" | "noir";
  sourceFile: string;
  queriedSignal: string;
  found: boolean;
  provenance?: SignalProvenance;
  /** All signals in same component for context */
  siblingSignals?: CirSignal[];
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

/** Look up a signal by id from an IR */
export function findSignalById(ir: ConstraintIR, id: string): CirSignal | undefined {
  return ir.signals.find((s) => s.id === id);
}

/** Look up a constraint by id from an IR */
export function findConstraintById(ir: ConstraintIR, id: string): CirConstraint | undefined {
  return ir.constraints.find((c) => c.id === id);
}

/** Look up a component by name from an IR */
export function findComponentByName(ir: ConstraintIR, name: string): CirComponent | undefined {
  return ir.components.find((c) => c.name === name);
}

/** Return all signals for a given component */
export function signalsForComponent(ir: ConstraintIR, componentName: string): CirSignal[] {
  return ir.signals.filter((s) => s.componentName === componentName);
}

/** Return all constraints for a given component */
export function constraintsForComponent(ir: ConstraintIR, componentName: string): CirConstraint[] {
  return ir.constraints.filter((c) => c.componentName === componentName);
}
