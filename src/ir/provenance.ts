import type {
  ConstraintIR,
  CirSignal,
  CirConstraint,
  SignalProvenance,
  TraceSignalResult,
  ProvenanceIssue,
} from "./types.js";

// ─── Public API ───────────────────────────────────────────────────────────────

export function analyzeProvenance(ir: ConstraintIR, signalQuery: string): TraceSignalResult {
  // Find signal by name or id (case-insensitive, partial match)
  const signal = findSignal(ir, signalQuery);

  if (!signal) {
    return {
      language: ir.language,
      sourceFile: ir.sourceFile,
      queriedSignal: signalQuery,
      found: false,
    };
  }

  // Get constraints that reference this signal
  const constrainedBy = ir.constraints.filter((c) =>
    c.referencedSignalIds.includes(signal.id)
  );

  const isConstrained = constrainedBy.length > 0;

  // Build constraint adjacency graph (undirected)
  // Two signals are adjacent if they co-occur in any constraint
  const adjacency = buildConstraintAdjacency(ir);

  // BFS: can signal reach any output/public signal?
  const outputSignalIds = new Set(
    ir.signals
      .filter((s) => s.kind === "output" || s.kind === "public")
      .map((s) => s.id)
  );
  const reachesOutput = bfsReaches(signal.id, outputSignalIds, adjacency);

  // BFS from all inputs: which inputs can reach this signal?
  const inputSignals = ir.signals.filter((s) => s.kind === "input" || s.kind === "private");
  const reachableFromInputs: string[] = [];
  for (const inputSig of inputSignals) {
    if (bfsReaches(inputSig.id, new Set([signal.id]), adjacency)) {
      reachableFromInputs.push(inputSig.id);
    }
  }

  // Build issues
  const issues = buildIssues(signal, isConstrained, reachesOutput, outputSignalIds);

  // Sibling signals in same component
  const siblingSignals = ir.signals.filter(
    (s) => s.componentName === signal.componentName && s.id !== signal.id
  );

  const provenance: SignalProvenance = {
    signal,
    constrainedBy,
    isConstrained,
    reachesOutput,
    reachableFromInputs,
    issues,
  };

  return {
    language: ir.language,
    sourceFile: ir.sourceFile,
    queriedSignal: signalQuery,
    found: true,
    provenance,
    siblingSignals,
  };
}

// ─── Signal finder ────────────────────────────────────────────────────────────

function findSignal(ir: ConstraintIR, query: string): CirSignal | undefined {
  const lower = query.toLowerCase();

  // 1. Exact id match
  const exactId = ir.signals.find((s) => s.id.toLowerCase() === lower);
  if (exactId) return exactId;

  // 2. Exact local name match
  const exactName = ir.signals.find((s) => s.name.toLowerCase() === lower);
  if (exactName) return exactName;

  // 3. Partial id match (query is substring of id)
  const partialId = ir.signals.find((s) => s.id.toLowerCase().includes(lower));
  if (partialId) return partialId;

  // 4. Partial name match
  const partialName = ir.signals.find((s) => s.name.toLowerCase().includes(lower));
  if (partialName) return partialName;

  return undefined;
}

// ─── Graph builder ────────────────────────────────────────────────────────────

function buildConstraintAdjacency(ir: ConstraintIR): Map<string, Set<string>> {
  const adj = new Map<string, Set<string>>();

  // Initialize all signal nodes
  for (const sig of ir.signals) {
    if (!adj.has(sig.id)) adj.set(sig.id, new Set());
  }

  // For each constraint, connect all referenced signals to each other
  for (const constraint of ir.constraints) {
    const refs = constraint.referencedSignalIds;
    for (let i = 0; i < refs.length; i++) {
      for (let j = 0; j < refs.length; j++) {
        if (i !== j) {
          if (!adj.has(refs[i])) adj.set(refs[i], new Set());
          adj.get(refs[i])!.add(refs[j]);
        }
      }
    }
  }

  return adj;
}

// ─── BFS ──────────────────────────────────────────────────────────────────────

function bfsReaches(
  startId: string,
  targets: Set<string>,
  adjacency: Map<string, Set<string>>
): boolean {
  if (targets.has(startId)) return true;

  const visited = new Set<string>();
  const queue: string[] = [startId];
  visited.add(startId);

  while (queue.length > 0) {
    const current = queue.shift()!;
    const neighbors = adjacency.get(current) ?? new Set();

    for (const neighbor of neighbors) {
      if (targets.has(neighbor)) return true;
      if (!visited.has(neighbor)) {
        visited.add(neighbor);
        queue.push(neighbor);
      }
    }
  }

  return false;
}

// ─── Issue generator ──────────────────────────────────────────────────────────

function buildIssues(
  signal: CirSignal,
  isConstrained: boolean,
  reachesOutput: boolean,
  outputSignalIds: Set<string>
): ProvenanceIssue[] {
  const issues: ProvenanceIssue[] = [];

  const isOutput = signal.kind === "output" || signal.kind === "public";

  if (!isConstrained) {
    issues.push({
      severity: "error",
      code: "PR001",
      message: `Signal "${signal.id}" appears in 0 constraints — it is unconstrained and a potential soundness vulnerability.`,
    });
  }

  if (isConstrained && !reachesOutput && !isOutput) {
    issues.push({
      severity: "warning",
      code: "PR002",
      message: `Signal "${signal.id}" has no path to any output/public signal — it may be a dead signal that does not affect the proof.`,
    });
  }

  if (isOutput && !isConstrained) {
    issues.push({
      severity: "error",
      code: "PR003",
      message: `Signal "${signal.id}" is an output/public signal but no inputs can reach it through constraints — it is an isolated output.`,
    });
  }

  if (isConstrained && (reachesOutput || isOutput)) {
    issues.push({
      severity: "info",
      code: "PR004",
      message: `Signal "${signal.id}" is well-constrained and participates in the proof.`,
    });
  }

  return issues;
}
