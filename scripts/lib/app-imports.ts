// Lets plain `node` run scripts that import the app's own modules (INTAKE-5): `@/x` resolves to
// `src/x`, extensionless relative imports find their `.ts` file, and `server-only` (which throws
// outside the Next.js server) becomes an empty module. Use: node --import ./scripts/lib/app-imports.ts.
import { existsSync } from "node:fs";
import { registerHooks } from "node:module";
import { dirname, join, resolve as resolvePath } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const SRC = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "src");
const EMPTY = "data:text/javascript,export {};";

function withExtension(path: string): string | null {
  for (const candidate of [path, `${path}.ts`, `${path}.tsx`, join(path, "index.ts")]) {
    if (existsSync(candidate) && !candidate.endsWith("/")) {
      if (candidate === path && !/\.(ts|tsx|js|mjs|json)$/.test(path)) continue;
      return candidate;
    }
  }
  return null;
}

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "server-only") return { url: EMPTY, shortCircuit: true };
    if (specifier.startsWith("@/")) {
      const found = withExtension(join(SRC, specifier.slice(2)));
      if (found) return { url: pathToFileURL(found).href, shortCircuit: true };
    }
    if (
      (specifier.startsWith("./") || specifier.startsWith("../")) &&
      context.parentURL?.startsWith("file:")
    ) {
      const base = dirname(fileURLToPath(context.parentURL));
      const found = withExtension(resolvePath(base, specifier));
      if (found) return { url: pathToFileURL(found).href, shortCircuit: true };
    }
    return nextResolve(specifier, context);
  },
});
