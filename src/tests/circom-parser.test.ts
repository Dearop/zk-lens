import { describe, it, expect } from "vitest";
import { parseCircomSource, parseCircomFile } from "../parsers/circom-parser.js";
import { join } from "path";
import { fileURLToPath } from "url";

const FIXTURES = join(fileURLToPath(import.meta.url), "../../fixtures/circom");

describe("parseCircomSource", () => {
  it("extracts pragma version", () => {
    const result = parseCircomSource(`pragma circom 2.0.0;\ntemplate T() {}`);
    expect(result.pragmaVersion).toBe("2.0.0");
  });

  it("returns null pragma when missing", () => {
    const result = parseCircomSource(`template T() {}`);
    expect(result.pragmaVersion).toBeNull();
  });

  it("extracts template name and params", () => {
    const result = parseCircomSource(`
      pragma circom 2.0.0;
      template Multiplier(n) {
        signal input a;
        signal output b;
        b <== a;
      }
    `);
    expect(result.templates).toHaveLength(1);
    expect(result.templates[0].name).toBe("Multiplier");
    expect(result.templates[0].params).toEqual(["n"]);
  });

  it("classifies signal visibility correctly", () => {
    const result = parseCircomSource(`
      pragma circom 2.0.0;
      template Foo() {
        signal input x;
        signal output y;
        signal z;
        y <== x;
        z <== x;
      }
    `);
    const sigs = result.templates[0].signals;
    expect(sigs.find((s) => s.name === "x")?.visibility).toBe("input");
    expect(sigs.find((s) => s.name === "y")?.visibility).toBe("output");
    expect(sigs.find((s) => s.name === "z")?.visibility).toBe("intermediate");
  });

  describe("constraint counting", () => {
    it("counts <== as a constraint", () => {
      const result = parseCircomSource(`
        pragma circom 2.0.0;
        template T() {
          signal input a;
          signal output b;
          b <== a * 2;
        }
      `);
      expect(result.templates[0].constraintCount).toBe(1);
    });

    it("counts === as a constraint", () => {
      const result = parseCircomSource(`
        pragma circom 2.0.0;
        template T() {
          signal input a;
          signal output b;
          b <-- a * 2;
          b === a * 2;
        }
      `);
      expect(result.templates[0].constraintCount).toBe(1);
    });

    it("does NOT count <-- as a constraint", () => {
      const result = parseCircomSource(`
        pragma circom 2.0.0;
        template T() {
          signal input a;
          signal output b;
          b <-- a * 2;
        }
      `);
      expect(result.templates[0].constraintCount).toBe(0);
    });

    it("counts both <== and === when used together", () => {
      const result = parseCircomSource(`
        pragma circom 2.0.0;
        template T() {
          signal input a;
          signal output b;
          signal c;
          c <== a * 2;
          b <-- c + 1;
          b === c + 1;
        }
      `);
      expect(result.templates[0].constraintCount).toBe(2);
    });
  });

  it("extracts includes", () => {
    const result = parseCircomSource(`
      pragma circom 2.0.0;
      include "circomlib/circuits/poseidon.circom";
      include "circomlib/circuits/comparators.circom";
      template T() {}
    `);
    expect(result.includes).toEqual([
      "circomlib/circuits/poseidon.circom",
      "circomlib/circuits/comparators.circom",
    ]);
  });

  it("extracts multiple templates and accumulates totals", () => {
    const result = parseCircomSource(`
      pragma circom 2.0.0;
      template A() {
        signal input x;
        signal output y;
        y <== x;
      }
      template B() {
        signal input a;
        signal input b;
        signal output c;
        c <== a + b;
        c === a + b;
      }
    `);
    expect(result.templates).toHaveLength(2);
    expect(result.totalSignals).toBe(5); // 2 + 3
    expect(result.totalConstraints).toBe(3); // 1 + 2
  });

  it("sets language to circom", () => {
    const result = parseCircomSource(`pragma circom 2.0.0; template T() {}`);
    expect(result.language).toBe("circom");
  });
});

describe("parseCircomFile — fixtures", () => {
  it("parses simple_add.circom", async () => {
    const result = await parseCircomFile(join(FIXTURES, "simple_add.circom"));
    expect(result.templates).toHaveLength(1);
    expect(result.templates[0].name).toBe("SimpleAdd");
    expect(result.templates[0].signals).toHaveLength(3);
    expect(result.templates[0].constraintCount).toBe(1);
  });

  it("parses multiplier.circom — two templates", async () => {
    const result = await parseCircomFile(join(FIXTURES, "multiplier.circom"));
    expect(result.templates).toHaveLength(2);
    const mul = result.templates.find((t) => t.name === "Multiplier")!;
    expect(mul).toBeDefined();
    expect(mul.constraintCount).toBe(1);
  });

  it("parses underconstrained.circom — detects zero-constraint templates", async () => {
    const result = await parseCircomFile(join(FIXTURES, "underconstrained.circom"));
    const noConstraints = result.templates.filter((t) => t.constraintCount === 0);
    expect(noConstraints.length).toBeGreaterThanOrEqual(1);
    expect(noConstraints.map((t) => t.name)).toContain("CompletelyUnconstrained");
  });

  it("parses poseidon_lite.circom — detects component instances", async () => {
    const result = await parseCircomFile(join(FIXTURES, "poseidon_lite.circom"));
    const hash = result.templates.find((t) => t.name === "PoseidonHash")!;
    expect(hash).toBeDefined();
    expect(hash.componentInstances).toContain("PoseidonRound");
  });
});
