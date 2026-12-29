<script lang="ts">
  import Check from '@lucide/svelte/icons/check';
  import Laptop from '@lucide/svelte/icons/laptop';
  import Minus from '@lucide/svelte/icons/minus';
  import Monitor from '@lucide/svelte/icons/monitor';
  import Server from '@lucide/svelte/icons/server';
  import Smartphone from '@lucide/svelte/icons/smartphone';
  import Waypoints from '@lucide/svelte/icons/waypoints';
  import X from '@lucide/svelte/icons/x';
  import Button from '@3pino/ui-kit-web/Button.svelte';
  import Loader from '@3pino/ui-kit-web/Loader.svelte';
  import type { ConnectionView } from './index';

  // 画面の中央に出す接続の状態: 題、2 行目、経路（このデバイス → Pinohub → サーバーのデバイス → サーバー）、ボタン。
  // 中身は pinohub/index の blockedView・causeView か、アプリが作る ConnectionView。縦に並ぶ親の残りを占める。

  let {
    view,
    onaction,
    class: className = '',
  }: {
    view: ConnectionView;
    /** ボタンを押した */
    onaction?: () => void;
    class?: string;
  } = $props();

  const icons = { phone: Smartphone, laptop: Laptop, pinohub: Waypoints, host: Monitor, server: Server };
  const marks = { ok: Check, bad: X, unknown: Minus };
</script>

<div class="connection-state scroll {className}" class:busy={view.busy} role="status">
  {#if view.busy}
    <Loader size={24} label="" />
    <span>{view.title}</span>
  {:else}
    <h2>{view.title}</h2>
    {#if view.detail}
      <p>{view.detail}</p>
    {/if}
    {#if view.path}
      <ol>
        {#each view.path as node (node.name)}
          {@const Icon = icons[node.icon]}
          {@const Mark = marks[node.kind]}
          <li class={node.kind}>
            <span class="icon-ring"><Icon size={16} aria-hidden="true" /></span>
            <span class="text">
              <span class="name">{node.name}</span>
              <span class="state">{node.state}</span>
            </span>
            <span class="mark"><Mark size={16} aria-hidden="true" /></span>
          </li>
        {/each}
      </ol>
    {/if}
    {#if view.action}
      <Button variant="primary" onclick={onaction}>{view.action}</Button>
    {/if}
  {/if}
</div>

<style>
  .connection-state {
    flex: 1;
    min-height: 0;
    height: 100%;
    box-sizing: border-box;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: safe center;
    gap: var(--space-6);
    padding: var(--space-5) var(--space-7);
  }
  .busy {
    gap: var(--space-4);
    color: var(--text-muted);
    font-size: var(--fs-base);
    /* いつ出すかは、置く側が決める。題と同時に出す */
    --loader-delay: 0ms;
  }
  h2,
  p {
    margin: 0;
    text-align: center;
    text-wrap: balance;
    word-break: auto-phrase;
  }
  h2 {
    font-size: var(--fs-lg);
    line-height: 1.45;
  }
  p {
    margin-top: calc(-1 * var(--space-4));
    color: var(--text-muted);
    font-size: var(--fs-sm);
  }
  ol {
    list-style: none;
    margin: 0;
    padding: 0;
    width: 100%;
    max-width: 270px;
    text-align: left;
  }
  li {
    position: relative;
    display: flex;
    align-items: center;
    gap: var(--space-6);
    padding: var(--space-2) 0;
  }
  li + li::before {
    content: '';
    position: absolute;
    left: 15px;
    top: calc(-1 * var(--space-2));
    height: calc(var(--space-2) * 2);
    width: 2px;
    background: var(--border);
  }
  li.ok::before {
    background: var(--success);
  }
  .icon-ring {
    flex: none;
    display: grid;
    place-items: center;
    width: 32px;
    height: 32px;
    box-sizing: border-box;
    border-radius: 50%;
    border: 2px solid var(--border);
    color: var(--text-muted);
  }
  .ok .icon-ring {
    border-color: var(--success);
    color: var(--success);
  }
  .bad .icon-ring {
    border-color: var(--danger);
    color: var(--danger);
    background: color-mix(in oklch, var(--danger) 14%, transparent);
  }
  .text {
    flex: 1;
    min-width: 0;
    line-height: 1.35;
  }
  .name,
  .state {
    display: block;
  }
  .name {
    font-size: var(--fs-base);
  }
  .state {
    color: var(--text-muted);
    font-size: var(--fs-sm);
  }
  .bad .state {
    color: var(--danger);
    font-weight: 700;
  }
  .unknown .name {
    color: var(--text-muted);
  }
  .mark {
    flex: none;
    display: grid;
    place-items: center;
    width: 18px;
    color: var(--text-muted);
  }
  .ok .mark {
    color: var(--success);
  }
  .bad .mark {
    color: var(--danger);
  }
</style>
