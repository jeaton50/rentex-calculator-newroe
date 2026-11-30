# Rentex LED Wall Calculator — MCP Server

Exposes the calculator in this repo (`../index.html` + `../js/*.js`) as an
MCP tool, `calculate_led_wall`, so an MCP client (Claude Code, Claude
Desktop, etc.) can run calculations without a browser.

## How it works

The calculator's logic was written as plain browser JS that reads/writes
the DOM directly — it was never split into DOM-free functions. Rather than
fork that logic, `calcEngine.mjs` loads the real `index.html` into a
headless DOM (`jsdom`), sets the same form fields a user would, calls the
page's own `window.generateWall()`, then reads the results back out of the
DOM it just populated (the equipment table, total weight/power/pixels).

External CDN scripts (jQuery, jQuery UI, html2canvas, xlsx) are stubbed out
since they're only used for UI widgets/exports, not the calculations.
`canvas.js` (the visual wall preview) is skipped entirely since it needs a
real `<canvas>` 2D context, which has nothing to do with the numbers.

This means: **any change you make to the calculator's own JS is picked up
automatically** — there's no separate copy of the math to keep in sync.

## Setup

```bash
cd mcp-server
npm install
```

## Run it directly (for testing)

```bash
node server.mjs
```

It speaks MCP over stdio, so it expects an MCP client on the other end —
running it alone just sits there waiting on stdin, which is normal.

## Use it from Claude Code

Add it as a project MCP server — from the repo root:

```bash
claude mcp add rentex-calculator -- node mcp-server/server.mjs
```

This writes an entry into `.mcp.json` at the repo root, e.g.:

```json
{
  "mcpServers": {
    "rentex-calculator": {
      "command": "node",
      "args": ["mcp-server/server.mjs"]
    }
  }
}
```

Restart Claude Code (or run `/mcp` to reconnect) and the tool becomes
available as `calculate_led_wall`.

## Use it from Claude Desktop

Edit `claude_desktop_config.json` (Settings → Developer → Edit Config) and
add, using an **absolute path**:

```json
{
  "mcpServers": {
    "rentex-calculator": {
      "command": "node",
      "args": ["/absolute/path/to/rentex-calculator-newroe/mcp-server/server.mjs"]
    }
  }
}
```

Restart Claude Desktop.

## Using the tool

Once connected, just ask in plain language, e.g.:

> Using the Rentex calculator, what equipment do I need for a 10x5 ROE GP2.6
> Full wall on 208V with 20 spare tiles instead of the default?

Claude will call `calculate_led_wall` with:

```json
{
  "productType": "ROEGP26Full",
  "blocksHor": 10,
  "blocksVer": 5,
  "voltage": 208,
  "spareTilesOverride": 20
}
```

and get back the same equipment list, weight, pixel count and power draw
the web calculator would show, as structured JSON it can read, summarize,
or build on (compare configurations, estimate shipping across several wall
sizes, etc.) — all without opening a browser.

### Parameters

| Field | Required | Notes |
|---|---|---|
| `productType` | yes | `absen`, `BP2B1`, `BP2B2`, `BP2V2`, `theatrixx`, `ROEGP26Full`, `ROEGP26Half` |
| `blocksHor` | yes | horizontal tile count |
| `blocksVer` | yes | vertical tile count (`.5` steps allowed for `ROEGP26Full` half rows) |
| `voltage` | no | `110`, `120`, or `208` |
| `wallType` | no | `Flat`, `Concave`, `Convex` |
| `groundSupport` / `flownSupport` | no | booleans |
| `spareTilesOverride` | no | only for `ROEGP26Full`/`ROEGP26Half`; mirrors the spare-tile slider in the web UI |

## Known limitations

- Only the standard single-product-type path is wired up so far — the ROE
  Graphite Mix mode and the "Add GP2.6 Half/Full Row" extras (and their
  dedicated spare sliders) aren't exposed as tool parameters yet. Extending
  `calcEngine.mjs`'s `calculateLedWall()` to set those form fields would
  follow the same pattern as the existing ones.
- The engine reuses one headless DOM/window across calls for speed (recreating
  it is slow); calls are effectively serialized by Node's single-threaded
  event loop, so this is fine for interactive use but not built for high
  concurrency.
