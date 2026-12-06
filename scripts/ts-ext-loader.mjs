import fs from 'node:fs';
import { registerHooks } from 'node:module';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/**
 * Append .ts to bare relative imports for our TypeScript scripts.
 * Also resolve `@/` to the repo root (matches tsconfig paths).
 * Never rewrite node_modules (e.g. @supabase/functions-js require('./FunctionsClient')).
 */
registerHooks({
  resolve(specifier, context, nextResolve) {
    const parent = context.parentURL ?? '';
    if (/[/\\]node_modules[/\\]/.test(parent)) {
      return nextResolve(specifier, context);
    }
    if (specifier.startsWith('@/')) {
      const abs = path.join(ROOT, specifier.slice(2));
      if (/\.[a-z]+$/i.test(abs)) {
        return nextResolve(pathToFileURL(abs).href, context);
      }
      // Prefer explicit file, then directory index (matches TS path aliases).
      const asFile = `${abs}.ts`;
      const asIndex = path.join(abs, 'index.ts');
      const target = fs.existsSync(asFile) ? asFile : asIndex;
      return nextResolve(pathToFileURL(target).href, context);
    }
    if (specifier.startsWith('.') && !/\.[a-z]+$/i.test(specifier)) {
      return nextResolve(`${specifier}.ts`, context);
    }
    return nextResolve(specifier, context);
  },
});
