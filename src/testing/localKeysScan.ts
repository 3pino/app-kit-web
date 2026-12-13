// localStorage の規則を、アプリの試験で止めるための走査（試験だけが使う。Node で動く。画面のコードからは読まない）。
// 規則: 1. 直接の localStorage / sessionStorage は、許した場所だけ（土台の core/storage を通す）。
//       2. コードにある `<接頭辞>.…` のキーは、すべて登録してある（動的なキーは prefix の登録で当てる）。
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { findRegisteredKey, type KeyRule } from '../core/localKeys';

export type SourceFile = { /** srcDir からの相対（区切りは `/`） */ rel: string; text: string };

/**
 * srcDir の下のファイル（`.test.ts` と skipDirs は除く）を読む。既定の拡張子は `.ts`・`.svelte`。
 * skipDirs は srcDir からの相対（例: `test-support`）
 */
export function readSourceFiles(
  srcDir: string,
  opts: { skipDirs?: readonly string[]; extensions?: readonly string[] } = {},
): SourceFile[] {
  const skip = new Set((opts.skipDirs ?? []).map((d) => join(srcDir, d)));
  const exts = opts.extensions ?? ['.ts', '.svelte'];
  const out: SourceFile[] = [];
  const walk = (dir: string): void => {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name);
      if (skip.has(path)) continue;
      if (statSync(path).isDirectory()) walk(path);
      else if (exts.some((e) => name.endsWith(e)) && !name.endsWith('.test.ts')) {
        out.push({ rel: relative(srcDir, path).split('\\').join('/'), text: readFileSync(path, 'utf8') });
      }
    }
  };
  walk(srcDir);
  return out;
}

/** コメントだけの行（`//`・`/*`・`*` で始まる行）は、コードとして数えない */
export function codeLines(text: string): string[] {
  return text.split('\n').filter((l) => !/^\s*(\/\/|\/\*|\*)/.test(l));
}

/** 直接の localStorage・sessionStorage を使っている行（`ファイル: 行`）。allowed（srcDir からの相対）のファイルは除く */
export function directStorageUses(files: readonly SourceFile[], allowed: ReadonlySet<string> = new Set()): string[] {
  return files.flatMap((f) =>
    allowed.has(f.rel) ? [] : codeLines(f.text).filter((l) => /\b(localStorage|sessionStorage)\b/.test(l)).map((l) => `${f.rel}: ${l.trim()}`),
  );
}

/** 文字列の中の、接頭辞（例: `myapp.`）で始まるキーに当たる正規表現。`'myapp.x'`・`"myapp.x"`・`` `myapp.x${…}` `` の、`myapp.x` の部分（2 番目の組） */
function keyLiteral(prefix: string): RegExp {
  const escaped = prefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(['"\`])(${escaped}[A-Za-z0-9_.\\-]*)`, 'g');
}

/** コードの文字列にある、接頭辞で始まるキー（重複なし） */
export function usedKeys(files: readonly SourceFile[], prefix: string): string[] {
  const literal = keyLiteral(prefix);
  const used = new Set<string>();
  for (const f of files) for (const line of codeLines(f.text)) for (const m of line.matchAll(literal)) used.add(m[2]);
  return [...used];
}

/** コードにあるのに、登録に当たらないキー（`ファイル: キー`） */
export function unregisteredKeys(files: readonly SourceFile[], prefix: string, rules: readonly KeyRule[]): string[] {
  const literal = keyLiteral(prefix);
  const missing: string[] = [];
  for (const f of files) {
    for (const line of codeLines(f.text)) {
      for (const m of line.matchAll(literal)) if (!findRegisteredKey(rules, m[2])) missing.push(`${f.rel}: ${m[2]}`);
    }
  }
  return missing;
}

/** 登録に二度入っているキー（prefix の登録は、`prefix:` を付けて区別する） */
export function duplicateKeys(rules: readonly KeyRule[]): string[] {
  const seen = new Set<string>();
  const dup = new Set<string>();
  for (const r of rules) {
    const id = `${r.prefix ? 'prefix:' : ''}${r.key}`;
    if (seen.has(id)) dup.add(id);
    seen.add(id);
  }
  return [...dup];
}
