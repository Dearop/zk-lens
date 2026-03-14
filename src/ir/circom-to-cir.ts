import { getCircomParser } from "@distributedlab/circom-parser";
import type { CircomAnalysis } from "../parsers/types.js";
import type {
  ConstraintIR,
  CirSignal,
  CirConstraint,
  CirComponent,
  CirCallEdge,
} from "./types.js";

// ─── Public API ───────────────────────────────────────────────────────────────

export function circomToCir(analysis: CircomAnalysis, rawSource: string): ConstraintIR {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const parser = (getCircomParser as any)(rawSource);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const circuit: any = parser.circuit();

  const allSignals: CirSignal[] = [];
  const allConstraints: CirConstraint[] = [];
  const allComponents: CirComponent[] = [];
  const callgraph: CirCallEdge[] = [];

  // Process each template
  const templateNodes = findByType(circuit, "TemplateDefinitionContext");
  for (const tmplNode of templateNodes) {
    const tmplName: string = tmplNode.ID().getText();
    const matchingTemplate = analysis.templates.find((t) => t.name === tmplName);
    if (!matchingTemplate) continue;

    const body = tmplNode.body();

    // Build signals for this template
    const signals = buildSignals(tmplName, matchingTemplate.signals, body);
    allSignals.push(...signals);

    const signalNameSet = new Set(signals.map((s) => s.name));

    // Build constraints for this template
    const constraints = buildConstraints(tmplName, body, signalNameSet);
    allConstraints.push(...constraints);

    // Build call edges (component instantiations)
    const edges = buildCallEdges(tmplName, body);
    callgraph.push(...edges);

    // Build CirComponent
    const component: CirComponent = {
      name: tmplName,
      params: matchingTemplate.params,
      signalIds: signals.map((s) => s.id),
      constraintIds: constraints.map((c) => c.id),
      startLine: matchingTemplate.startLine,
      endLine: matchingTemplate.endLine,
    };
    allComponents.push(component);
  }

  return {
    language: "circom",
    sourceFile: analysis.filePath,
    components: allComponents,
    signals: allSignals,
    constraints: allConstraints,
    callgraph,
    totalSignals: allSignals.length,
    totalConstraints: allConstraints.length,
  };
}

// ─── Signal builder ───────────────────────────────────────────────────────────

function buildSignals(
  componentName: string,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  templateSignals: any[],
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  _body: any
): CirSignal[] {
  return templateSignals.map((sig) => {
    let kind: CirSignal["kind"];
    if (sig.visibility === "input") kind = "input";
    else if (sig.visibility === "output") kind = "output";
    else kind = "intermediate";

    return {
      id: `${componentName}.${sig.name}`,
      name: sig.name,
      kind,
      line: sig.line,
      componentName,
    };
  });
}

// ─── Constraint builder ───────────────────────────────────────────────────────

function buildConstraints(
  componentName: string,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  body: any,
  knownSignalNames: Set<string>
): CirConstraint[] {
  const constraints: CirConstraint[] = [];
  let counter = 0;

  // SubsLeftAssignmentContext where LEFT_CONSTRAINT() != null → <== or ==>
  const subsNodes = findByType(body, "SubsLeftAssignmentContext").filter(
    (n: any) => n.LEFT_CONSTRAINT() != null
  );
  for (const node of subsNodes) {
    const exprText = node.getText();
    const refs = extractSignalRefs(node, knownSignalNames, componentName);
    const line: number = node.start?.line ?? 0;
    constraints.push({
      id: `${componentName}.c${counter++}`,
      componentName,
      kind: "equality",
      expressionText: exprText,
      referencedSignalIds: refs,
      line,
    });
  }

  // RStatementEqConstraintContext → ===
  const eqNodes = findByType(body, "RStatementEqConstraintContext");
  for (const node of eqNodes) {
    const exprText = node.getText();
    const refs = extractSignalRefs(node, knownSignalNames, componentName);
    const line: number = node.start?.line ?? 0;
    constraints.push({
      id: `${componentName}.c${counter++}`,
      componentName,
      kind: "assertion",
      expressionText: exprText,
      referencedSignalIds: refs,
      line,
    });
  }

  return constraints;
}

// ─── Call edge builder ────────────────────────────────────────────────────────

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function buildCallEdges(callerName: string, body: any): CirCallEdge[] {
  const edges: CirCallEdge[] = [];

  const compDecls = findByType(body, "ComponentDeclarationContext");
  for (const decl of compDecls) {
    // The callee template name comes from PCallContext.ID()
    const pCall = findByType(decl, "PCallContext")[0];
    if (!pCall?.ID) continue;
    const callee: string = pCall.ID().getText();

    // The instance name comes from a VarIdentifierContext or IdentifierContext
    // at the top level of the declaration (before the = sign)
    const identifiers = findByType(decl, "IdentifierContext");
    // The first identifier in the declaration is the instance variable name
    const instanceName: string = identifiers[0]?.getText() ?? callee;

    edges.push({ caller: callerName, callee, instanceName });
  }

  return edges;
}

// ─── Signal reference extractor ───────────────────────────────────────────────

function extractSignalRefs(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  constraintNode: any,
  knownSignalNames: Set<string>,
  componentName: string
): string[] {
  // In constraint expressions, identifiers appear as IdentifierStatementContext nodes
  // (not IdentifierContext, which is used for signal declarations).
  // We collect from both to be safe.
  const ids = [
    ...findByType(constraintNode, "IdentifierStatementContext"),
    ...findByType(constraintNode, "IdentifierContext"),
  ];
  return [
    ...new Set(
      ids
        .map((id: any) => id.getText() as string)
        .filter((name: string) => knownSignalNames.has(name))
        .map((name: string) => `${componentName}.${name}`)
    ),
  ];
}

// ─── AST walker ───────────────────────────────────────────────────────────────

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function findByType(node: any, typeName: string, results: any[] = []): any[] {
  if (!node || typeof node !== "object") return results;
  if (node.constructor?.name === typeName) results.push(node);
  for (const child of node.children ?? []) {
    if (child && typeof child === "object") findByType(child, typeName, results);
  }
  return results;
}
