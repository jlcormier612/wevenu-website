/**
 * Buttons must not appear only on hover: a phone or tablet has no hover, and
 * on a computer nobody knows to look for them.
 */
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";

/** Decoration on something that is already clickable, not a control of its own. */
const DECORATION = [
  "pointer-events-none",
  '<span className="text-[10px] font-medium opacity-0 group-hover:opacity-100',
];

function tsxFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return tsxFiles(path);
    return path.endsWith(".tsx") ? [path] : [];
  });
}

describe("hover-only controls", () => {
  it("shows every button without hovering", () => {
    const hidden = [...tsxFiles("components"), ...tsxFiles("app")].flatMap((file) =>
      readFileSync(file, "utf8").split("\n").flatMap((line, i) => {
        const hoverOnly = (/opacity-0\b/.test(line) && /group-hover:opacity-100/.test(line))
          || /\bhidden group-hover:(flex|block|inline)/.test(line);
        return hoverOnly && !DECORATION.some((d) => line.includes(d)) ? [`${file}:${i + 1}`] : [];
      }));
    assert.deepEqual(hidden, []);
  });
});
