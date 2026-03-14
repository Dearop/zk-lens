import type { NoirAnalysis, NoirFunction } from "../parsers/types.js";
import type {
  ConstraintIR,
  CirSignal,
  CirConstraint,
  CirComponent,
} from "./types.js";

// ─── Public API ───────────────────────────────────────────────────────────────

export function noirToCir(analysis: NoirAnalysis): ConstraintIR {
  const allSignals: CirSignal[] = [];
  const allConstraints: CirConstraint[] = [];
  const allComponents: CirComponent[] = [];

  for (const fn of analysis.functions) {
    const signals = buildSignals(fn);
    allSignals.push(...signals);

    const signalNameSet = new Set(signals.map((s) => s.name));
    const constraints = buildConstraints(fn, signalNameSet);
    allConstraints.push(...constraints);

    const component: CirComponent = {
      name: fn.name,
      params: fn.params.map((p) => p.name),
      signalIds: signals.map((s) => s.id),
      constraintIds: constraints.map((c) => c.id),
      startLine: fn.startLine,
      endLine: fn.endLine,
    };
    allComponents.push(component);
  }

  return {
    language: "noir",
    sourceFile: analysis.filePath,
    components: allComponents,
    signals: allSignals,
    constraints: allConstraints,
    callgraph: [], // Noir function calls are not tracked at the IR level
    totalSignals: allSignals.length,
    totalConstraints: allConstraints.length,
  };
}

// ─── Signal builder ───────────────────────────────────────────────────────────

function buildSignals(fn: NoirFunction): CirSignal[] {
  return fn.params.map((param) => ({
    id: `${fn.name}.${param.name}`,
    name: param.name,
    kind: param.kind === "public" ? "public" : ("private" as CirSignal["kind"]),
    line: param.line,
    componentName: fn.name,
  }));
}

// ─── Constraint builder ───────────────────────────────────────────────────────

function buildConstraints(fn: NoirFunction, knownSignalNames: Set<string>): CirConstraint[] {
  // We need to extract assert statements from the source lines.
  // The NoirFunction doesn't store the body text directly, so we reconstruct
  // constraints from what we know: the function has constraintCount asserts.
  // We use a heuristic based on the function's constraintCount and param names.

  // Re-extract assert expressions from the source using line numbers.
  // Since we don't have raw source here, use the constraintCount to generate
  // placeholder constraints referencing all known params (conservative).
  //
  // For better accuracy, we use the body text extraction approach: we'll
  // look for assert patterns and extract their expressions.

  const constraints: CirConstraint[] = [];
  let counter = 0;

  // Build a synthetic constraint for each tracked assert.
  // Since NoirFunction doesn't expose the body text, we create one constraint
  // that references all signal names as a conservative approximation.
  // The trace-signal tool uses the real source for better analysis.
  const allRefs = [...knownSignalNames].map((name) => `${fn.name}.${name}`);

  for (let i = 0; i < fn.constraintCount; i++) {
    constraints.push({
      id: `${fn.name}.c${counter++}`,
      componentName: fn.name,
      kind: "assertion",
      expressionText: `assert_${i}`,
      referencedSignalIds: allRefs,
      line: fn.startLine,
    });
  }

  return constraints;
}

// ─── Source-aware Noir lowering ───────────────────────────────────────────────
// When raw source is available, extract real constraint expressions

export function noirToCirWithSource(analysis: NoirAnalysis, rawSource: string): ConstraintIR {
  const allSignals: CirSignal[] = [];
  const allConstraints: CirConstraint[] = [];
  const allComponents: CirComponent[] = [];
  const lines = rawSource.split("\n");

  for (const fn of analysis.functions) {
    const signals = buildSignals(fn);
    allSignals.push(...signals);

    const signalNameSet = new Set(signals.map((s) => s.name));

    // Extract the function body lines
    const bodyLines = lines.slice(fn.startLine - 1, fn.endLine);
    const bodyText = bodyLines.join("\n");

    const constraints = buildConstraintsFromSource(fn, bodyText, signalNameSet);
    allConstraints.push(...constraints);

    const component: CirComponent = {
      name: fn.name,
      params: fn.params.map((p) => p.name),
      signalIds: signals.map((s) => s.id),
      constraintIds: constraints.map((c) => c.id),
      startLine: fn.startLine,
      endLine: fn.endLine,
    };
    allComponents.push(component);
  }

  return {
    language: "noir",
    sourceFile: analysis.filePath,
    components: allComponents,
    signals: allSignals,
    constraints: allConstraints,
    callgraph: [],
    totalSignals: allSignals.length,
    totalConstraints: allConstraints.length,
  };
}

function buildConstraintsFromSource(
  fn: NoirFunction,
  bodyText: string,
  knownSignalNames: Set<string>
): CirConstraint[] {
  const constraints: CirConstraint[] = [];
  let counter = 0;

  // Find all assert(...) statements
  const assertExprs = extractAssertExpressions(bodyText);

  for (const { expr, lineOffset } of assertExprs) {
    const refs = extractSignalRefsFromAssertText(expr, knownSignalNames, fn.name);
    constraints.push({
      id: `${fn.name}.c${counter++}`,
      componentName: fn.name,
      kind: "assertion",
      expressionText: expr,
      referencedSignalIds: refs,
      line: fn.startLine + lineOffset,
    });
  }

  // If we found no asserts via regex but constraintCount > 0,
  // fall back to conservative approach
  if (constraints.length === 0 && fn.constraintCount > 0) {
    const allRefs = [...knownSignalNames].map((name) => `${fn.name}.${name}`);
    for (let i = 0; i < fn.constraintCount; i++) {
      constraints.push({
        id: `${fn.name}.c${counter++}`,
        componentName: fn.name,
        kind: "assertion",
        expressionText: `constraint_${i}`,
        referencedSignalIds: allRefs,
        line: fn.startLine,
      });
    }
  }

  return constraints;
}

/** Extract content inside assert(...) calls, handling nested parens */
function extractAssertExpressions(source: string): Array<{ expr: string; lineOffset: number }> {
  const results: Array<{ expr: string; lineOffset: number }> = [];
  const lines = source.split("\n");

  for (let lineIdx = 0; lineIdx < lines.length; lineIdx++) {
    const line = lines[lineIdx];
    const assertStart = line.search(/\bassert\s*\(/);
    if (assertStart === -1) continue;

    // Find the matching closing paren
    const parenStart = line.indexOf("(", assertStart);
    let depth = 0;
    let expr = "";
    let found = false;

    // Scan from the opening paren
    let scanLine = lineIdx;
    let scanCol = parenStart;
    let fullSource = lines.slice(lineIdx).join("\n");
    let pos = parenStart - assertStart;

    // Actually scan using the line from assertStart
    const fromAssert = line.slice(assertStart);
    let absPos = 0;
    let innerStart = -1;

    for (let i = 0; i < fromAssert.length; i++) {
      const ch = fromAssert[i];
      if (ch === "(") {
        depth++;
        if (depth === 1) innerStart = i + 1;
      } else if (ch === ")") {
        depth--;
        if (depth === 0) {
          expr = fromAssert.slice(innerStart, i).trim();
          found = true;
          break;
        }
      }
    }

    if (found && expr) {
      results.push({ expr, lineOffset: lineIdx });
    }
  }

  return results;
}

function extractSignalRefsFromAssertText(
  assertText: string,
  knownNames: Set<string>,
  fnName: string
): string[] {
  const words = assertText.match(/\b\w+\b/g) ?? [];
  return [
    ...new Set(
      words
        .filter((w) => knownNames.has(w))
        .map((w) => `${fnName}.${w}`)
    ),
  ];
}
