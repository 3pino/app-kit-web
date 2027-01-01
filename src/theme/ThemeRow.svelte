<script lang="ts">
  import Paintbrush from '@lucide/svelte/icons/paintbrush';
  import SettingRow from '@3pino/ui-kit-web/SettingRow.svelte';
  import type { ThemeStore } from './theme.svelte';

  // 設定の「テーマ」の行。右に、使っているテーマの名前。押したときの操作（ThemePage を開くなど）は onclick で受け取る。
  // テーマを選択できない所では何も出さない
  let { theme, onclick }: { theme: ThemeStore; onclick: () => void } = $props();

  const view = $derived(theme.state?.available ? theme.state : null);
</script>

{#if view}
  <SettingRow name="テーマ" icon={Paintbrush} {onclick}>
    {#snippet control()}
      <span class="theme-current">{view.applied.join('、') || '標準'}</span>
    {/snippet}
  </SettingRow>
{/if}

<style>
  .theme-current {
    max-width: min(16em, 45vw);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    color: var(--text-muted);
  }
</style>
