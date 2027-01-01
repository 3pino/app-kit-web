<script lang="ts">
  import FolderOpen from '@lucide/svelte/icons/folder-open';
  import GripVertical from '@lucide/svelte/icons/grip-vertical';
  import Pencil from '@lucide/svelte/icons/pencil';
  import Plus from '@lucide/svelte/icons/plus';
  import Button from '@3pino/ui-kit-web/Button.svelte';
  import Divider from '@3pino/ui-kit-web/Divider.svelte';
  import IconButton from '@3pino/ui-kit-web/IconButton.svelte';
  import Page from '@3pino/ui-kit-web/Page.svelte';
  import SegmentedButton from '@3pino/ui-kit-web/SegmentedButton.svelte';
  import SettingRow from '@3pino/ui-kit-web/SettingRow.svelte';
  import SortableList from '@3pino/ui-kit-web/SortableList.svelte';
  import StatusLine from '@3pino/ui-kit-web/StatusLine.svelte';
  import Toggle from '@3pino/ui-kit-web/Toggle.svelte';
  import { moveItem } from '@3pino/ui-kit-web/sortable';
  import type { Snippet } from 'svelte';
  import type { ThemeChange, ThemeScope, ThemeStore } from './theme.svelte';

  // テーマの画面。「全アプリ」と「このアプリ」を切り替えて、使うテーマと順番を選ぶ。
  // children は、一覧の下に置くアプリごとの表示（ウィンドウの外に描く物の見本など）。
  let { theme, onback, children }: { theme: ThemeStore; onback: () => void; children?: Snippet } = $props();

  let tab = $state<ThemeScope>('all');
  // 並べ替えた直後から、返り値が届くまでの並び
  let moved = $state<string[] | null>(null);
  // 失敗した操作のあと、スイッチを作り直して実際の状態に戻す
  let failures = $state(0);

  const view = $derived(theme.state?.available ? theme.state : null);
  const same = $derived(tab === 'own' && view?.own === null);
  const on = $derived((tab === 'own' ? view?.own : null) ?? view?.all ?? []);
  const items = $derived(moved ?? view?.themes ?? []);
  const error = $derived(theme.error ?? view?.error ?? null);

  async function change(next: ThemeChange) {
    if (!(await theme.change(next))) failures++;
  }

  function set(name: string, value: boolean) {
    void change({ kind: 'set', scope: tab, theme: name, on: value });
  }

  async function move(name: string, to: number) {
    moved = moveItem(items, items.indexOf(name), to);
    await change({ kind: 'order', order: moved });
    moved = null;
  }
</script>

<Page title="テーマ" {onback}>
  {#if view}
    <SegmentedButton
      label="対象"
      bind:value={tab}
      options={[
        { value: 'all', label: '全アプリ' },
        { value: 'own', label: 'このアプリ' },
      ]}
    />
    {#key failures}
      <div class="theme-choices">
        {#if tab === 'own'}
          <SettingRow name="全アプリと同じ">
            {#snippet control()}
              <Toggle
                label="全アプリと同じ"
                checked={view.own === null}
                onchange={(value) => change({ kind: 'same', same: value })}
              />
            {/snippet}
          </SettingRow>
          <Divider />
        {/if}
        <div class="theme-list" class:theme-list-off={same} inert={same}>
          <SortableList {items} getId={(name) => name} getLabel={(name) => name} onmove={move}>
            {#snippet row(name)}
              <div class="setting-row theme-item">
                <span class="theme-grip" data-sortable-handle aria-hidden="true"><GripVertical size={16} /></span>
                <button type="button" class="theme-name" onclick={() => set(name, !on.includes(name))}>{name}</button>
                {#if view.editable && !view.missing.includes(name)}
                  <IconButton label="{name}を編集" icon={Pencil} onclick={() => theme.openFile(name)} />
                {/if}
                <Toggle label={name} checked={on.includes(name)} onchange={(value) => set(name, value)} />
              </div>
            {/snippet}
          </SortableList>
        </div>
      </div>
    {/key}
    {#if view.editable}
      <div class="theme-actions">
        <Button variant="ghost" icon={Plus} onclick={() => theme.create(tab)}>新しいテーマ</Button>
        <Button variant="ghost" icon={FolderOpen} onclick={() => theme.openFolder()}>フォルダを開く</Button>
      </div>
    {/if}
    {#if error}
      <StatusLine kind="error">{error}</StatusLine>
    {/if}
    {@render children?.()}
  {/if}
</Page>

<style>
  .theme-choices {
    display: flex;
    flex-direction: column;
    gap: var(--space-4);
  }
  .theme-list-off {
    opacity: 0.45;
  }
  .theme-item {
    flex-wrap: nowrap;
    column-gap: var(--space-5);
  }
  /* 触るとすぐ並べ替える（タッチで、ページはスクロールしない） */
  .theme-grip {
    display: grid;
    place-items: center;
    align-self: stretch;
    flex: none;
    padding: 0 var(--space-2);
    color: var(--text-muted);
    touch-action: none;
  }
  .theme-name {
    flex: 1;
    min-width: 0;
    align-self: stretch;
    padding: var(--space-5) 0;
    overflow: hidden;
    border: none;
    background: none;
    color: inherit;
    font: inherit;
    text-align: left;
    text-overflow: ellipsis;
    white-space: nowrap;
    cursor: pointer;
  }
  .theme-actions {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-2);
  }
</style>
