import { describe, it, expect } from "vitest";
import { parseNoirSource, parseNoirFile } from "../parsers/noir-parser.js";
import { join } from "path";
import { fileURLToPath } from "url";

const FIXTURES = join(fileURLToPath(import.meta.url), "../../fixtures/noir");

// ─── Source-level analysis (fast, no WASM) ───────────────────────────────────

describe("parseNoirSource — structural analysis", () => {
  it("extracts a simple main function", async () => {
    const result = await parseNoirSource(
      `fn main(a: Field, b: Field, c: pub Field) {\n    assert(a + b == c);\n}`,
      "add.nr"
    );
    expect(result.functions).toHaveLength(1);
    expect(result.functions[0].name).toBe("main");
    expect(result.functions[0].isMain).toBe(true);
  });

  it("parses pub-before-type parameter visibility", async () => {
    const result = await parseNoirSource(
      `fn main(secret: Field, revealed: pub Field) { assert(secret == revealed); }`,
      "t.nr"
    );
    const params = result.functions[0].params;
    expect(params.find((p) => p.name === "secret")?.kind).toBe("private");
    expect(params.find((p) => p.name === "revealed")?.kind).toBe("public");
  });

  it("parses pub-before-name parameter visibility", async () => {
    const result = await parseNoirSource(
      `fn main(pub revealed: Field, secret: Field) { assert(secret == revealed); }`,
      "t.nr"
    );
    const params = result.functions[0].params;
    expect(params.find((p) => p.name === "revealed")?.kind).toBe("public");
    expect(params.find((p) => p.name === "secret")?.kind).toBe("private");
  });

  it("counts assert() as constraints", async () => {
    const result = await parseNoirSource(
      `fn main(a: Field, b: Field) {\n    assert(a != b);\n    assert(a + b == 10);\n}`,
      "t.nr"
    );
    expect(result.functions[0].constraintCount).toBe(2);
  });

  it("extracts multiple functions", async () => {
    const src = `
      fn helper(x: Field) -> Field { x }
      fn main(a: Field, b: pub Field) {
        let c = helper(a);
        assert(c == b);
      }
    `;
    const result = await parseNoirSource(src, "t.nr");
    expect(result.functions).toHaveLength(2);
    expect(result.functions.map((f) => f.name).sort()).toEqual(["helper", "main"]);
  });

  it("extracts struct names", async () => {
    const src = `
      struct Point { x: Field, y: Field }
      struct Proof { a: Field }
      fn main(p: Point, hash: pub Field) { assert(p.x == hash); }
    `;
    const result = await parseNoirSource(src, "t.nr");
    expect(result.structs).toContain("Point");
    expect(result.structs).toContain("Proof");
  });

  it("sets language to noir", async () => {
    const result = await parseNoirSource(`fn main(x: Field) { assert(x == x); }`, "t.nr");
    expect(result.language).toBe("noir");
  });

  it("handles empty function body gracefully", async () => {
    const result = await parseNoirSource(`fn main(x: Field) {}`, "t.nr");
    expect(result.functions[0].constraintCount).toBe(0);
  });

  it("handles functions with return types", async () => {
    const result = await parseNoirSource(
      `fn double(x: Field) -> Field { x * 2 }`,
      "t.nr"
    );
    expect(result.functions[0].returnType).toBe("Field");
  });
});

// ─── WASM compilation (integration) ──────────────────────────────────────────

describe("parseNoirSource — WASM compilation", () => {
  it("compiles a valid circuit and returns ACIR info", async () => {
    const src = `fn main(x: Field, y: pub Field) { assert(x == y); }`;
    const result = await parseNoirSource(src, "test.nr");
    expect(result.acir).toBeDefined();
    expect(result.acir!.publicInputCount).toBe(1);
    expect(result.acir!.opcodeCount).toBeGreaterThan(0);
  });

  it("enriches param visibility from ABI when WASM succeeds", async () => {
    const src = `fn main(secret: Field, pub_val: pub Field) { assert(secret == pub_val); }`;
    const result = await parseNoirSource(src, "test.nr");
    if (!result.acir) return; // skip if compilation unavailable in CI
    const params = result.functions[0].params;
    expect(params.find((p) => p.name === "secret")?.kind).toBe("private");
    expect(params.find((p) => p.name === "pub_val")?.kind).toBe("public");
  });

  it("falls back gracefully when source has compile errors", async () => {
    // Deliberately invalid Noir
    const src = `fn main(x: Field) { let y: NotAType = x; assert(y == x); }`;
    const result = await parseNoirSource(src, "broken.nr");
    // Should still return structural analysis
    expect(result.language).toBe("noir");
    expect(result.functions).toHaveLength(1);
    expect(result.acir).toBeUndefined();
  });
});

// ─── File fixtures ────────────────────────────────────────────────────────────

describe("parseNoirFile — fixtures", () => {
  it("parses simple_add.nr", async () => {
    const result = await parseNoirFile(join(FIXTURES, "simple_add.nr"));
    expect(result.functions[0].name).toBe("main");
    expect(result.totalWitnesses).toBe(3); // a, b, expected
  });

  it("parses multiplier.nr — two functions", async () => {
    const result = await parseNoirFile(join(FIXTURES, "multiplier.nr"));
    expect(result.functions.map((f) => f.name)).toContain("main");
    expect(result.functions.map((f) => f.name)).toContain("range_check");
  });

  it("parses underconstrained.nr — detects zero-constraint functions", async () => {
    const result = await parseNoirFile(join(FIXTURES, "underconstrained.nr"));
    const unconstrained = result.functions.filter((f) => f.constraintCount === 0);
    expect(unconstrained.length).toBeGreaterThanOrEqual(1);
    expect(unconstrained.map((f) => f.name)).toContain("no_constraints");
  });
});
