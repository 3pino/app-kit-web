<script lang="ts">
  import CircleCheck from '@lucide/svelte/icons/circle-check';
  import CircleExclamationPoint from '@lucide/svelte/icons/circle-exclamation-point';
  import Wrench from '@lucide/svelte/icons/wrench';
  import Button from '@3pino/ui-kit-web/Button.svelte';
  import SettingRow from '@3pino/ui-kit-web/SettingRow.svelte';
  import StatusLine from '@3pino/ui-kit-web/StatusLine.svelte';
  import { onMount, tick, untrack } from 'svelte';
  import { onForeground } from '../core/foreground';
  import { fixErrorText, SHIZUKU_TEXT, shizukuBackend, type ChecksResult, type SettingId, type SettingsBackend } from './index';

  // Android の権限の確認。「Android の権限」の 1 行（足りないときは circle-exclamation-point）を押すと、項目ごとの確認が開く。
  // 足りないときは、1 つの「修正」のボタン。足りないものは Shizuku を通して付ける（設定画面へは案内しない）。
  // 開いたとき・アプリに戻ったとき・項目が変わったときに確認し直す。Section で包むかどうかは、置く側が決める。
  // Android 以外では置かない。

  let {
    items,
    backend = shizukuBackend,
    notify,
    onchange,
    reveal = false,
  }: {
    /** 確認する設定（上から順に出す）。`id` は tauri-plugin-shizuku の設定の名前 */
    items: { id: SettingId; name: string; description?: string }[];
    /** 確認と「修正」の仕組み（既定は tauri-plugin-shizuku） */
    backend?: SettingsBackend;
    /** 「修正」の結果の表示（トーストなど） */
    notify?: (text: string, kind?: 'info' | 'error') => void;
    /** 確認・「修正」のたびに、結果を受ける（アプリの状態を読み直すなど） */
    onchange?: (result: ChecksResult) => void;
    /** 足りないときは、項目を開いて見える位置まで移動する（ナビの印からたどる画面） */
    reveal?: boolean;
  } = $props();

  let result = $state<ChecksResult | null>(null);
  let fixing = $state(false);
  let failed = $state(false);
  /** 行を押して開いた・閉じたか（押すまでは null） */
  let toggled = $state<boolean | null>(null);
  let element: HTMLElement | undefined = $state();
  let revealed = false;

  const ids = $derived(items.map((i) => i.id));
  const okOf = (id: SettingId): boolean | null => result?.items.find((r) => r.id === id)?.ok ?? null;
  const errorOf = (id: SettingId): string | null =>
    fixErrorText(result?.items.find((r) => r.id === id)?.error ?? null);
  const missing = $derived(ids.some((id) => okOf(id) === false));
  const open = $derived(toggled ?? (reveal && missing));
  const shizukuState = $derived(result?.state ?? null);

  /** 項目を開いて、見える位置まで移動する */
  export async function show(): Promise<void> {
    toggled = true;
    await tick();
    element?.scrollIntoView?.({ block: 'nearest' });
  }

  function take(r: ChecksResult): void {
    result = r;
    onchange?.(r);
  }

  /** 確認し直す（置く側が bind:this で呼んでもよい） */
  export async function refresh(): Promise<void> {
    if (fixing) return;
    try {
      take(await backend.check(ids));
      failed = false;
    } catch {
      failed = true;
      return;
    }
    if (reveal && missing && !revealed) {
      revealed = true;
      await tick();
      element?.scrollIntoView?.({ block: 'nearest' });
    }
  }

  async function fix(): Promise<void> {
    fixing = true;
    try {
      const r = await backend.fix(ids);
      take(r);
      const left = r.items.filter((i) => !i.ok);
      if (left.length === 0) notify?.('修正しました');
      else notify?.(fixErrorText(left[0].error) ?? '修正できませんでした', 'error');
    } catch (e) {
      notify?.(e instanceof Error ? e.message : String(e), 'error');
    } finally {
      fixing = false;
    }
  }

  async function openShizuku(): Promise<void> {
    if (!(await backend.openShizuku())) notify?.('Shizuku を開けませんでした', 'error');
  }

  // 開いたときと、項目が変わったとき
  const key = $derived(ids.join('\n'));
  $effect(() => {
    void key;
    untrack(() => void refresh());
  });
  onMount(() => onForeground(() => void refresh()));
</script>

<div class="setting-checks" bind:this={element}>
  <SettingRow
    name="Android の権限"
    icon={result === null ? undefined : missing ? CircleExclamationPoint : CircleCheck}
    class={result === null ? '' : missing ? 'check-warn' : 'check-ok'}
    onclick={() => (toggled = !open)}
  />
  {#if open}
    {#each items as item (item.id)}
      {@const ok = okOf(item.id)}
      <SettingRow
        name={item.name}
        description={ok === false ? (errorOf(item.id) ?? item.description) : item.description}
        icon={ok === null ? undefined : ok ? CircleCheck : CircleExclamationPoint}
        class={ok === null ? '' : ok ? 'check-ok' : 'check-warn'}
      />
    {/each}
  {/if}

  {#if failed}
    <StatusLine kind="error">確認できませんでした</StatusLine>
  {:else if missing}
    {#if shizukuState && shizukuState !== 'ready' && shizukuState !== 'no_permission'}
      <StatusLine kind="warn">{SHIZUKU_TEXT[shizukuState]}</StatusLine>
    {/if}
    <div class="setting-checks-actions">
      <Button variant="primary" icon={Wrench} disabled={fixing} onclick={fix}>{fixing ? '修正中' : '修正'}</Button>
      {#if result?.manager && (shizukuState === 'not_running' || shizukuState === 'denied' || shizukuState === 'too_old')}
        <Button onclick={openShizuku}>Shizuku を開く</Button>
      {/if}
    </div>
  {/if}
</div>

<style>
  .setting-checks-actions {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-3);
    margin-top: var(--space-3);
  }
</style>
