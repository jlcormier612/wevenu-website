import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import fs from "node:fs";

import { installAtomicFontManifestWrites } from "./atomic-font-manifest.ts";

describe("atomic next font manifest writes", () => {
  it("replaces the font manifest without leaving an empty file", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "hq-font-manifest-"));
    const target = path.join(dir, "next-font-manifest.json");
    writeFileSync(target, '{"pages":{}}');

    const compiler = {
      outputFileSystem: fs,
      hooks: {
        watchRun: { tap: (_name: string, fn: () => void) => fn() },
        compile: { tap: () => undefined },
      },
    };
    installAtomicFontManifestWrites(compiler);

    const seen: number[] = [];
    const timer = setInterval(() => {
      try {
        seen.push(readFileSync(target, "utf8").length);
      } catch {
        seen.push(-1);
      }
    }, 1);

    await new Promise<void>((resolve, reject) => {
      compiler.outputFileSystem.writeFile(target, '{"pages":{"/":[]},"app":{}}', (error) => {
        if (error) reject(error);
        else resolve();
      });
    });
    clearInterval(timer);

    assert.equal(readFileSync(target, "utf8"), '{"pages":{"/":[]},"app":{}}');
    assert.equal(seen.includes(0), false);
  });
});
