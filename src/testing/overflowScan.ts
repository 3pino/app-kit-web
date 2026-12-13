// Source scan for tests: catches custom scrollable overflow CSS declarations that should use .scroll / .scroll-x.
import { readSourceFiles, type SourceFile } from './localKeysScan';

const SCROLL_OVERFLOW_RE = /\boverflow(?:-[xy])?\s*:\s*(?:auto|scroll)\b/i;

/** Replaces block comments with spaces while preserving newlines so reported line numbers stay accurate. */
function stripBlockComments(text: string): string {
  return text.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '));
}

/** Finds custom `overflow(-[xy]): auto|scroll` declarations across the given source files (`rel:line: text`). */
export function scrollOverflowUses(files: readonly SourceFile[]): string[] {
  const hits: string[] = [];
  for (const f of files) {
    const lines = stripBlockComments(f.text).split('\n');
    lines.forEach((line, i) => {
      if (SCROLL_OVERFLOW_RE.test(line)) hits.push(`${f.rel}:${i + 1}: ${line.trim()}`);
    });
  }
  return hits;
}

/** Reads `.svelte` and `.css` files under `srcDir` and returns any custom scrollable overflow declarations. */
export function findScrollOverflows(srcDir: string, opts: { skipDirs?: readonly string[] } = {}): string[] {
  const files = readSourceFiles(srcDir, { ...opts, extensions: ['.svelte', '.css'] });
  return scrollOverflowUses(files);
}
