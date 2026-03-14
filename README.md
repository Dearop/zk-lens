# Circuit Constraint MCP

A Model Context Protocol (MCP) server for unified, cross-language analysis of zero-knowledge circuit constraints in Circom and Noir.

## What it does

Circuit Constraint MCP parses ZK circuits written in Circom or Noir and exposes a set of analysis tools through the MCP protocol, making them available to any MCP-compatible AI assistant. It introduces a language-agnostic **Constraint Intermediate Representation (CIR)** that both languages lower into, enabling signal tracing, underconstrained detection, and cross-language comparison on a common data model.

## The Constraint IR

The core innovation is a language-agnostic IR that both Circom and Noir circuits are lowered into before analysis. Rather than building separate analysis logic for each language, both frontends produce the same `ConstraintIR` structure:

- **`CirSignal`** — a named signal or witness with a globally unique id (`ComponentName.signalName`) and a kind (`input`, `output`, `intermediate`, `public`, `private`)
- **`CirConstraint`** — a constraint expression with its kind (`equality` for `<==`/`===`, `assertion` for `assert()`), full expression text, and the set of signal ids it references
- **`CirComponent`** — a template (Circom) or function (Noir) with its signals and constraints
- **`CirCallEdge`** — a directed edge in the call graph (Circom component instantiations)

This unified representation enables the provenance engine to perform BFS-based data-flow analysis — finding which inputs flow into a given signal and whether it reaches any public output — without knowing the source language.

```
Circom (.circom) ──> ANTLR4 AST ──> circomToCir() ──> ┐
                                                        ├──> Constraint IR (CIR) ──> Analysis Tools
Noir (.nr) ──────> noir_wasm ACIR ──> noirToCir()  ──> ┘
```

## Tools

| Tool | Description |
|---|---|
| `analyze_circom` | Parse a Circom file: templates, signals (input/output/intermediate), constraint count, component instances |
| `analyze_noir` | Parse a Noir file via `noir_wasm`: functions, witnesses, ACIR opcode count, public/private classification |
| `check_underconstrained` | Detect signals with zero constraints, outputs that can't be satisfied, and ACIR-level zero-opcode circuits |
| `compare_circuits` | Compare two circuits (same or different languages): constraint delta, signal delta, added/removed components, signal-level diff |
| `estimate_proof_cost` | Estimate Groth16 and PLONK proving/verification time from constraint count |
| `trace_signal` | Trace a signal through the constraint graph: which constraints reference it, BFS reachability to outputs, which inputs flow in, issue codes |

## Example outputs

### `analyze_circom` on multiplier.circom

```
## Circom Analysis: multiplier.circom
**Pragma version:** 2.0.0
**Includes:** none
**Functions:** none

**Templates (2):**

### Multiplier()
  Lines: 5–11
  Constraints: **1**
  Signals: 3 total
    • Input:        a, b
    • Output:       c
    • Intermediate: none

### LessThan(n)
  Lines: 14–28
  Constraints: **2**
  Signals: 3 total
    • Input:        x
    • Output:       out
    • Intermediate: bits[n]

---
**Total signals:** 6
**Total constraints:** 3
```

### `check_underconstrained` on underconstrained.circom

```
## Underconstrained Check: underconstrained.circom
**Language:** circom

### Issues (4)
🔴 **[CC001]** Template "MissingConstraint" has 2 signal(s) but 0 constraints — all signals are unconstrained. _(line 7)_
🔴 **[CC001]** Template "CompletelyUnconstrained" has 3 signal(s) but 0 constraints — all signals are unconstrained. _(line 31)_
🟡 **[CC002]** Output signal "out" in template "MissingConstraint" may not be fully constrained (0 constraints for 1 output(s)). _(line 9)_
🟡 **[CC002]** Output signal "z" in template "CompletelyUnconstrained" may not be fully constrained (0 constraints for 1 output(s)). _(line 34)_

**Unconstrained signals/witnesses:**
  • MissingConstraint.in
  • MissingConstraint.out
  • CompletelyUnconstrained.x
  • CompletelyUnconstrained.y
  • CompletelyUnconstrained.z

**Potentially unsatisfied outputs:**
  • MissingConstraint.out
  • CompletelyUnconstrained.z
```

### `trace_signal` on input signal `a` in multiplier.circom

```
## Signal Trace: `a`
**Source:** multiplier.circom
**Language:** circom

### Signal Metadata
| Property | Value |
|---|---|
| ID | `Multiplier.a` |
| Kind | input |
| Component | Multiplier |
| Line | 6 |
| Constrained | Yes |
| Reaches Output | Yes |

### Constraints Referencing This Signal (1)
- **[Multiplier.c0]** `c<==a*b` _(equality, line 10)_

### Data Flow
**Inputs that flow into this signal:**
  - `Multiplier.a`
  - `Multiplier.b`

### Analysis Issues (1)
🔵 **[PR004]** Signal "Multiplier.a" is well-constrained and participates in the proof.

### Sibling Signals in `Multiplier`
**input:** b
**output:** c
```

## Provenance issue codes

| Code | Severity | Meaning |
|---|---|---|
| PR001 | Error | Signal appears in 0 constraints — unconstrained, soundness vulnerability |
| PR002 | Warning | Signal has no path to any output/public signal — dead signal |
| PR003 | Error | Output/public signal but no inputs can reach it — isolated output |
| PR004 | Info | Signal is well-constrained and participates in the proof |

## Installation

```bash
npm install
npm run dev
```

### MCP Inspector

```bash
npm run inspect
# or
npx @modelcontextprotocol/inspector tsx src/index.ts
```

## Claude Desktop config

Add to `~/Library/Application Support/Claude/claude_desktop_config.json`:

```json
{
  "mcpServers": {
    "circuit-constraint-mcp": {
      "command": "npx",
      "args": ["tsx", "/path/to/circuit_constraint_mcp/src/index.ts"]
    }
  }
}
```

## Development

```bash
npm test          # run all tests (vitest)
npm run test:watch   # watch mode
npm run build     # compile TypeScript
```

Tests cover: Circom parser, Noir parser, all 6 tools, IR lowering (circomToCir, noirToCir), provenance analysis, and end-to-end trace_signal.

## Architecture

```
src/
  parsers/
    circom-parser.ts   # ANTLR4 AST walker via @distributedlab/circom-parser
    noir-parser.ts     # noir_wasm compiler + source-level fallback
    types.ts           # CircomAnalysis, NoirAnalysis, CircuitDiff, etc.
  ir/
    types.ts           # CIR types: CirSignal, CirConstraint, ConstraintIR, etc.
    circom-to-cir.ts   # Circom -> CIR lowering
    noir-to-cir.ts     # Noir -> CIR lowering
    provenance.ts      # BFS provenance analysis, issue generation
  tools/
    analyze-circom.ts
    analyze-noir.ts
    check-underconstrained.ts
    compare-circuits.ts
    estimate-proof-cost.ts
    trace-signal.ts    # uses CIR + provenance engine
  fixtures/
    circom/            # multiplier, poseidon_lite, semaphore_nullifier, ...
    noir/              # hash_check, multiplier, recursive_membership, ...
  tests/
    circom-parser.test.ts
    noir-parser.test.ts
    tools.test.ts
    ir.test.ts
  index.ts             # MCP server (6 tools)
```
