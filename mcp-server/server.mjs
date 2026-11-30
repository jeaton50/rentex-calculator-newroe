#!/usr/bin/env node
// MCP server exposing the Rentex LED wall calculator as a tool.
//
// Run directly over stdio - this is what an MCP client (Claude Code, Claude
// Desktop, etc.) spawns as a subprocess and talks to on stdin/stdout.

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { calculateLedWall } from "./calcEngine.mjs";

const server = new McpServer({
  name: "rentex-led-wall-calculator",
  version: "1.0.0",
});

const PRODUCT_TYPES = [
  "absen",
  "BP2B1",
  "BP2B2",
  "BP2V2",
  "theatrixx",
  "ROEGP26Full",
  "ROEGP26Half",
];

server.registerTool(
  "calculate_led_wall",
  {
    title: "Calculate LED wall equipment list",
    description:
      "Runs the Rentex LED wall calculator for a given product and tile grid, " +
      "returning the equipment list (tiles, spares, processors, cabling, power " +
      "distribution, support structure) exactly as the web calculator would show it.",
    inputSchema: {
      productType: z
        .enum(PRODUCT_TYPES)
        .describe(
          "Wall product: absen, BP2B1/BP2B2/BP2V2 (ROE Black Pearl), theatrixx, " +
            "ROEGP26Full or ROEGP26Half (ROE Graphite GP2.6)."
        ),
      blocksHor: z.number().int().positive().describe("Horizontal tile count"),
      blocksVer: z
        .number()
        .positive()
        .describe(
          "Vertical tile count. For ROEGP26Full, .5 steps are allowed (e.g. 4.5) to add a half row."
        ),
      voltage: z.union([z.literal(110), z.literal(120), z.literal(208)]).optional(),
      wallType: z.enum(["Flat", "Concave", "Convex"]).optional(),
      groundSupport: z.boolean().optional().describe("Ground-supported rather than flown"),
      flownSupport: z.boolean().optional(),
      spareTilesOverride: z
        .number()
        .int()
        .nonnegative()
        .optional()
        .describe(
          "Override the calculated spare-tile preset for ROEGP26Full/ROEGP26Half " +
            "(mirrors the spare-tile slider in the web UI). Omit to use the preset."
        ),
    },
  },
  async (input) => {
    const result = await calculateLedWall(input);
    return {
      content: [{ type: "text", text: JSON.stringify(result, null, 2) }],
    };
  }
);

const transport = new StdioServerTransport();
await server.connect(transport);
