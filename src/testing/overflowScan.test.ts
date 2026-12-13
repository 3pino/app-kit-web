import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { findScrollOverflows, scrollOverflowUses } from './overflowScan';

function project(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), 'overflow-scan-'));
  for (const [rel, text] of Object.entries(files)) {
    const path = join(dir, rel);
    mkdirSync(join(path, '..'), { recursive: true });
    writeFileSync(path, text);
  }
  return dir;
}

describe('scrollOverflowUses', () => {
  it('flags overflow / overflow-x / overflow-y set to auto or scroll while allowing hidden, visible, and wrap', () => {
    const hits = scrollOverflowUses([
      {
        rel: 'A.svelte',
        text: [
          '<style>',
          '  /* overflow-y: auto; */',
          '  .a { overflow: hidden; overflow-wrap: anywhere; overflow-y: hidden; }',
          '  .b { overflow-y: auto; }',
          '  .c { overflow-x: scroll; }',
          '  .d { overflow: auto; }',
          '</style>',
        ].join('\n'),
      },
    ]);
    expect(hits).toEqual([
      'A.svelte:4: .b { overflow-y: auto; }',
      'A.svelte:5: .c { overflow-x: scroll; }',
      'A.svelte:6: .d { overflow: auto; }',
    ]);
  });
});

describe('findScrollOverflows', () => {
  it('scans .svelte and .css files and skips skipDirs', () => {
    const dir = project({
      'app.css': '.ok { overflow: hidden; }\n.bad { overflow-y: auto; }',
      'Comp.svelte': '<style>.x { overflow-x: auto; }</style>',
      'test-support/Stub.svelte': '<style>.ignored { overflow: auto; }</style>',
      'lib/helper.ts': 'const s = "overflow: auto;";',
    });
    expect(findScrollOverflows(dir, { skipDirs: ['test-support'] })).toEqual([
      'Comp.svelte:1: <style>.x { overflow-x: auto; }</style>',
      'app.css:2: .bad { overflow-y: auto; }',
    ]);
  });
});
