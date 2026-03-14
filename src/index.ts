import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";

import { analyzeCircom, formatCircomAnalysis } from "./tools/analyze-circom.js";
import { analyzeNoir, formatNoirAnalysis } from "./tools/analyze-noir.js";
import {
  checkUnderconstrained,
  formatUnderconstrainedReport,
} from "./tools/check-underconstrained.js";
import { compareCircuits, formatCircuitDiff } from "./tools/compare-circuits.js";
import {
  estimateProofCost,
  formatProofCostEstimate,
} from "./tools/estimate-proof-cost.js";
import { traceSignal, formatTraceSignalResult } from "./tools/trace-signal.js";

// ─── Tool definitions ────────────────────────────────────────────────────────

const TOOLS = [
  {
    name: "analyze_circom",
    description:
      "Parse a Circom circuit file and return a structured analysis: templates, signals (input/output/intermediate), constraint count, and component instances.",
    inputSchema: {
      type: "object",
      properties: {
        file_path: {
          type: "string",
          description: "Absolute or cwd-relative path to a .circom file.",
        },
        source: {
          type: "string",
          description: "Inline Circom source code (alternative to file_path).",
        },
      },
      oneOf: [{ required: ["file_path"] }, { required: ["source"] }],
    },
  },
  {
    name: "analyze_noir",
    description:
      "Parse a Noir circuit file. When possible, compiles it via noir_wasm to get exact ACIR opcode counts. Returns functions, witnesses, constraint counts, and ACIR info.",
    inputSchema: {
      type: "object",
      properties: {
        file_path: {
          type: "string",
          description: "Absolute or cwd-relative path to a .nr file.",
        },
        source: {
          type: "string",
          description: "Inline Noir source code (alternative to file_path).",
        },
      },
      oneOf: [{ required: ["file_path"] }, { required: ["source"] }],
    },
  },
  {
    name: "check_underconstrained",
    description:
      "Detect underconstrained signals or witnesses in a circuit. Flags: (1) signals with zero constraints, (2) output signals that may not be fully constrained, (3) ACIR-level zero-opcode circuits.",
    inputSchema: {
      type: "object",
      properties: {
        file_path: { type: "string" },
        source: { type: "string" },
        language: {
          type: "string",
          enum: ["circom", "noir"],
          description: "Circuit language.",
        },
      },
      required: ["language"],
      oneOf: [{ required: ["language", "file_path"] }, { required: ["language", "source"] }],
    },
  },
  {
    name: "compare_circuits",
    description:
      "Compare two circuits (same or different languages). Returns constraint delta, signal delta, added/removed components, and a plain-language summary. Useful for auditing refactors or cross-language ports.",
    inputSchema: {
      type: "object",
      properties: {
        left: {
          type: "object",
          description: "The baseline circuit.",
          properties: {
            file_path: { type: "string" },
            source: { type: "string" },
            language: { type: "string", enum: ["circom", "noir"] },
          },
          required: ["language"],
        },
        right: {
          type: "object",
          description: "The circuit to compare against the baseline.",
          properties: {
            file_path: { type: "string" },
            source: { type: "string" },
            language: { type: "string", enum: ["circom", "noir"] },
          },
          required: ["language"],
        },
      },
      required: ["left", "right"],
    },
  },
  {
    name: "estimate_proof_cost",
    description:
      "Estimate proving and verification time for a circuit based on constraint count. Returns Groth16 and PLONK estimates with sizing recommendations.",
    inputSchema: {
      type: "object",
      properties: {
        file_path: { type: "string" },
        source: { type: "string" },
        language: {
          type: "string",
          enum: ["circom", "noir"],
        },
      },
      required: ["language"],
      oneOf: [{ required: ["language", "file_path"] }, { required: ["language", "source"] }],
    },
  },
  {
    name: "trace_signal",
    description:
      "Trace a specific signal or witness through a circuit's constraint graph. Shows which constraints reference it, whether it reaches outputs, which inputs flow into it, and flags underconstrained or dead signals.",
    inputSchema: {
      type: "object",
      properties: {
        file_path: {
          type: "string",
          description: "Absolute or cwd-relative path to a .circom or .nr file.",
        },
        source: {
          type: "string",
          description: "Inline source code (alternative to file_path).",
        },
        language: {
          type: "string",
          enum: ["circom", "noir"],
          description: "Circuit language.",
        },
        signal_name: {
          type: "string",
          description: "Name of the signal or witness to trace (e.g. 'nullifier', 'hash', 'out').",
        },
      },
      required: ["language", "signal_name"],
    },
  },
] as const;

// ─── Server setup ─────────────────────────────────────────────────────────────

const server = new Server(
  { name: "circuit-constraint-mcp", version: "0.1.0" },
  { capabilities: { tools: {} } }
);

server.setRequestHandler(ListToolsRequestSchema, async () => ({
  tools: TOOLS.map((t) => ({ ...t, inputSchema: t.inputSchema })),
}));

server.setRequestHandler(CallToolRequestSchema, async (request) => {
  const { name, arguments: args } = request.params;

  try {
    switch (name) {
      case "analyze_circom": {
        const result = await analyzeCircom(args as Parameters<typeof analyzeCircom>[0]);
        return { content: [{ type: "text", text: formatCircomAnalysis(result) }] };
      }

      case "analyze_noir": {
        const result = await analyzeNoir(args as Parameters<typeof analyzeNoir>[0]);
        return { content: [{ type: "text", text: formatNoirAnalysis(result) }] };
      }

      case "check_underconstrained": {
        const result = await checkUnderconstrained(
          args as unknown as Parameters<typeof checkUnderconstrained>[0]
        );
        return { content: [{ type: "text", text: formatUnderconstrainedReport(result) }] };
      }

      case "compare_circuits": {
        const result = await compareCircuits(
          args as unknown as Parameters<typeof compareCircuits>[0]
        );
        return { content: [{ type: "text", text: formatCircuitDiff(result) }] };
      }

      case "estimate_proof_cost": {
        const result = await estimateProofCost(
          args as unknown as Parameters<typeof estimateProofCost>[0]
        );
        return { content: [{ type: "text", text: formatProofCostEstimate(result) }] };
      }

      case "trace_signal": {
        const result = await traceSignal(
          args as unknown as Parameters<typeof traceSignal>[0]
        );
        return { content: [{ type: "text", text: formatTraceSignalResult(result) }] };
      }

      default:
        throw new Error(`Unknown tool: ${name}`);
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return {
      content: [{ type: "text", text: `**Error:** ${message}` }],
      isError: true,
    };
  }
});

// ─── Start ────────────────────────────────────────────────────────────────────

const transport = new StdioServerTransport();
await server.connect(transport);
console.error("[circuit-constraint-mcp] Server running on stdio");
