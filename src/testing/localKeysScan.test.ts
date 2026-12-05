import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { codeLines, directStorageUses, duplicateKeys, readSourceFiles, unregisteredKeys, usedKeys } from './localKeysScan';

function project(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), 'scan-'));
  for (const [rel, text] of Object.entries(files)) {
    const path = join(dir, rel);
    mkdirSync(join(path, '..'), { recursive: true });
    writeFileSync(path, text);
  }
  return dir;
}

describe('readSourceFiles', () => {
  it('.ts と .svelte を読む。試験・skipDirs・ほかの拡張子は読まない', () => {
    const dir = project({
      'lib/a.ts': 'a',
      'App.svelte': 'b',
      'lib/a.test.ts': 'c',
      'test-support/h.ts': 'd',
      'readme.md': 'e',
    });
    const rels = readSourceFiles(dir, { skipDirs: ['test-support'] }).map((f) => f.rel).sort();
    expect(rels).toEqual(['App.svelte', 'lib/a.ts']);
  });
});

describe('codeLines', () => {
  it('コメントだけの行は、コードに数えない', () => {
    expect(codeLines('// a\n/* b\n * c\nx = 1; // d\n  // e')).toEqual(['x = 1; // d']);
  });
});

describe('directStorageUses', () => {
  const files = [
    { rel: 'lib/a.ts', text: '// localStorage の説明\nlocalStorage.getItem("k");' },
    { rel: 'lib/desktop.ts', text: 'window.localStorage' },
    { rel: 'lib/b.ts', text: 'const x = 1;' },
  ];
  it('コメント以外の使いを返す', () => {
    expect(directStorageUses(files)).toEqual(['lib/a.ts: localStorage.getItem("k");', 'lib/desktop.ts: window.localStorage']);
  });
  it('許したファイルは除く', () => {
    expect(directStorageUses(files, new Set(['lib/desktop.ts']))).toEqual(['lib/a.ts: localStorage.getItem("k");']);
  });
});

describe('キーの走査', () => {
  const files = [{ rel: 'a.ts', text: "get('app.one'); get(\"app.two\"); get(`app.draft.${id}`); get('other.x');\n// 'app.comment'" }];
  const rules = [{ key: 'app.one' }, { key: 'app.draft.', prefix: true as const }];

  it('使っているキーを、接頭辞で拾う（コメントは除く。接頭辞の `.` は文字として扱う）', () => {
    expect(usedKeys(files, 'app.')).toEqual(['app.one', 'app.two', 'app.draft.']);
    expect(usedKeys([{ rel: 'x.ts', text: "'appxone'" }], 'app.')).toEqual([]);
  });

  it('登録に無いキーを返す', () => {
    expect(unregisteredKeys(files, 'app.', rules)).toEqual(['a.ts: app.two']);
    expect(unregisteredKeys(files, 'app.', [...rules, { key: 'app.two' }])).toEqual([]);
  });

  it('二度入っている登録を返す（prefix とそうでないものは別）', () => {
    expect(duplicateKeys([{ key: 'a' }, { key: 'a', prefix: true }, { key: 'b' }])).toEqual([]);
    expect(duplicateKeys([{ key: 'a' }, { key: 'a' }, { key: 'b', prefix: true }, { key: 'b', prefix: true }])).toEqual(['a', 'prefix:b']);
  });
});
