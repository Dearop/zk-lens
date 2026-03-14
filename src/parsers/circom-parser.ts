import { readFile } from "fs/promises";
import { getCircomParser } from "@distributedlab/circom-parser";
import type { CircomAnalysis, CircomTemplate, CircomSignal } from "./types.js";

// ─── Public API ───────────────────────────────────────────────────────────────

export async function parseCircomFile(filePath: string): Promise<CircomAnalysis> {
  const source = await readFile(filePath, "utf8");
  return parseCircomSource(source, filePath);
}

export function parseCircomSource(source: string, filePath = "<inline>"): CircomAnalysis {
  // getCircomParser returns an ANTLR4 parser instance.
  // .circuit() parses the full file and returns the root CircuitContext.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const parser = (getCircomParser as any)(source);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const circuit: any = parser.circuit();

  const pragmaVersion = extractPragmaVersion(circuit);
  const includes = extractIncludes(circuit);
  const templates = extractTemplates(circuit);
  const functions = extractFunctionNames(circuit);

  return {
    language: "circom",
    filePath,
    pragmaVersion,
    templates,
    functions,
    includes,
    totalSignals: templates.reduce((n, t) => n + t.signals.length, 0),
    totalConstraints: templates.reduce((n, t) => n + t.constraintCount, 0),
  };
}

// ─── AST helpers ─────────────────────────────────────────────────────────────

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function findByType(node: any, typeName: string, results: any[] = []): any[] {
  if (!node || typeof node !== "object") return results;
  if (node.constructor?.name === typeName) results.push(node);
  for (const child of node.children ?? []) {
    if (child && typeof child === "object") findByType(child, typeName, results);
  }
  return results;
}

// ─── Pragma ───────────────────────────────────────────────────────────────────

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function extractPragmaVersion(circuit: any): string | null {
  const pragmas = findByType(circuit, "PragmaVersionContext");
  if (!pragmas.length) return null;
  // children: ['pragma', 'circom', '<version>', ';']
  const children: any[] = pragmas[0].children ?? [];
  const versionToken = children.find((c) => c.getText && /^\d/.test(c.getText()));
  return versionToken?.getText() ?? null;
}

// ─── Includes ─────────────────────────────────────────────────────────────────

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function extractIncludes(circuit: any): string[] {
  return findByType(circuit, "IncludeDefinitionContext").map((inc) => {
    // children: ['include', '"path"', ';']
    const str = (inc.children ?? []).find((c: any) => c.getText?.().startsWith('"'));
    return str ? str.getText().replace(/"/g, "") : inc.getText();
  });
}

// ─── Templates ───────────────────────────────────────────────────────────────

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function extractTemplates(circuit: any): CircomTemplate[] {
  return findByType(circuit, "TemplateDefinitionContext").map((tmpl) => {
    const name: string = tmpl.ID().getText();
    const params = extractTemplateParams(tmpl);
    const body = tmpl.body();
    const signals = extractSignals(body);
    const constraintCount = countConstraints(body);
    const componentInstances = extractComponentInstances(body);

    // ANTLR4 token positions
    const startLine: number = tmpl.start?.line ?? 0;
    const endLine: number = tmpl.stop?.line ?? 0;

    return { name, params, signals, constraintCount, componentInstances, startLine, endLine };
  });
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function extractTemplateParams(tmpl: any): string[] {
  const list = tmpl.simpleIdentifierList?.();
  if (!list) return [];
  // Params are Me (terminal) nodes inside SimpleIdentifierListContext.
  // Filter out punctuation tokens (commas) by checking that text is an identifier.
  return (list.children ?? [])
    .filter((c: any) => c.symbol != null && /^\w/.test(c.getText()))
    .map((c: any) => c.getText());
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function extractSignals(body: any): CircomSignal[] {
  return findByType(body, "SignalDeclarationContext").map((sig) => {
    const header = sig.signalHeader();
    // SIGNAL_TYPE token is "input" or "output"; null → intermediate
    const rawType: string = header.SIGNAL_TYPE()?.getText() ?? "intermediate";

    const idList = sig.signalIdentifierList();
    const sigIds = findByType(idList, "SignalIdentifierContext");
    const name = sigIds[0]
      ? findByType(sigIds[0], "IdentifierContext")[0]?.getText() ?? sigIds[0].getText()
      : "<unknown>";

    // Array dimensions: look for ArrayDimensionContext children
    const dims = findByType(sig, "ArrayDimensionContext").map((d: any) => {
      const num = findByType(d, "PNumberContext")[0];
      return num ? parseInt(num.getText(), 10) : 0;
    });

    const line: number = sig.start?.line ?? 0;

    return {
      name,
      visibility: rawType as CircomSignal["visibility"],
      dimensions: dims,
      line,
    };
  });
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function countConstraints(body: any): number {
  // Constraint sources in Circom:
  //   1. SubsLeftAssignmentContext where LEFT_CONSTRAINT() is set  → <== or ==>
  //   2. RStatementEqConstraintContext                              → ===
  const constrainedSubs = findByType(body, "SubsLeftAssignmentContext").filter(
    (s: any) => s.LEFT_CONSTRAINT() != null
  );
  const explicitEq = findByType(body, "RStatementEqConstraintContext");
  return constrainedSubs.length + explicitEq.length;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function extractComponentInstances(body: any): string[] {
  const names = new Set<string>();
  for (const comp of findByType(body, "ComponentDeclarationContext")) {
    // The template being instantiated is the callee of a PCallContext.
    // PCallContext.ID() returns the template name token.
    const pCall = findByType(comp, "PCallContext")[0];
    if (pCall?.ID) names.add(pCall.ID().getText());
  }
  return [...names];
}

// ─── Functions ────────────────────────────────────────────────────────────────

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function extractFunctionNames(circuit: any): string[] {
  return findByType(circuit, "FunctionDefinitionContext").map(
    (f: any) => f.ID?.()?.getText() ?? "<unknown>"
  );
}
