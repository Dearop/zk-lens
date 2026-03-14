import { readFile } from "fs/promises";
import { mkdtemp, writeFile, rm } from "fs/promises";
import { join, dirname, basename } from "path";
import { tmpdir } from "os";
import { existsSync } from "fs";
import type { NoirAnalysis, NoirFunction, NoirWitness, AcirInfo } from "./types.js";

// noir_wasm requires actual files on disk in a Nargo project layout:
//   <project>/Nargo.toml
//   <project>/src/main.nr   (or other .nr files)
//
// compile_program(fileManager) reads from the real filesystem.
// createFileManager(projectRoot) roots all paths to projectRoot.

let _noirWasm: typeof import("@noir-lang/noir_wasm") | null = null;

async function getNoirWasm() {
  if (!_noirWasm) {
    _noirWasm = await import("@noir-lang/noir_wasm");
  }
  return _noirWasm;
}

const DEFAULT_NARGO_TOML = (name: string) =>
  `[package]\nname = "${name}"\ntype = "bin"\nauthors = []\n\n[dependencies]\n`;

// ─── Public API ───────────────────────────────────────────────────────────────

export async function parseNoirFile(filePath: string): Promise<NoirAnalysis> {
  const source = await readFile(filePath, "utf8");

  // Check if this file is already inside a Nargo project
  const namedProject = findNargoProject(dirname(filePath));
  let acir: AcirInfo | undefined;

  if (namedProject) {
    acir = await compileProject(namedProject).catch(() => undefined);
  } else {
    acir = await compileInlineSource(source, basename(filePath, ".nr")).catch(() => undefined);
  }

  return buildAnalysis(source, filePath, acir);
}

export async function parseNoirSource(source: string, filePath = "<inline>"): Promise<NoirAnalysis> {
  const name = filePath === "<inline>" ? "circuit" : basename(filePath, ".nr");
  const acir = await compileInlineSource(source, name).catch(() => undefined);
  return buildAnalysis(source, filePath, acir);
}

// ─── WASM compilation ────────────────────────────────────────────────────────

/** Walk up the directory tree looking for a Nargo.toml */
function findNargoProject(startDir: string): string | null {
  let dir = startDir;
  for (let i = 0; i < 10; i++) {
    if (existsSync(join(dir, "Nargo.toml"))) return dir;
    const parent = dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
  return null;
}

async function compileProject(projectRoot: string): Promise<AcirInfo> {
  const wasm = await getNoirWasm();
  const fm = wasm.createFileManager(projectRoot);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const result = await (wasm as any).compile_program(fm);
  return acirFromResult(result);
}

async function compileInlineSource(source: string, packageName: string): Promise<AcirInfo> {
  const wasm = await getNoirWasm();

  // Create a temp directory with a minimal Nargo project
  const tmpDir = await mkdtemp(join(tmpdir(), "circuit-mcp-"));
  try {
    await writeFile(join(tmpDir, "Nargo.toml"), DEFAULT_NARGO_TOML(packageName), "utf8");
    const srcDir = join(tmpDir, "src");
    const { mkdir } = await import("fs/promises");
    await mkdir(srcDir, { recursive: true });
    await writeFile(join(srcDir, "main.nr"), source, "utf8");

    const fm = wasm.createFileManager(tmpDir);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const result = await (wasm as any).compile_program(fm);
    return acirFromResult(result);
  } finally {
    await rm(tmpDir, { recursive: true, force: true });
  }
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function acirFromResult(result: any): AcirInfo {
  // compile_program returns: { program: { noir_version, hash, abi, bytecode, ... }, warnings }
  const prog = result?.program;
  if (!prog) throw new Error("compile_program returned no program");

  const abi = prog.abi ?? {};
  const params: Array<{ name: string; visibility: string }> = abi.parameters ?? [];

  const publicInputCount = params.filter((p) => p.visibility === "public").length;
  const returnCount = abi.return_type != null ? 1 : 0;

  // bytecode is a base64-encoded ACIR serialization.
  // We use its decoded byte length as a rough proxy for circuit complexity
  // since full ACIR decoding would require a separate library.
  const bytecode: string = prog.bytecode ?? "";
  const byteLength = bytecode ? Math.floor((bytecode.length * 3) / 4) : 0;

  return {
    opcodeCount: byteLength, // proxy — see note in AcirInfo type
    publicInputCount,
    returnCount,
    raw: { noir_version: prog.noir_version, abi, byteLength },
  };
}

// ─── Analysis builder ────────────────────────────────────────────────────────

function buildAnalysis(source: string, filePath: string, acir: AcirInfo | undefined): NoirAnalysis {
  const functions = extractFunctions(source);
  const structs = extractStructNames(source);

  // If ACIR compiled successfully, enrich witnesses with abi data
  const enrichedFunctions = acir
    ? enrichFromAbi(functions, acir)
    : functions;

  return {
    language: "noir",
    filePath,
    packageName: extractPackageName(source),
    functions: enrichedFunctions,
    structs,
    totalWitnesses: enrichedFunctions.reduce((n, f) => n + f.params.length, 0),
    totalConstraints: acir
      ? acir.opcodeCount
      : enrichedFunctions.reduce((n, f) => n + f.constraintCount, 0),
    acir,
  };
}

// Merge abi.parameters visibility into the source-extracted params
function enrichFromAbi(functions: NoirFunction[], acir: AcirInfo): NoirFunction[] {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const abiParams: Array<{ name: string; visibility: string }> = (acir.raw as any)?.abi?.parameters ?? [];
  const visMap = new Map(abiParams.map((p) => [p.name, p.visibility]));

  return functions.map((fn) => ({
    ...fn,
    params: fn.params.map((p) => ({
      ...p,
      kind: (visMap.get(p.name) === "public" ? "public" : "private") as NoirWitness["kind"],
    })),
  }));
}

// ─── Source-level analysis ───────────────────────────────────────────────────
// Used when WASM compilation is unavailable or fails.

function extractFunctions(source: string): NoirFunction[] {
  const functions: NoirFunction[] = [];
  const lines = source.split("\n");

  // Match: [pub] fn name[<generics>](params) [-> ReturnType] {
  const fnHeader =
    /^(?:pub\s+)?(?:unconstrained\s+)?fn\s+(\w+)\s*(?:<[^>]*>)?\s*\(([^)]*)\)\s*(?:->\s*([\w\[\]:,<>\s]+?))?\s*\{/;

  let depth = 0;
  let current: Partial<NoirFunction> | null = null;
  let bodyLines: string[] = [];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];

    if (!current) {
      const m = fnHeader.exec(line.trim());
      if (m) {
        current = {
          name: m[1],
          isMain: m[1] === "main",
          params: parseNoirParams(m[2] ?? ""),
          returnType: m[3]?.trim() ?? null,
          startLine: i + 1,
        };
        depth = (line.match(/\{/g) ?? []).length - (line.match(/\}/g) ?? []).length;
        bodyLines = [line];

        // Single-line function: { ... } on the same line as the signature
        if (depth <= 0) {
          current.endLine = i + 1;
          current.constraintCount = countNoirConstraints(line);
          functions.push(current as NoirFunction);
          current = null;
          bodyLines = [];
        }
      }
    } else {
      depth += (line.match(/\{/g) ?? []).length - (line.match(/\}/g) ?? []).length;
      bodyLines.push(line);
      if (depth <= 0) {
        current.endLine = i + 1;
        current.constraintCount = countNoirConstraints(bodyLines.join("\n"));
        functions.push(current as NoirFunction);
        current = null;
        bodyLines = [];
      }
    }
  }

  return functions;
}

function parseNoirParams(paramStr: string): NoirWitness[] {
  if (!paramStr.trim()) return [];
  return paramStr
    .split(",")
    .map((p) => p.trim())
    .filter(Boolean)
    .map((p) => {
      // Noir supports two pub placement forms:
      //   pub name: Type     (pub before name)
      //   name: pub Type     (pub before type)
      const pubBeforeName = /^pub\s+(\w+)\s*:\s*(.+)$/.exec(p);
      const pubBeforeType = /^(\w+)\s*:\s*pub\s+(.+)$/.exec(p);
      const priv = /^(\w+)\s*:\s*(.+)$/.exec(p);
      if (pubBeforeName) return { name: pubBeforeName[1], type: pubBeforeName[2].trim(), kind: "public" as const, line: 0 };
      if (pubBeforeType) return { name: pubBeforeType[1], type: pubBeforeType[2].trim(), kind: "public" as const, line: 0 };
      if (priv) return { name: priv[1], type: priv[2].trim(), kind: "private" as const, line: 0 };
      return { name: p, type: "unknown", kind: "private" as const, line: 0 };
    });
}

function countNoirConstraints(body: string): number {
  // assert(...) and constrain are constraint forms; unconstrained fn bodies don't count
  const assertMatches = body.match(/\bassert\s*\(/g) ?? [];
  const constrainMatches = body.match(/\bconstrain\b/g) ?? [];
  return assertMatches.length + constrainMatches.length;
}

function extractStructNames(source: string): string[] {
  return [...source.matchAll(/^\s*struct\s+(\w+)/gm)].map((m) => m[1]);
}

function extractPackageName(source: string): string | null {
  const m = /^mod\s+(\w+)/m.exec(source);
  return m ? m[1].trim() : null;
}
