// Headless calculation engine for the Rentex LED wall calculator.
//
// The calculator's logic (js/main.js, js/equipment.js, js/calculator.js, ...)
// is written as plain browser JS that reads/writes the DOM directly - it was
// never split into DOM-free functions. Rather than fork/duplicate that logic,
// this loads the real index.html into a headless DOM (jsdom), sets the same
// form fields a user would, and calls the page's own window.generateWall(),
// then scrapes the results back out of the DOM it just populated.
//
// External CDN scripts (jQuery, jQuery UI, html2canvas, xlsx) are stubbed out
// since they're only used for UI widgets/exports, not the calculations.

import { JSDOM, ResourceLoader, VirtualConsole } from "jsdom";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "..");
const INDEX_HTML_PATH = path.join(REPO_ROOT, "index.html");

// Scripts that are fine to skip entirely for calculation purposes:
// canvas.js draws the visual wall preview onto a <canvas> element, which
// jsdom can't render without the native "canvas" package installed, and
// nothing calculation-related depends on it.
const SKIPPED_LOCAL_SCRIPTS = ["canvas.js"];

class LocalOnlyResourceLoader extends ResourceLoader {
  fetch(url, options) {
    try {
      const parsed = new URL(url);
      if (parsed.hostname === "localhost") {
        const filePath = path.join(REPO_ROOT, decodeURIComponent(parsed.pathname));
        if (SKIPPED_LOCAL_SCRIPTS.some((name) => filePath.endsWith(name))) {
          return Promise.resolve(Buffer.from(""));
        }
        if (fs.existsSync(filePath)) {
          return Promise.resolve(fs.readFileSync(filePath));
        }
      }
    } catch {
      // fall through to stub below
    }
    // Any external (CDN) resource - jQuery, jQuery UI, html2canvas, xlsx,
    // Google Fonts, etc. - is irrelevant to the math, so serve an empty file
    // instead of making a real network request.
    return Promise.resolve(Buffer.from(""));
  }
}

let cachedDomPromise = null;

function createDom() {
  const html = fs.readFileSync(INDEX_HTML_PATH, "utf8");
  // The page logs plenty of its own console.log/console.error debug output
  // (calcSpares breakdowns, etc). Leave it un-forwarded so stdout stays
  // clean JSON for MCP; swap in `.sendTo(console)` while debugging the
  // engine itself.
  const virtualConsole = new VirtualConsole();
  const dom = new JSDOM(html, {
    // An http(s) origin (rather than file://) gives us a non-opaque origin,
    // which is what makes jsdom provide a working window.localStorage.
    url: "http://localhost/index.html",
    runScripts: "dangerously",
    resources: new LocalOnlyResourceLoader(),
    pretendToBeVisual: true,
    virtualConsole,
  });

  return new Promise((resolve, reject) => {
    dom.window.addEventListener("load", () => resolve(dom));
    dom.window.addEventListener("error", (e) => {
      // Swallow errors thrown by the optional UI-only scripts (jQuery UI
      // widgets, canvas drawing, etc.) that have no effect on the numbers
      // we actually read back out.
      console.error("[jsdom page error - ignored]", e.error || e.message);
    });
    setTimeout(() => resolve(dom), 2000);
  });
}

// jsdom's window is reused across calls (recreating it per call is slow);
// each tool call just overwrites the relevant form fields before recalculating.
function getDom() {
  if (!cachedDomPromise) cachedDomPromise = createDom();
  return cachedDomPromise;
}

function setValue(doc, id, value) {
  const el = doc.getElementById(id);
  if (!el) throw new Error(`Form field #${id} not found in index.html`);
  el.value = String(value);
}

function setChecked(doc, id, checked) {
  const el = doc.getElementById(id);
  if (!el) throw new Error(`Form field #${id} not found in index.html`);
  el.checked = Boolean(checked);
}

/**
 * Run one calculation.
 *
 * @param {object} input
 * @param {"absen"|"BP2B1"|"BP2B2"|"BP2V2"|"theatrixx"|"ROEGP26Full"|"ROEGP26Half"} input.productType
 * @param {number} input.blocksHor - horizontal tile count
 * @param {number} input.blocksVer - vertical tile count (supports .5 for ROEGP26Full half rows)
 * @param {110|120|208} [input.voltage]
 * @param {"Flat"|"Concave"|"Convex"} [input.wallType]
 * @param {boolean} [input.groundSupport]
 * @param {boolean} [input.flownSupport]
 * @param {number} [input.spareTilesOverride] - override the calculated spare-tile preset
 */
export async function calculateLedWall(input) {
  const dom = await getDom();
  const { window } = dom;
  const doc = window.document;

  const {
    productType,
    blocksHor,
    blocksVer,
    voltage,
    wallType,
    groundSupport,
    flownSupport,
    spareTilesOverride,
  } = input;

  setValue(doc, "productType", productType);
  doc.getElementById("productType").dispatchEvent(new window.Event("change"));

  doc.getElementById("blockInput").checked = true;
  setValue(doc, "blocksHor", blocksHor);
  setValue(doc, "blocksVer", blocksVer);

  if (voltage !== undefined) {
    const voltageEl = [...doc.getElementsByName("voltage")].find(
      (el) => Number(el.value) === Number(voltage)
    );
    if (voltageEl) voltageEl.checked = true;
  }

  if (wallType !== undefined) {
    const wallTypeEl = [...doc.getElementsByName("wallType")].find(
      (el) => el.value === wallType
    );
    if (wallTypeEl) wallTypeEl.checked = true;
  }

  if (groundSupport !== undefined) setChecked(doc, "groundSupport", groundSupport);
  if (flownSupport !== undefined) setChecked(doc, "flownSupport", flownSupport);

  // generateWall()'s slider logic resets any override the moment it sees a
  // preset it hasn't seen before (window.graphiteSparesPreset), which is
  // exactly what makes the real slider "snap back" on a tile-count change.
  // Since this engine may jump straight to an override without the UI ever
  // having rendered the default, run once un-overridden first to seed that
  // preset, then apply the override and run again - mirroring "move the
  // slider after the page has already calculated the default".
  window.graphiteSparesOverride = null;
  window.generateWall();

  if (
    (productType === "ROEGP26Full" || productType === "ROEGP26Half") &&
    spareTilesOverride !== undefined
  ) {
    window.graphiteSparesOverride = Number(spareTilesOverride);
    window.generateWall();
  }

  // Columns match index.html's #equipmentTable header and addEquipmentRow()
  // in js/equipment.js: Ecode | Equipment Name | Quantity | Weight (lbs, per unit).
  const toNumber = (s) => (s === "" || !Number.isFinite(Number(s)) ? null : Number(s));
  const rows = [...doc.querySelectorAll("#equipmentTable tbody tr")].map((tr) => {
    const cells = [...tr.querySelectorAll("td")].map((td) => td.textContent.trim());
    return {
      ecode: cells[0] ?? "",
      description: cells[1] ?? "",
      quantity: toNumber(cells[2] ?? ""),
      unitWeight: toNumber(cells[3] ?? ""),
    };
  });

  const text = (id) => doc.getElementById(id)?.textContent?.trim() ?? null;

  return {
    productType,
    blocksHor,
    blocksVer,
    totalWallWeight: text("totalWallWeight"),
    totalWeight: text("totalWeight"),
    totalPixels: text("totalPixels"),
    totalPower: text("totalPower"),
    equipment: rows,
  };
}
