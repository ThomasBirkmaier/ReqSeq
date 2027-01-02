// The built pages hold what the page CSP allows (ADR-0020, Response headers): no inline script or style, no asset
// inlined as a `data:` URL, only relative URLs.
import fs from "node:fs";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { PAGES } from "./start-ui.js";

const files = (): string[] =>
  fs
    .readdirSync(PAGES, { recursive: true, encoding: "utf8" })
    .filter((f) => fs.statSync(path.join(PAGES, f)).isFile());

test("the built pages have no inline script or style and inline no asset", () => {
  const html = fs.readFileSync(path.join(PAGES, "index.html"), "utf8");
  expect(html).not.toMatch(/<script(?![^>]*\bsrc=)[^>]*>/);
  expect(html).not.toMatch(/<style\b|\sstyle=|\son[a-z]+=/i);
  expect(html).not.toMatch(/(?:src|href)="\/(?!\/)/);
  for (const file of files().filter((f) => f.endsWith(".css"))) {
    expect(fs.readFileSync(path.join(PAGES, file), "utf8"), file).not.toContain("url(data:");
  }
  // Fonts are woff2 files of their own.
  expect(files().filter((f) => f.endsWith(".woff2")).length).toBeGreaterThan(0);
  expect(files().filter((f) => /\.(?:woff|ttf)$/.test(f))).toEqual([]);
});

const STYLES = path.join(import.meta.dirname, "..", "src", "css");

/** The style sheets of the areas; base.css is the shared one. */
const sheets = (): string[] =>
  fs.readdirSync(STYLES).filter((name) => name.endsWith(".css") && name !== "base.css");

/** The selectors of the rules outside of at-rules. */
const selectors = (css: string): string[] => {
  const out: string[] = [];
  let depth = 0;
  let from = 0;
  const text = css.replace(/\/\*[\s\S]*?\*\//g, "");
  for (let at = 0; at < text.length; at += 1) {
    if (text[at] === "{") {
      if (depth === 0) {
        out.push(...text.slice(from, at).split(","));
      }
      depth += 1;
    } else if (text[at] === "}") {
      depth -= 1;
      from = at + 1;
    }
  }
  return out.map((s) => s.trim()).filter((s) => !s.startsWith("@"));
};

// Every area's style sheet is in one bundle, so a rule for the same selector in two of them applies to the pages of
// both, and the sheet that comes last wins. What several areas share belongs into base.css; the rest stands below a
// class of its area.
test("no two areas style the same selector", () => {
  const owners = new Map<string, Set<string>>();
  for (const sheet of sheets()) {
    for (const selector of selectors(fs.readFileSync(path.join(STYLES, sheet), "utf8"))) {
      owners.set(selector, (owners.get(selector) ?? new Set()).add(sheet));
    }
  }
  expect(
    [...owners].filter(([, in_]) => in_.size > 1).map(([s, in_]) => `${s}: ${[...in_].join(", ")}`),
  ).toEqual([]);
});

// WebKit, and so the app on macOS, can leave a row empty that it skipped while it was out of sight.
test("no style skips content out of sight in WebKit", () => {
  for (const sheet of fs.readdirSync(STYLES).filter((name) => name.endsWith(".css"))) {
    const css = fs.readFileSync(path.join(STYLES, sheet), "utf8");
    const elsewhere =
      /@supports not \(\(-webkit-hyphens: none\) or \(font: -apple-system-body\)\) \{[\s\S]*?\n\}/g;
    expect(css.replace(elsewhere, ""), sheet).not.toMatch(/content-visibility:\s*auto/);
  }
});
