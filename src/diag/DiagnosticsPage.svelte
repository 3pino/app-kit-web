<script lang="ts">
  import Copy from '@lucide/svelte/icons/copy';
  import Download from '@lucide/svelte/icons/download';
  import FileText from '@lucide/svelte/icons/file-text';
  import Send from '@lucide/svelte/icons/send';
  import Share2 from '@lucide/svelte/icons/share-2';
  import Trash2 from '@lucide/svelte/icons/trash-2';
  import Button from '@3pino/ui-kit-web/Button.svelte';
  import IconButton from '@3pino/ui-kit-web/IconButton.svelte';
  import Modal from '@3pino/ui-kit-web/Modal.svelte';
  import Page from '@3pino/ui-kit-web/Page.svelte';
  import StatusLine from '@3pino/ui-kit-web/StatusLine.svelte';
  import { openBackLayer } from '@3pino/ui-kit-web/overlay.ts';
  import { onMount, type Snippet } from 'svelte';
  import { copyText } from '../core/clipboard';
  import { isAndroid } from '../core/platform';
  import { diagBackend, formatBytes, parseSendError, sendErrorText, SERVER_STATUS_TIMEOUT_MS } from './client';
  import type { DiagBackend, DiagContextEntry, DiagProgress, DiagReportPreview, DiagServerStatus } from './types';

  type NotifyFn = (text: string, kind?: 'info' | 'error', action?: { label: string; run: () => void }) => void;
  type ContextInput = DiagContextEntry[] | [string, string][];

  let {
    backend = diagBackend,
    android = isAndroid(),
    context,
    notify,
    onback,
    extra,
  }: {
    backend?: DiagBackend;
    android?: boolean;
    /** Optional app-specific WebView context entries sent to Rust before building the report. */
    context?: () => ContextInput;
    notify?: NotifyFn;
    onback?: () => void;
    /** Optional app-specific rows rendered below the preview (e.g. Pinohub external IP check). */
    extra?: Snippet;
  } = $props();

  let preview = $state<DiagReportPreview | null>(null);
  let serverStatus = $state<DiagServerStatus>({ configured: false, supported: false, offline: false });
  let statusLoading = $state(true);
  let progress = $state<DiagProgress>({ active: false, percent: null, label: '' });
  let building = $state(false);
  let buildFailed = $state(false);
  let sending = $state(false);
  let exporting = $state(false);
  let clearing = $state(false);
  let confirmOpen = $state(false);

  const canSend = $derived(serverStatus.configured && serverStatus.supported && !serverStatus.offline);
  const busy = $derived(building || sending || exporting || clearing);
  // saving, sharing and copying do not need the server, so they never wait for its status
  const exportDisabled = $derived(busy || preview === null);
  const sendDisabled = $derived(exportDisabled || statusLoading);

  let sendLock = false;
  let pollTimer: ReturnType<typeof setInterval> | null = null;
  let statusTimer: ReturnType<typeof setTimeout> | null = null;
  let destroyed = false;
  // What is built while the logs are deleted is dropped
  let generation = 0;
  let lastBuild: Promise<unknown> = Promise.resolve();

  function stopPolling(): void {
    if (pollTimer !== null) {
      clearInterval(pollTimer);
      pollTimer = null;
    }
  }

  function stopStatusTimer(): void {
    if (statusTimer !== null) {
      clearTimeout(statusTimer);
      statusTimer = null;
    }
  }

  function normalizeContext(raw: ContextInput): DiagContextEntry[] {
    return raw.map((item) => (Array.isArray(item) ? { key: item[0], value: item[1] } : item));
  }

  /** Builds the report shown once more (so that it has what the app added); nothing until one was created. */
  export async function refresh(): Promise<void> {
    if (preview !== null) await create();
  }

  /** Builds the report preview and asks whether the server takes it. */
  async function create(): Promise<void> {
    if (building || sending || clearing) return;
    const mine = generation;
    const dropped = () => destroyed || mine !== generation;
    building = true;
    statusLoading = true;
    buildFailed = false;
    progress = { active: true, percent: null, label: '作成中' };

    stopStatusTimer();
    let statusSettled = false;
    const finishStatus = (s: DiagServerStatus): void => {
      if (statusSettled) return;
      statusSettled = true;
      stopStatusTimer();
      if (!destroyed) {
        serverStatus = s;
        statusLoading = false;
      }
    };
    statusTimer = setTimeout(() => {
      finishStatus({ configured: false, supported: false, offline: false });
    }, SERVER_STATUS_TIMEOUT_MS);

    void backend
      .serverStatus()
      .then((s) => finishStatus(s))
      .catch(() => finishStatus({ configured: false, supported: false, offline: false }));

    stopPolling();
    pollTimer = setInterval(() => {
      void backend
        .progress()
        .then((p) => {
          if (!dropped() && building) progress = p;
        })
        .catch(() => {});
    }, 250);

    try {
      if (context) {
        try {
          await backend.setContext(normalizeContext(context()));
        } catch {
          // Context upload failure should not block building the diagnostic report.
        }
      }
      // One build at a time: a dropped one ending after a new one would leave its report as the one to send
      const next = lastBuild.then(() => backend.build());
      lastBuild = next.catch(() => {});
      const built = await next;
      if (!dropped()) {
        preview = built;
      }
    } catch {
      if (!dropped()) {
        preview = null;
        buildFailed = true;
      }
    } finally {
      if (!dropped()) {
        stopPolling();
        building = false;
        progress = { active: false, percent: null, label: '' };
      }
    }
  }

  async function sendReport(): Promise<void> {
    if (!preview || sendLock || !canSend || statusLoading) return;
    sendLock = true;
    sending = true;
    let shouldRefresh = false;
    try {
      const res = await backend.send(preview.reportId);
      if (!destroyed) notify?.(`送信しました #${res.id}`);
    } catch (err) {
      const parsed = parseSendError(err);
      if (parsed?.kind === 'report_expired') {
        shouldRefresh = true;
      }
      if (!destroyed) notify?.(sendErrorText(err), 'error');
    } finally {
      sendLock = false;
      if (!destroyed) sending = false;
    }
    if (shouldRefresh && !destroyed) {
      await refresh();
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
        if (!destroyed) {
          notify?.('保存しました', 'info', {
            label: '開く',
            run: () => {
              void backend.openSaved().catch(() => {});
            },
          });
        }
      }
    } catch {
      if (!destroyed) notify?.(android ? '共有できませんでした' : '保存できませんでした', 'error');
    } finally {
      if (!destroyed) exporting = false;
    }
  }

  async function copyReport(): Promise<void> {
    if (!preview || building) return;
    // Copy the exact preview string synchronously within the click handler.
    const ok = await copyText(preview.text);
    if (!destroyed) {
      if (ok) notify?.('コピーしました');
      else notify?.('コピーできませんでした', 'error');
    }
  }

  // While the delete confirmation is open, "back" closes only the confirmation.
  $effect(() => {
    if (!confirmOpen) return;
    return openBackLayer(() => (confirmOpen = false));
  });

  async function clearLogs(): Promise<void> {
    confirmOpen = false;
    if (clearing || sending || exporting) return;
    generation++;
    stopPolling();
    building = false;
    buildFailed = false;
    progress = { active: false, percent: null, label: '' };
    clearing = true;
    try {
      await backend.clear();
      if (!destroyed) {
        preview = null;
        notify?.('削除しました');
      }
    } catch {
      if (!destroyed) notify?.('削除できませんでした', 'error');
    } finally {
      if (!destroyed) clearing = false;
    }
  }

  // Nothing is built until asked for: opening the page to delete the logs must not wait
  onMount(() => {
    return () => {
      destroyed = true;
      stopPolling();
      stopStatusTimer();
    };
  });
</script>

<Page title="診断ログ" {onback} class="diag-page">
  {#snippet actions()}
    <IconButton
      label="診断ログを削除"
      disabled={sending || exporting || clearing}
      onclick={() => {
        confirmOpen = true;
      }}
    >
      <Trash2 size={18} />
    </IconButton>
  {/snippet}

  <div class="diag-content">
    <div class="diag-actions">
      <Button
        class="diag-create"
        variant={preview === null ? 'primary' : 'default'}
        icon={FileText}
        disabled={busy}
        onclick={() => void create()}
      >
        作成
      </Button>
      <Button
        class="diag-export"
        variant={preview === null || canSend || statusLoading ? 'default' : 'primary'}
        icon={android ? Share2 : Download}
        disabled={exportDisabled}
        onclick={() => void exportReport()}
      >
        {android ? '共有' : '保存'}
      </Button>
      <Button
        class="diag-copy"
        icon={Copy}
        disabled={building || preview === null}
        onclick={() => void copyReport()}
      >
        コピー
      </Button>
      <!-- Last in the row: the other buttons stay where they are when the server's status arrives. -->
      {#if canSend}
        <Button
          class="diag-send"
          variant="primary"
          icon={Send}
          disabled={sendDisabled}
          onclick={() => void sendReport()}
        >
          {sending ? '送信中' : 'サーバーに送信'}
        </Button>
      {/if}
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
        <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
        <div class="scroll diag-preview-scroll" tabindex="0" role="region" aria-label="診断ログの本文">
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
</Page>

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
  .diag-content {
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
