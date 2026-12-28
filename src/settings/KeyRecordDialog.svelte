<script lang="ts" module>
  /** Enter・Esc を長押しと数えるまでの時間（ms）。ボタンが塗られきるまでの時間 */
  export const KEY_RECORD_HOLD_MS = 600;
</script>

<script lang="ts">
  import { onMount, type Snippet } from 'svelte';
  import Modal from '@3pino/ui-kit-web/Modal.svelte';
  import Button from '@3pino/ui-kit-web/Button.svelte';
  import { resetHotkeySequence } from '../core/hotkeys';

  // キーを記録するダイアログ: 記録した並びと、「クリア」「キャンセル」「記録終了」。
  // 何を記録して、どう並べるかは、使う側が決める（押した・離したを onkeydown・onkeyup で受け取り、children で並びを描く）。
  // 開いているあいだ、キーはすべてここで受けて、他の操作には渡さない。押しっぱなしの繰り返しは渡さない。
  // Enter・Esc だけを押して、ボタンが塗られきってから離すと、「記録終了」「キャンセル」になる。
  // それ以外は、Enter・Esc も他のキーと同じに使う側へ渡す（短く押す・修飾キーと押す・押しながら他のキーを押す）。
  // 判定は離したときなので、長く押しながら使うキーにもできる。

  let {
    title,
    help = 'Enter の長押しで記録終了、Esc の長押しでキャンセルします。',
    empty,
    blocked = false,
    onkeydown,
    onkeyup,
    onblur,
    onfinish,
    oncancel,
    onreset,
    width = 460,
    children,
    extra,
  }: {
    title: string;
    help?: string;
    /** まだ何も記録していない（「記録終了」「クリア」を押せない） */
    empty: boolean;
    /** 記録はあるが、このままでは確定できない（理由は、使う側が extra に出す） */
    blocked?: boolean;
    onkeydown: (e: KeyboardEvent) => void;
    onkeyup?: (e: KeyboardEvent) => void;
    /** ウィンドウが外れた（離したことが届かないので、使う側は押しているキーを忘れる） */
    onblur?: () => void;
    onfinish: () => void;
    oncancel: () => void;
    /** 記録を最初からにする */
    onreset: () => void;
    width?: number;
    /** 記録した並び */
    children: Snippet;
    /** 並びの下に足す、アプリごとの内容 */
    extra?: Snippet;
  } = $props();

  /** 長押しの判定中の Enter・Esc（ボタンを塗る） */
  let holding = $state<'Enter' | 'Escape' | null>(null);
  /** その押下。まだ使う側に渡していない */
  let waiting: { id: string; down: KeyboardEvent; full: boolean } | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  /** 使う側に渡して、まだ離していないキー */
  const pressed = new Set<string>();

  const idOf = (e: KeyboardEvent): string => (e.code && e.code !== 'Unidentified' ? e.code : e.key);
  const isPlain = (e: KeyboardEvent): boolean => !e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey;
  const finishable = $derived(!empty && !blocked);

  function finish(): void {
    if (finishable) onfinish();
  }

  function stopWaiting(): void {
    clearTimeout(timer);
    waiting = null;
    holding = null;
  }

  function pass(e: KeyboardEvent): void {
    pressed.add(idOf(e));
    onkeydown(e);
  }

  function handleDown(e: KeyboardEvent): void {
    e.preventDefault();
    e.stopPropagation();
    if (e.isComposing || e.keyCode === 229 || e.repeat) return;
    if (waiting) {
      // 押しながら他のキーを押した: 長押しではなく、押しながら使うキー
      const first = waiting.down;
      stopWaiting();
      pass(first);
    } else if ((e.key === 'Enter' || e.key === 'Escape') && isPlain(e) && pressed.size === 0) {
      const current = { id: idOf(e), down: e, full: false };
      waiting = current;
      holding = e.key;
      timer = setTimeout(() => (current.full = true), KEY_RECORD_HOLD_MS);
      return;
    }
    pass(e);
  }

  function handleUp(e: KeyboardEvent): void {
    e.preventDefault();
    e.stopPropagation();
    if (waiting && waiting.id === idOf(e)) {
      const { down, full } = waiting;
      stopWaiting();
      if (full) {
        if (down.key === 'Enter') finish();
        else oncancel();
        return;
      }
      pass(down);
    }
    pressed.delete(idOf(e));
    onkeyup?.(e);
  }

  function handleBlur(): void {
    stopWaiting();
    pressed.clear();
    onblur?.();
  }

  onMount(() => {
    // 押しかけの並びは、ダイアログを開いたら続けない
    resetHotkeySequence();
    window.addEventListener('keydown', handleDown, true);
    window.addEventListener('keyup', handleUp, true);
    window.addEventListener('blur', handleBlur);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('keydown', handleDown, true);
      window.removeEventListener('keyup', handleUp, true);
      window.removeEventListener('blur', handleBlur);
    };
  });
</script>

<Modal {title} onclose={oncancel} {width}>
  <p class="muted key-rec-help">{help}</p>
  <div class="key-rec-seq" role="status" aria-live="polite">
    {#if empty}
      <span class="muted">キーを押してください…</span>
    {:else}
      {@render children()}
    {/if}
  </div>
  {@render extra?.()}
  <div class="modal-actions key-rec-actions" style:--key-rec-hold="{KEY_RECORD_HOLD_MS}ms">
    <Button class="key-rec-reset" disabled={empty} onclick={onreset}>クリア</Button>
    <Button class="key-rec-btn {holding === 'Escape' ? 'key-rec-holding' : ''}" onclick={oncancel}>キャンセル</Button>
    <Button class="key-rec-btn {holding === 'Enter' ? 'key-rec-holding' : ''}" variant="primary" disabled={!finishable} onclick={finish}
      >記録終了</Button
    >
  </div>
</Modal>

<style>
  .key-rec-help {
    margin: 0 0 var(--space-3);
    font-size: var(--fs-sm);
  }
  .key-rec-seq {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--space-2);
    min-height: 2.4em;
    padding: var(--space-2);
    border: 1px solid var(--border, currentColor);
    border-radius: var(--radius-md, 6px);
  }
  .key-rec-actions {
    gap: var(--space-2);
    margin-top: var(--space-3);
  }
  .key-rec-actions :global(.key-rec-reset) {
    margin-right: auto;
  }
  /* Enter・Esc を長押ししている間、対応するボタンが左から徐々に明るくなる */
  .key-rec-actions :global(.key-rec-btn) {
    position: relative;
    overflow: hidden;
  }
  .key-rec-actions :global(.key-rec-holding)::before {
    content: '';
    position: absolute;
    inset: 0;
    width: 0;
    background: color-mix(in oklab, #fff 38%, transparent);
    pointer-events: none;
    animation: key-rec-fill var(--key-rec-hold) linear forwards;
  }
  @keyframes key-rec-fill {
    to {
      width: 100%;
    }
  }
</style>
