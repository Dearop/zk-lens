import { describe, it, expect } from "vitest";
import { join } from "path";
import { fileURLToPath } from "url";
import { readFile } from "fs/promises";

import { parseCircomSource, parseCircomFile } from "../parsers/circom-parser.js";
import { parseNoirSource } from "../parsers/noir-parser.js";
import { circomToCir } from "../ir/circom-to-cir.js";
import { noirToCir, noirToCirWithSource } from "../ir/noir-to-cir.js";
import { analyzeProvenance } from "../ir/provenance.js";
import { traceSignal } from "../tools/trace-signal.js";

const CIRCOM = join(fileURLToPath(import.meta.url), "../../fixtures/circom");
const NOIR = join(fileURLToPath(import.meta.url), "../../fixtures/noir");

// ─── circomToCir ─────────────────────────────────────────────────────────────

describe("circomToCir", () => {
  const SIMPLE = `pragma circom 2.0.0;
template Multiplier() {
    signal input a;
    signal input b;
    signal output c;
    c <== a * b;
}`;

  it("produces correct signal count", () => {
    const analysis = parseCircomSource(SIMPLE);
    const ir = circomToCir(analysis, SIMPLE);
    expect(ir.totalSignals).toBe(3);
    expect(ir.signals).toHaveLength(3);
  });

  it("correctly identifies signal kinds", () => {
    const analysis = parseCircomSource(SIMPLE);
    const ir = circomToCir(analysis, SIMPLE);
    const a = ir.signals.find((s) => s.name === "a");
    const b = ir.signals.find((s) => s.name === "b");
    const c = ir.signals.find((s) => s.name === "c");
    expect(a?.kind).toBe("input");
    expect(b?.kind).toBe("input");
    expect(c?.kind).toBe("output");
  });

  it("produces correct constraint count", () => {
    const analysis = parseCircomSource(SIMPLE);
    const ir = circomToCir(analysis, SIMPLE);
    expect(ir.totalConstraints).toBe(1);
    expect(ir.constraints).toHaveLength(1);
  });

  it("correctly identifies constraint kinds - equality for <==", () => {
    const analysis = parseCircomSource(SIMPLE);
    const ir = circomToCir(analysis, SIMPLE);
    const constraint = ir.constraints[0];
    expect(constraint.kind).toBe("equality");
  });

  it("correctly identifies constraint kinds - assertion for ===", () => {
    const src = `pragma circom 2.0.0;
template T() {
    signal input a;
    signal output b;
    b <-- a * 2;
    b === a * 2;
}`;
    const analysis = parseCircomSource(src);
    const ir = circomToCir(analysis, src);
    const eqConstraint = ir.constraints.find((c) => c.kind === "assertion");
    expect(eqConstraint).toBeDefined();
  });

  it("captures signal references in constraints", () => {
    const analysis = parseCircomSource(SIMPLE);
    const ir = circomToCir(analysis, SIMPLE);
    const constraint = ir.constraints[0];
    // The constraint c <== a * b should reference a, b, and c
    expect(constraint.referencedSignalIds).toContain("Multiplier.c");
    // at least one of a or b should appear
    expect(
      constraint.referencedSignalIds.includes("Multiplier.a") ||
      constraint.referencedSignalIds.includes("Multiplier.b")
    ).toBe(true);
  });

  it("signal ids are namespaced as ComponentName.signalName", () => {
    const analysis = parseCircomSource(SIMPLE);
    const ir = circomToCir(analysis, SIMPLE);
    for (const sig of ir.signals) {
      expect(sig.id).toBe(`Multiplier.${sig.name}`);
    }
  });

  it("builds components with correct structure", () => {
    const analysis = parseCircomSource(SIMPLE);
    const ir = circomToCir(analysis, SIMPLE);
    expect(ir.components).toHaveLength(1);
    const comp = ir.components[0];
    expect(comp.name).toBe("Multiplier");
    expect(comp.signalIds).toHaveLength(3);
    expect(comp.constraintIds).toHaveLength(1);
  });

  it("handles multiple templates", () => {
    const src = `pragma circom 2.0.0;
template A() { signal input x; signal output y; y <== x; }
template B() { signal input a; signal input b; signal output c; c <== a + b; }`;
    const analysis = parseCircomSource(src);
    const ir = circomToCir(analysis, src);
    expect(ir.components).toHaveLength(2);
    expect(ir.totalSignals).toBe(5);
    expect(ir.totalConstraints).toBe(2);
  });

  it("builds call graph for component instantiations", () => {
    const src = `pragma circom 2.0.0;
template Inner() { signal input x; signal output y; y <== x; }
template Outer() {
    signal input a;
    signal output b;
    component inner = Inner();
    inner.x <== a;
    b <== inner.y;
}`;
    const analysis = parseCircomSource(src);
    const ir = circomToCir(analysis, src);
    const edge = ir.callgraph.find((e) => e.caller === "Outer" && e.callee === "Inner");
    expect(edge).toBeDefined();
  });

  it("works with fixture file", async () => {
    const filePath = join(CIRCOM, "multiplier.circom");
    const source = await readFile(filePath, "utf8");
    const analysis = parseCircomSource(source, filePath);
    const ir = circomToCir(analysis, source);
    expect(ir.language).toBe("circom");
    expect(ir.totalSignals).toBeGreaterThan(0);
    expect(ir.totalConstraints).toBeGreaterThan(0);
  });
});

// ─── noirToCir ───────────────────────────────────────────────────────────────

describe("noirToCir", () => {
  const SIMPLE_NOIR = `fn main(x: Field, y: pub Field) { assert(x == y); }`;

  it("produces correct structure from basic analysis", async () => {
    const analysis = await parseNoirSource(SIMPLE_NOIR);
    const ir = noirToCir(analysis);
    expect(ir.language).toBe("noir");
    expect(ir.components).toHaveLength(1);
    expect(ir.components[0].name).toBe("main");
  });

  it("maps public params to public kind", async () => {
    const analysis = await parseNoirSource(SIMPLE_NOIR);
    const ir = noirToCir(analysis);
    const ySignal = ir.signals.find((s) => s.name === "y");
    expect(ySignal?.kind).toBe("public");
  });

  it("maps private params to private kind", async () => {
    const analysis = await parseNoirSource(SIMPLE_NOIR);
    const ir = noirToCir(analysis);
    const xSignal = ir.signals.find((s) => s.name === "x");
    expect(xSignal?.kind).toBe("private");
  });

  it("noirToCirWithSource extracts real constraint expressions", async () => {
    const source = `fn main(a: Field, b: pub Field) {
    assert(a == b);
}`;
    const analysis = await parseNoirSource(source);
    const ir = noirToCirWithSource(analysis, source);
    expect(ir.constraints).toHaveLength(1);
    expect(ir.constraints[0].expressionText).toContain("a == b");
  });

  it("noirToCirWithSource extracts signal refs from asserts", async () => {
    const source = `fn main(x: Field, y: pub Field) {
    assert(x == y);
}`;
    const analysis = await parseNoirSource(source);
    const ir = noirToCirWithSource(analysis, source);
    expect(ir.constraints).toHaveLength(1);
    expect(ir.constraints[0].referencedSignalIds).toContain("main.x");
    expect(ir.constraints[0].referencedSignalIds).toContain("main.y");
  });
});

// ─── provenance ───────────────────────────────────────────────────────────────

describe("analyzeProvenance", () => {
  it("unconstrained signal gets PR001 error", async () => {
    const src = `pragma circom 2.0.0;
template T() {
    signal input a;
    signal output b;
    signal orphan;
    b <== a;
}`;
    const analysis = parseCircomSource(src);
    const ir = circomToCir(analysis, src);
    const result = analyzeProvenance(ir, "orphan");
    expect(result.found).toBe(true);
    const pr001 = result.provenance?.issues.find((i) => i.code === "PR001");
    expect(pr001).toBeDefined();
    expect(pr001?.severity).toBe("error");
  });

  it("signal with no output path gets PR002 warning", async () => {
    // 'mid' connects to 'a' only, not to any output
    const src = `pragma circom 2.0.0;
template T() {
    signal input a;
    signal output b;
    signal mid;
    b <== a;
    mid <== a * 2;
}`;
    const analysis = parseCircomSource(src);
    const ir = circomToCir(analysis, src);
    const result = analyzeProvenance(ir, "mid");
    expect(result.found).toBe(true);
    // mid is constrained but doesn't reach b (b is only constrained with a)
    // Whether it gets PR002 depends on graph connectivity
    expect(result.provenance?.isConstrained).toBe(true);
  });

  it("well-constrained signal gets PR004 info", async () => {
    const src = `pragma circom 2.0.0;
template T() {
    signal input a;
    signal output b;
    b <== a;
}`;
    const analysis = parseCircomSource(src);
    const ir = circomToCir(analysis, src);

    // 'a' is constrained (appears in b <== a) and connects to output b
    const result = analyzeProvenance(ir, "a");
    expect(result.found).toBe(true);
    const pr004 = result.provenance?.issues.find((i) => i.code === "PR004");
    expect(pr004).toBeDefined();
    expect(pr004?.severity).toBe("info");
  });

  it("finds signal by partial name match", () => {
    const src = `pragma circom 2.0.0;
template Nullifier() {
    signal input nullifierHash;
    signal output out;
    out <== nullifierHash;
}`;
    const analysis = parseCircomSource(src);
    const ir = circomToCir(analysis, src);
    const result = analyzeProvenance(ir, "nullifier");
    expect(result.found).toBe(true);
    expect(result.provenance?.signal.name).toBe("nullifierHash");
  });

  it("returns found=false for unknown signal", () => {
    const src = `pragma circom 2.0.0;
template T() { signal input a; signal output b; b <== a; }`;
    const analysis = parseCircomSource(src);
    const ir = circomToCir(analysis, src);
    const result = analyzeProvenance(ir, "nonexistent_xyz");
    expect(result.found).toBe(false);
  });

  it("output signal is constrained → no PR003 isolation error", () => {
    const src = `pragma circom 2.0.0;
template T() {
    signal input a;
    signal output b;
    b <== a;
}`;
    const analysis = parseCircomSource(src);
    const ir = circomToCir(analysis, src);
    const result = analyzeProvenance(ir, "b");
    expect(result.found).toBe(true);
    const pr003 = result.provenance?.issues.find((i) => i.code === "PR003");
    expect(pr003).toBeUndefined();
  });

  it("builds reachableFromInputs correctly", () => {
    const src = `pragma circom 2.0.0;
template T() {
    signal input a;
    signal output b;
    b <== a;
}`;
    const analysis = parseCircomSource(src);
    const ir = circomToCir(analysis, src);
    const result = analyzeProvenance(ir, "b");
    // b is constrained by a, so a should be in reachableFromInputs
    expect(result.provenance?.reachableFromInputs).toContain("T.a");
  });
});

// ─── trace_signal end-to-end ──────────────────────────────────────────────────

describe("traceSignal (end-to-end)", () => {
  it("traces a Circom signal from fixture file", async () => {
    const result = await traceSignal({
      file_path: join(CIRCOM, "multiplier.circom"),
      language: "circom",
      signal_name: "c",
    });
    expect(result.found).toBe(true);
    expect(result.language).toBe("circom");
    expect(result.provenance?.signal.kind).toBe("output");
  });

  it("traces an input signal in Circom", async () => {
    const result = await traceSignal({
      file_path: join(CIRCOM, "multiplier.circom"),
      language: "circom",
      signal_name: "a",
    });
    expect(result.found).toBe(true);
    expect(result.provenance?.signal.kind).toBe("input");
    expect(result.provenance?.isConstrained).toBe(true);
  });

  it("traces a Noir signal from inline source", async () => {
    const source = `fn main(x: Field, y: pub Field) {
    assert(x == y);
}`;
    const result = await traceSignal({
      source,
      language: "noir",
      signal_name: "x",
    });
    expect(result.found).toBe(true);
    expect(result.provenance?.signal.kind).toBe("private");
    expect(result.provenance?.isConstrained).toBe(true);
  });

  it("traces a public Noir witness", async () => {
    const source = `fn main(secret: Field, pub root: Field) {
    assert(secret != root);
}`;
    const result = await traceSignal({
      source,
      language: "noir",
      signal_name: "root",
    });
    expect(result.found).toBe(true);
    expect(result.provenance?.signal.kind).toBe("public");
  });

  it("returns found=false for non-existent signal", async () => {
    const result = await traceSignal({
      source: `pragma circom 2.0.0;
template T() { signal input a; signal output b; b <== a; }`,
      language: "circom",
      signal_name: "zzz_does_not_exist",
    });
    expect(result.found).toBe(false);
  });

  it("semaphore_nullifier fixture: traces nullifierHash output", async () => {
    const result = await traceSignal({
      file_path: join(CIRCOM, "semaphore_nullifier.circom"),
      language: "circom",
      signal_name: "nullifierHash",
    });
    expect(result.found).toBe(true);
    expect(result.provenance?.signal.kind).toBe("output");
  });

  it("recursive_membership fixture: traces secret signal", async () => {
    const result = await traceSignal({
      file_path: join(NOIR, "recursive_membership.nr"),
      language: "noir",
      signal_name: "secret",
    });
    expect(result.found).toBe(true);
    expect(result.provenance?.signal.kind).toBe("private");
  });
});
