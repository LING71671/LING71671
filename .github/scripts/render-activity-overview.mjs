import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";

const run = promisify(execFile);
const directory = "assets/activity";
const scale = 2;
const maxAttempts = 4;
const pngHeader = Buffer.from("89504e470d0a1a0a0000000d49484452", "hex"); // PNG signature and IHDR
const pngEnd = Buffer.from("0000000049454e44ae426082", "hex"); // IEND
const palettes = {
  dark: {
    foreground: "#e6edf3", muted: "#9198a1", accent: "#3fb950", border: "#30363d",
    surface: "#161b22", layer: "#242e3b", edge: "#3d4a59", shadow: "rgba(0, 0, 0, .5)",
  },
  light: {
    foreground: "#1f2328", muted: "#59636e", accent: "#1a7f37", border: "#d1d9e0",
    surface: "#f6f8fa", layer: "#e2e8ee", edge: "#c4ced8", shadow: "rgba(31, 35, 40, .2)",
  },
};
const layouts = {
  wide: { width: 800, height: 238 },
  compact: { width: 360, height: 370 },
};

const styles = `
  * { box-sizing: border-box; }
  body { margin: 0; color: var(--foreground); font: 15px/1.3 Arial, sans-serif; }
  main { padding: 3px 0 5px; overflow: hidden; }
  dl, dd { margin: 0; }
  .contributions { display: grid; grid-template-columns: 1.35fr 1fr 1fr; gap: 32px; }
  .total { position: relative; isolation: isolate; margin: 0 16px 13px 0; padding: 10px 16px 12px; }
  .total::before, .total::after { position: absolute; inset: 0; content: ''; border: 1px solid var(--border); border-radius: 10px; }
  .total::before { z-index: -2; background: var(--layer); border-color: var(--edge); transform: translate(13px, 11px); box-shadow: 2px 7px 12px var(--shadow); }
  .total::after { z-index: -1; background: var(--surface); }
  .label { font-size: 15px; font-weight: 600; }
  .number { font-variant-numeric: tabular-nums; font-weight: 700; }
  .total .number { font-size: 60px; letter-spacing: -.03em; }
  .headline { display: flex; align-items: baseline; gap: 6px; margin-top: 3px; line-height: 1; min-height: 60px; }
  .streak { padding-top: 10px; }
  .streak .headline { align-items: end; padding-bottom: 4px; }
  .streak .number { font-size: 42px; letter-spacing: -.025em; }
  .current .number { color: var(--accent); }
  .unit { margin-bottom: 3px; color: var(--muted); font-size: 16px; }
  .period { display: block; margin-top: 7px; color: var(--muted); font-size: 14px; }
  .bar { height: 3px; margin-top: 10px; background: var(--border); border-radius: 2px; }
  .bar::before { display: block; content: ''; width: var(--progress); height: 100%; background: var(--accent); border-radius: inherit; }
  .longest .bar::before { background: var(--muted); opacity: .65; }
  .metrics { display: grid; grid-template-columns: repeat(5, 1fr); gap: 16px; margin-top: 16px; padding-top: 14px; border-top: 1px solid var(--border); }
  .metrics div { display: flex; flex-direction: column; }
  .metrics .number { order: -1; font-size: 23px; line-height: 1.15; }
  .metrics .label { display: block; margin-top: 4px; color: var(--muted); font-size: 14px; font-weight: 400; }
  .compact .contributions { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px 18px; }
  .compact .total { grid-column: 1 / -1; margin-right: 20px; }
  .compact .total .number { font-size: 49px; }
  .compact .headline { min-height: 0; }
  .compact .streak { padding-top: 0; }
  .compact .streak .number { font-size: 30px; }
  .compact .streak .headline { padding-bottom: 0; }
  .compact .period { margin-top: 5px; font-size: 14px; }
  .compact .bar { margin-top: 7px; }
  .compact .metrics { grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 10px 12px; margin-top: 14px; padding-top: 11px; }
  .compact .metrics .number { font-size: 20px; }
  .compact .metrics .label { margin-top: 2px; }
  .compact .metrics div:last-child { grid-column: span 2; }
`;

function dateRange(value) {
  const date = value.replace(/-/g, "–");
  return /^[A-Za-z0-9,. –]+$/.test(date) ? date : "";
}

function activityData(stats, streak) {
  const number = new Intl.NumberFormat("en-US");
  const metrics = [
    ["Stars", stats.stars],
    ["Commits", stats.commits],
    ["Pull requests", stats.prs],
    ["Issues filed", stats.issues],
    ["Public repositories", stats.repos],
  ].map(([label, count]) => ({ label, value: number.format(count) }));
  return {
    metrics,
    highlights: [
      { label: "Total contributions", value: streak.total, date: dateRange(streak.totalRange), className: "total" },
      { label: "Current streak", value: streak.current, date: dateRange(streak.currentRange), className: "streak current", unit: streak.current === "1" ? "day" : "days" },
      { label: "Longest streak", value: streak.longest, date: dateRange(streak.longestRange), className: "streak longest", unit: streak.longest === "1" ? "day" : "days" },
    ],
  };
}

function documentHtml({ metrics, highlights }, colors, layout, width) {
  const longest = Number(highlights[2].value.replaceAll(",", ""));
  const highlightMarkup = highlights.map(({ label, value, date, className, unit }) => {
    const progress = Math.min(100, 100 * Number(value.replaceAll(",", "")) / Math.max(1, longest));
    return `<div class="${className}">
      <dt class="label">${label}</dt>
      <dd class="headline"><span class="number">${value}</span>${unit ? `<span class="unit">${unit}</span>` : ""}</dd>
      <dd class="period">${date}</dd>
      ${unit ? `<dd class="bar" style="--progress: ${progress}%"></dd>` : ""}
    </div>`;
  }).join("\n");
  const metricMarkup = metrics.map(({ label, value }) => `<div>
    <dt class="label">${label}</dt>
    <dd class="number">${value}</dd>
  </div>`).join("\n");

  const properties = Object.entries(colors).map(([name, value]) => `--${name}: ${value}`).join("; ");
  return `<!doctype html>
<html lang="en" style="${properties}">
<meta charset="utf-8">
<title>GitHub activity</title>
<style>${styles}</style>
<main class="${layout}" style="width: ${width}px">
  <dl class="contributions">${highlightMarkup}</dl>
  <dl class="metrics">${metricMarkup}</dl>
</main>
</html>`;
}

async function captureScreenshot(browser, temporary, name, width, height) {
  const url = pathToFileURL(join(temporary, `${name}.html`)).href;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    // Chrome can exit successfully without writing a screenshot. Never reuse an earlier file.
    const base = join(temporary, `${name}-${attempt}`);
    const png = `${base}.png`;
    const started = Date.now();
    let stderr = "";
    try {
      ({ stderr } = await run(browser, [
        "--headless", "--disable-gpu", "--hide-scrollbars", "--no-first-run",
        "--disable-background-networking", `--user-data-dir=${base}-chrome`,
        "--default-background-color=00000000", `--force-device-scale-factor=${scale}`,
        `--window-size=${width},${height}`, `--screenshot=${png}`, url,
      ], { timeout: 30000, windowsHide: true }));

      const image = await readFile(png);
      if (!image.subarray(0, pngHeader.length).equals(pngHeader) ||
          !image.subarray(-pngEnd.length).equals(pngEnd)) {
        throw new Error(`Invalid or incomplete PNG (${image.length} bytes)`);
      }
      if (image.readUInt32BE(16) !== width * scale || image.readUInt32BE(20) !== height * scale) {
        throw new Error(`Unexpected PNG size: ${image.readUInt32BE(16)}x${image.readUInt32BE(20)}`);
      }
      return image;
    } catch (error) {
      console.warn(`${name} attempt ${attempt}/${maxAttempts} failed after ${Date.now() - started}ms: ${error.message}`);
      if (stderr.trim()) console.warn(stderr.trim());
      if (attempt === maxAttempts) throw error;
      await delay(500 * attempt);
    }
  }
}

export async function renderActivityOverview(stats, streak) {
  const data = activityData(stats, streak);
  const browser = process.env.PROFILE_CHROME || "google-chrome";
  const temporary = await mkdtemp(join(tmpdir(), "ling-profile-"));
  try {
    await mkdir(directory, { recursive: true });
    for (const [theme, colors] of Object.entries(palettes)) {
      for (const [layout, { width, height }] of Object.entries(layouts)) {
        const name = `stacked-${layout}-${theme}`;
        await writeFile(join(temporary, `${name}.html`), documentHtml(data, colors, layout, width));
        const image = await captureScreenshot(browser, temporary, name, width, height);
        await writeFile(join(directory, `${name}.png`), image);
      }
    }
  } finally {
    await rm(temporary, { recursive: true, force: true, maxRetries: 3 });
  }

  const highlights = data.highlights.map(({ label, value, unit, date }) =>
    `${label} ${value}${unit ? ` ${unit}` : ""}${date ? ` (${date})` : ""}`);
  const metrics = data.metrics.map(({ label, value }) => `${value} ${label.toLowerCase()}`);
  const alt = `${highlights.join(". ")}. ${metrics.join(", ")}.`;
  return [
    "<picture>",
    `  <source media="(max-width: 767px) and (prefers-color-scheme: dark)" srcset="./${directory}/stacked-compact-dark.png" width="360" />`,
    `  <source media="(max-width: 767px) and (prefers-color-scheme: light)" srcset="./${directory}/stacked-compact-light.png" width="360" />`,
    `  <source media="(prefers-color-scheme: dark)" srcset="./${directory}/stacked-wide-dark.png" />`,
    `  <img src="./${directory}/stacked-wide-light.png" width="${layouts.wide.width}" alt="${alt}" />`,
    "</picture>",
  ];
}
