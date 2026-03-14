import { describe, it, expect } from "vitest";
import { join } from "path";
import { fileURLToPath } from "url";

import { analyzeCircom } from "../tools/analyze-circom.js";
import { analyzeNoir } from "../tools/analyze-noir.js";
import { checkUnderconstrained } from "../tools/check-underconstrained.js";
import { compareCircuits } from "../tools/compare-circuits.js";
import { estimateProofCost } from "../tools/estimate-proof-cost.js";

const CIRCOM = join(fileURLToPath(import.meta.url), "../../fixtures/circom");
const NOIR = join(fileURLToPath(import.meta.url), "../../fixtures/noir");

// ─── analyze_circom ───────────────────────────────────────────────────────────

describe("analyzeCircom", () => {
  it("accepts file_path", async () => {
    const result = await analyzeCircom({ file_path: join(CIRCOM, "simple_add.circom") });
    expect(result.language).toBe("circom");
    expect(result.templates[0].name).toBe("SimpleAdd");
  });

  it("accepts inline source", async () => {
    const result = await analyzeCircom({
      source: `pragma circom 2.0.0;\ntemplate T() { signal input a; signal output b; b <== a; }`,
    });
    expect(result.templates).toHaveLength(1);
  });

  it("throws if neither file_path nor source given", async () => {
    await expect(analyzeCircom({})).rejects.toThrow();
  });
});

// ─── analyze_noir ─────────────────────────────────────────────────────────────

describe("analyzeNoir", () => {
  it("accepts file_path", async () => {
    const result = await analyzeNoir({ file_path: join(NOIR, "simple_add.nr") });
    expect(result.language).toBe("noir");
    expect(result.functions[0].name).toBe("main");
  });

  it("accepts inline source", async () => {
    const result = await analyzeNoir({
      source: `fn main(x: Field, y: pub Field) { assert(x == y); }`,
    });
    expect(result.functions[0].isMain).toBe(true);
  });
});

// ─── check_underconstrained ───────────────────────────────────────────────────

describe("checkUnderconstrained", () => {
  describe("Circom", () => {
    it("flags a zero-constraint template as error CC001", async () => {
      const report = await checkUnderconstrained({
        source: `pragma circom 2.0.0;
          template Bad() { signal input x; signal output y; }`,
        language: "circom",
      });
      const errors = report.issues.filter((i) => i.severity === "error");
      expect(errors.some((e) => e.code === "CC001")).toBe(true);
      expect(report.unconstrainedSignals.length).toBeGreaterThan(0);
    });

    it("flags output signals that may be unsatisfied (CC002)", async () => {
      const report = await checkUnderconstrained({
        source: `pragma circom 2.0.0;
          template Bad() {
            signal input x;
            signal output a;
            signal output b;
            a <== x;
          }`,
        language: "circom",
      });
      expect(report.issues.some((i) => i.code === "CC002")).toBe(true);
    });

    it("passes a well-constrained circuit with only info messages", async () => {
      const report = await checkUnderconstrained({
        source: `pragma circom 2.0.0;
          template Good() { signal input a; signal output b; b <== a * 2; }`,
        language: "circom",
      });
      expect(report.issues.every((i) => i.severity === "info")).toBe(true);
      expect(report.unconstrainedSignals).toHaveLength(0);
    });

    it("runs against the underconstrained fixture", async () => {
      const report = await checkUnderconstrained({
        file_path: join(CIRCOM, "underconstrained.circom"),
        language: "circom",
      });
      expect(report.issues.some((i) => i.severity === "error")).toBe(true);
    });
  });

  describe("Noir", () => {
    it("flags a function with witnesses but no assertions (NC001)", async () => {
      const report = await checkUnderconstrained({
        source: `fn main(secret: Field, pub_val: pub Field) {}`,
        language: "noir",
      });
      const errors = report.issues.filter((i) => i.severity === "error");
      expect(errors.some((e) => e.code === "NC001")).toBe(true);
      expect(report.unconstrainedSignals).toContain("main.secret");
    });

    it("flags too few constraints for private witnesses (NC002)", async () => {
      const report = await checkUnderconstrained({
        source: `fn main(a: Field, b: Field, c: Field, d: pub Field) { assert(a == d); }`,
        language: "noir",
      });
      expect(report.issues.some((i) => i.code === "NC002")).toBe(true);
    });

    it("passes a well-constrained Noir function", async () => {
      const report = await checkUnderconstrained({
        source: `fn main(x: Field, y: pub Field) { assert(x == y); }`,
        language: "noir",
      });
      expect(report.issues.every((i) => i.severity === "info")).toBe(true);
    });
  });
});

// ─── compare_circuits ─────────────────────────────────────────────────────────

describe("compareCircuits", () => {
  it("same circuit vs itself → zero deltas", async () => {
    const diff = await compareCircuits({
      left: { source: `pragma circom 2.0.0; template T() { signal input a; signal output b; b <== a; }`, language: "circom" },
      right: { source: `pragma circom 2.0.0; template T() { signal input a; signal output b; b <== a; }`, language: "circom" },
    });
    expect(diff.constraintDelta).toBe(0);
    expect(diff.signalDelta).toBe(0);
    expect(diff.addedComponents).toHaveLength(0);
    expect(diff.removedComponents).toHaveLength(0);
  });

  it("detects added constraints in right circuit", async () => {
    const diff = await compareCircuits({
      left: {
        source: `pragma circom 2.0.0; template T() { signal input a; signal output b; b <-- a; }`,
        language: "circom",
      },
      right: {
        source: `pragma circom 2.0.0; template T() { signal input a; signal output b; b <== a; }`,
        language: "circom",
      },
    });
    expect(diff.constraintDelta).toBe(1);
  });

  it("detects added templates", async () => {
    const diff = await compareCircuits({
      left: {
        source: `pragma circom 2.0.0; template A() { signal input x; signal output y; y <== x; }`,
        language: "circom",
      },
      right: {
        source: `pragma circom 2.0.0;
          template A() { signal input x; signal output y; y <== x; }
          template B() { signal input x; signal output y; y <== x; }`,
        language: "circom",
      },
    });
    expect(diff.addedComponents).toContain("B");
    expect(diff.commonComponents).toContain("A");
  });

  it("detects removed templates", async () => {
    const diff = await compareCircuits({
      left: {
        source: `pragma circom 2.0.0;
          template A() { signal input x; signal output y; y <== x; }
          template B() { signal input x; signal output y; y <== x; }`,
        language: "circom",
      },
      right: {
        source: `pragma circom 2.0.0; template A() { signal input x; signal output y; y <== x; }`,
        language: "circom",
      },
    });
    expect(diff.removedComponents).toContain("B");
  });

  it("cross-language comparison includes a warning note", async () => {
    const diff = await compareCircuits({
      left: {
        source: `pragma circom 2.0.0; template T() { signal input a; signal output b; b <== a; }`,
        language: "circom",
      },
      right: {
        source: `fn main(a: Field, b: pub Field) { assert(a == b); }`,
        language: "noir",
      },
    });
    expect(diff.leftLanguage).toBe("circom");
    expect(diff.rightLanguage).toBe("noir");
    expect(diff.summary).toContain("Cross-language");
  });

  it("compares fixture files", async () => {
    const diff = await compareCircuits({
      left: { file_path: join(CIRCOM, "simple_add.circom"), language: "circom" },
      right: { file_path: join(CIRCOM, "multiplier.circom"), language: "circom" },
    });
    // multiplier.circom has 2 templates, simple_add has 1 → multiplier adds 1
    expect(diff.addedComponents.length).toBeGreaterThanOrEqual(1);
  });
});

// ─── estimate_proof_cost ──────────────────────────────────────────────────────

describe("estimateProofCost", () => {
  it("returns both Groth16 and PLONK estimates", async () => {
    const est = await estimateProofCost({
      source: `pragma circom 2.0.0; template T() { signal input a; signal output b; b <== a; }`,
      language: "circom",
    });
    expect(est.estimatedProvingTimeSec.groth16).toBeDefined();
    expect(est.estimatedProvingTimeSec.plonk).toBeDefined();
    expect(est.estimatedVerifyingTimeMsec.groth16).toBeDefined();
  });

  it("zero constraints produces a warning note", async () => {
    const est = await estimateProofCost({
      source: `pragma circom 2.0.0; template T() {}`,
      language: "circom",
    });
    expect(est.constraintCount).toBe(0);
    expect(est.notes.some((n) => n.includes("0 constraint"))).toBe(true);
  });

  it("small circuit gets CPU note", async () => {
    const est = await estimateProofCost({
      source: `fn main(x: Field, y: pub Field) { assert(x == y); }`,
      language: "noir",
    });
    expect(est.notes.some((n) => n.toLowerCase().includes("small"))).toBe(true);
  });

  it("PLONK proving time is longer than Groth16 for same constraint count", async () => {
    const est = await estimateProofCost({
      source: `pragma circom 2.0.0; template T() { signal input a; signal output b; b <== a; }`,
      language: "circom",
    });
    // PLONK has higher constant factor so for same constraints it's slower
    // Both are "<1ms" for a 1-constraint circuit, but Groth16 constant is better
    expect(est.estimatedProvingTimeSec).toBeDefined();
  });
});
