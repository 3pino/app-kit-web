<script lang="ts">
  import FileText from '@lucide/svelte/icons/file-text';
  import FolderOpen from '@lucide/svelte/icons/folder-open';
  import Plus from '@lucide/svelte/icons/plus';
  import Button from '@3pino/ui-kit-web/Button.svelte';
  import Select from '@3pino/ui-kit-web/Select.svelte';
  import SettingRow from '@3pino/ui-kit-web/SettingRow.svelte';
  import StatusLine from '@3pino/ui-kit-web/StatusLine.svelte';
  import type { ThemeStore } from './theme.svelte';

  // 設定の「全アプリのテーマ」「このアプリのテーマ」の 2 行と、PC の操作。テーマを選択できない所では何も出さない。
  // Section で包むのは置く側
  let { theme }: { theme: ThemeStore } = $props();

  // ファイルの名前には「/」が無いので、テーマの名前と重ならない
  const SAME = '/same';

  const view = $derived(theme.state?.available ? theme.state : null);
  // 選択中のテーマは、ファイルが無い間も一覧に出す
  const names = $derived(
    view ? [...new Set([...view.themes, view.all, view.own ?? ''])].filter((n) => n !== '').sort() : [],
  );
  const options = $derived([{ value: '', label: '標準' }, ...names.map((n) => ({ value: n, label: n }))]);
  const ownOptions = $derived([{ value: SAME, label: '全アプリと同じ' }, ...options]);
  const error = $derived(theme.error ?? view?.error ?? null);
</script>

{#if view}
  <SettingRow name="全アプリのテーマ">
    {#snippet control()}
      <Select label="全アプリのテーマ" value={view.all} {options} onchange={(v) => theme.select('all', v)} />
    {/snippet}
  </SettingRow>
  <SettingRow name="このアプリのテーマ">
    {#snippet control()}
      <Select
        label="このアプリのテーマ"
        value={view.own ?? SAME}
        options={ownOptions}
        onchange={(v) => theme.select('own', v === SAME ? null : v)}
      />
    {/snippet}
  </SettingRow>
  {#if view.editable}
    <div class="theme-actions">
      <Button variant="ghost" icon={Plus} onclick={() => theme.create()}>新しいテーマ</Button>
      <Button variant="ghost" icon={FileText} disabled={!view.applied} onclick={() => theme.openFile()}>ファイルを開く</Button>
      <Button variant="ghost" icon={FolderOpen} onclick={() => theme.openFolder()}>フォルダを開く</Button>
    </div>
  {/if}
  {#if error}
    <StatusLine kind="error">{error}</StatusLine>
  {/if}
{/if}

<style>
  .theme-actions {
    display: flex;
    flex-wrap: wrap;
    justify-content: flex-end;
    gap: var(--space-2);
  }
</style>
