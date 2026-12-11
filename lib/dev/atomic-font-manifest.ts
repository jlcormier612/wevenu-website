import path from "node:path";

type WriteCallback = (error?: NodeJS.ErrnoException | null) => void;

type OutputFileSystem = {
  // Node fs.writeFile accepts several option shapes; the wrapper only
  // needs the callback form used by the webpack output filesystem.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  writeFile?: (...args: any[]) => unknown;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  rename?: (...args: any[]) => unknown;
  __hqAtomicFontManifest?: boolean;
};

type CompilerLike = {
  outputFileSystem?: OutputFileSystem;
  hooks: {
    watchRun: { tap: (name: string, fn: () => void) => void };
    compile: { tap: (name: string, fn: () => void) => void };
  };
};

function isFontManifest(filename: string): boolean {
  return path.basename(filename) === "next-font-manifest.json";
}

/**
 * Webpack writes next-font-manifest.json by truncating the existing file.
 * Readers can observe the empty file and fail the request with invalid JSON.
 * Write a complete temporary file and rename it over the manifest instead.
 */
export function installAtomicFontManifestWrites(compiler: CompilerLike): void {
  const wrap = () => {
    const fs = compiler.outputFileSystem;
    if (!fs?.writeFile || !fs.rename || fs.__hqAtomicFontManifest) return;
    fs.__hqAtomicFontManifest = true;
    const originalWrite = fs.writeFile.bind(fs);
    const rename = fs.rename.bind(fs);
    fs.writeFile = (filename, data, optionsOrCallback, callback) => {
      const done = typeof optionsOrCallback === "function"
        ? optionsOrCallback as WriteCallback
        : callback;
      const options = typeof optionsOrCallback === "function" ? undefined : optionsOrCallback;
      if (!isFontManifest(String(filename)) || typeof done !== "function") {
        originalWrite(filename, data, optionsOrCallback, callback);
        return;
      }
      const target = String(filename);
      const temp = `${target}.${process.pid}.${Date.now()}.tmp`;
      originalWrite(temp, data, options, (error: NodeJS.ErrnoException | null) => {
        if (error) {
          done(error);
          return;
        }
        rename(temp, target, (renameError: NodeJS.ErrnoException | null) => {
          if (renameError) {
            originalWrite(target, data, options, done);
            return;
          }
          done(null);
        });
      });
    };
  };

  compiler.hooks.watchRun.tap("AtomicNextFontManifest", wrap);
  compiler.hooks.compile.tap("AtomicNextFontManifest", wrap);
}
