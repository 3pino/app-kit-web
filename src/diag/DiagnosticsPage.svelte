<script lang="ts">
  import ArrowLeft from '@lucide/svelte/icons/arrow-left';
  import Copy from '@lucide/svelte/icons/copy';
  import Download from '@lucide/svelte/icons/download';
  import Send from '@lucide/svelte/icons/send';
  import Share2 from '@lucide/svelte/icons/share-2';
  import Trash2 from '@lucide/svelte/icons/trash-2';
  import Button from '@3pino/ui-kit-web/Button.svelte';
  import IconButton from '@3pino/ui-kit-web/IconButton.svelte';
  import Modal from '@3pino/ui-kit-web/Modal.svelte';
  import PanelBar from '@3pino/ui-kit-web/PanelBar.svelte';
  import StatusLine from '@3pino/ui-kit-web/StatusLine.svelte';
  import { onMount, type Snippet } from 'svelte';
  import { copyText } from '../core/clipboard';
  import { isAndroid } from '../core/platform';
  import { diagBackend, formatBytes, sendErrorText } from './client';
  import type { DiagBackend, DiagProgress, DiagReportPreview, DiagServerStatus } from './types';

  type NotifyFn = (text: string, kind?: 'info' | 'error', action?: { label: string; run: () => void }) => void;

  let {
    backend = diagBackend,
    android = isAndroid(),
    notify,
    onback,
    extra,
  }: {
    backend?: DiagBackend;
    android?: boolean;
    notify?: NotifyFn;
    onback?: () => void;
    /** Optional app-specific rows rendered below the preview (e.g. Pinohub external IP check). */
    extra?: Snippet;
  } = $props();

  let preview = $state<DiagReportPreview | null>(null);
  let serverStatus = $state<DiagServerStatus>({ configured: false, supported: false, offline: false });
  let progress = $state<DiagProgress>({ active: false, percent: null, label: '' });
  let building = $state(false);
  let buildFailed = $state(false);
  let sending = $state(false);
  let exporting = $state(false);
  let clearing = $state(false);
  let confirmOpen = $state(false);

  const canSend = $derived(serverStatus.configured && serverStatus.supported && !serverStatus.offline);
  const busy = $derived(building || sending || exporting || clearing);
  const hasReport = $derived(preview !== null);

  let sendLock = false;
  let pollTimer: ReturnType<typeof setInterval> | null = null;
  let destroyed = false;

  function stopPolling(): void {
    if (pollTimer !== null) {
      clearInterval(pollTimer);
      pollTimer = null;
    }
  }

  /** Rebuilds the report preview and refreshes server upload availability. */
  export async function refresh(): Promise<void> {
    if (building || sending || clearing) return;
    building = true;
    buildFailed = false;
    progress = { active: true, percent: null, label: '作成中' };

    void backend
      .serverStatus()
      .then((s) => {
        if (!destroyed) serverStatus = s;
      })
      .catch(() => {
        if (!destroyed) serverStatus = { configured: false, supported: false, offline: false };
      });

    stopPolling();
    pollTimer = setInterval(() => {
      void backend
        .progress()
        .then((p) => {
          if (!destroyed && building) progress = p;
        })
        .catch(() => {});
    }, 250);

    try {
      const built = await backend.build();
      if (!destroyed) {
        preview = built;
      }
    } catch {
      if (!destroyed) {
        preview = null;
        buildFailed = true;
        notify?.('作成できませんでした', 'error');
      }
    } finally {
      stopPolling();
      if (!destroyed) {
        building = false;
        progress = { active: false, percent: null, label: '' };
      }
    }
  }

  async function sendReport(): Promise<void> {
    if (!preview || sendLock || !canSend) return;
    sendLock = true;
    sending = true;
    try {
      const res = await backend.send(preview.reportId);
      notify?.(`送信しました #${res.id}`);
    } catch (err) {
      notify?.(sendErrorText(err), 'error');
    } finally {
      sendLock = false;
      sending = false;
    }
  }

  async function exportReport(): Promise<void> {
    if (!preview || exporting || building || clearing) return;
    exporting = true;
    try {
      if (android) {
        await backend.share(preview.reportId);
      } else {
        await backend.save(preview.reportId);
        notify?.('保存しました', 'info', {
          label: '開く',
          run: () => {
            void backend.openSaved().catch(() => {});
          },
        });
      }
    } catch {
      notify?.(android ? '共有できませんでした' : '保存できませんでした', 'error');
    } finally {
      exporting = false;
    }
  }

  async function copyReport(): Promise<void> {
    if (!preview || building) return;
    // Copy the exact preview string synchronously within the click handler.
    const ok = await copyText(preview.text);
    if (ok) notify?.('コピーしました');
    else notify?.('コピーできませんでした', 'error');
  }

  async function clearLogs(): Promise<void> {
    confirmOpen = false;
    if (clearing || building || sending) return;
    clearing = true;
    try {
      await backend.clear();
      preview = null;
      notify?.('削除しました');
    } catch {
      notify?.('削除できませんでした', 'error');
    } finally {
      clearing = false;
    }
    if (!destroyed) {
      await refresh();
    }
  }

  onMount(() => {
    void refresh();
    return () => {
      destroyed = true;
      stopPolling();
    };
  });
</script>

<div class="page diag-page">
  <PanelBar class={onback ? 'has-back' : ''}>
    {#if onback}
      <IconButton label="戻る" onclick={onback}>
        <ArrowLeft size={20} />
      </IconButton>
    {/if}
    <h1 class="page-title">診断ログ</h1>
    {#snippet actions()}
      <IconButton
        label="診断ログを削除"
        disabled={busy}
        onclick={() => {
          confirmOpen = true;
        }}
      >
        <Trash2 size={18} />
      </IconButton>
    {/snippet}
  </PanelBar>

  <div class="scroll">
    <div class="page-inner diag-inner">
      <div class="diag-actions">
        {#if canSend}
          <Button
            class="diag-send"
            variant="primary"
            icon={Send}
            disabled={busy || !hasReport}
            onclick={() => void sendReport()}
          >
            {sending ? '送信中' : 'サーバーに送信'}
          </Button>
          <Button
            class="diag-export"
            icon={android ? Share2 : Download}
            disabled={busy || !hasReport}
            onclick={() => void exportReport()}
          >
            {android ? '共有' : '保存'}
          </Button>
        {:else}
          <Button
            class="diag-export"
            variant="primary"
            icon={android ? Share2 : Download}
            disabled={busy || !hasReport}
            onclick={() => void exportReport()}
          >
            {android ? '共有' : '保存'}
          </Button>
        {/if}
        <Button
          class="diag-copy"
          icon={Copy}
          disabled={building || !hasReport}
          onclick={() => void copyReport()}
        >
          コピー
        </Button>
      </div>

      {#if building}
        <div class="diag-progress" aria-live="polite">
          <div class="diag-progress-head">
            <StatusLine kind="muted" busy>作成中</StatusLine>
            {#if progress.percent !== null}
              <span class="diag-progress-pct">{progress.percent}%</span>
            {/if}
          </div>
          <progress
            class="diag-progress-bar"
            max={100}
            value={progress.percent ?? undefined}
            aria-label="作成中"
          ></progress>
        </div>
      {:else if buildFailed}
        <StatusLine kind="error">作成できませんでした</StatusLine>
      {:else if preview}
        <div class="diag-preview-card">
          <div class="diag-preview-head">
            <span class="diag-filename">{preview.filename}</span>
            <span class="diag-size">{formatBytes(preview.bytes)}</span>
          </div>
          <div class="scroll diag-preview-scroll">
            <pre class="diag-preview">{preview.text}</pre>
          </div>
        </div>
      {/if}

      {#if extra}
        <div class="diag-extra">
          {@render extra()}
        </div>
      {/if}
    </div>
  </div>
</div>

{#if confirmOpen}
  <Modal
    title="診断ログを削除しますか？"
    width={360}
    onclose={() => {
      confirmOpen = false;
    }}
  >
    <div class="modal-actions">
      <Button
        class="diag-confirm-cancel"
        onclick={() => {
          confirmOpen = false;
        }}
      >
        キャンセル
      </Button>
      <Button class="diag-confirm-ok" variant="danger" onclick={() => void clearLogs()}>
        削除
      </Button>
    </div>
  </Modal>
{/if}

<style>
  .diag-inner {
    max-width: 720px;
    margin: 0 auto;
    padding: var(--space-7);
    display: flex;
    flex-direction: column;
    gap: var(--space-6);
  }
  .diag-actions {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--space-4);
  }
  .diag-progress {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
  }
  .diag-progress-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-4);
  }
  .diag-progress-pct {
    color: var(--text-muted);
    font-size: var(--fs-sm);
  }
  .diag-progress-bar {
    width: 100%;
    height: 6px;
    accent-color: var(--accent);
  }
  .diag-preview-card {
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    overflow: hidden;
    display: flex;
    flex-direction: column;
  }
  .diag-preview-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-4);
    padding: var(--space-3) var(--space-6);
    border-bottom: 1px solid var(--border);
    font-size: var(--fs-sm);
    color: var(--text-muted);
  }
  .diag-filename {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .diag-size {
    flex: none;
  }
  .diag-preview-scroll {
    max-height: 360px;
  }
  .diag-preview {
    margin: 0;
    padding: var(--space-5) var(--space-6);
    font-family: var(--mono);
    font-size: var(--fs-sm);
    line-height: 1.5;
    white-space: pre;
    color: var(--text);
    user-select: text;
    -webkit-user-select: text;
  }
  .diag-extra {
    display: flex;
    flex-direction: column;
    gap: var(--space-4);
  }
</style>
