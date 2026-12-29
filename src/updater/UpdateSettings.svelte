<script lang="ts">
  import Download from '@lucide/svelte/icons/download';
  import ExternalLink from '@lucide/svelte/icons/external-link';
  import RefreshCw from '@lucide/svelte/icons/refresh-cw';
  import Button from '@3pino/ui-kit-web/Button.svelte';
  import IconButton from '@3pino/ui-kit-web/IconButton.svelte';
  import Loader from '@3pino/ui-kit-web/Loader.svelte';
  import SettingRow from '@3pino/ui-kit-web/SettingRow.svelte';
  import StatusLine from '@3pino/ui-kit-web/StatusLine.svelte';
  import type { UpdateState } from './types';

  // 設定の「バージョン」の行と、アップデートの状態の表示・操作（確認・アップデート・許可の案内・リリースページ）。
  // 3 つのアプリの設定で同じに見せるための部品。Section で包むかどうかは、置く側が決める。
  // 新しい版や、うまくいかなかったときだけ、状態の表示と操作を出す。「最新です」は、手で確認したときのみ notify で表示する。
  // リリースノートは出さない。開いたときの版の読み込み（loadVersion）は、置く側が行う。

  let {
    updater,
    appName,
    notify,
  }: {
    /** 土台の Updater（試験では偽物でよい） */
    updater: {
      supported: boolean;
      version: string | null;
      state: UpdateState;
      check(opts?: { quiet?: boolean }): Promise<void>;
      install(): Promise<void>;
      openReleasePage(): Promise<void>;
    };
    /** Android の「不明なアプリのインストール」の案内に出す、アプリの名前 */
    appName: string;
    /** 手で確認して最新だったときの表示（トーストなど） */
    notify?: (text: string) => void;
  } = $props();

  const st = $derived(updater.state);
  const updating = $derived(st.kind === 'downloading' || st.kind === 'installing');
  const mb = (n: number): string => (n / 1024 / 1024).toFixed(1);
  /** ダウンロードの進み。全体の大きさが分かれば割合、分からなければ受け取った量 */
  const amount = $derived(
    st.kind !== 'downloading' ? '' : st.total ? `${Math.floor((st.downloaded / st.total) * 100)}%` : `${mb(st.downloaded)} MB`,
  );

  let checkingByHand = false;
  function checkUpdate(): void {
    checkingByHand = true;
    void updater.check();
  }
  $effect(() => {
    if (st.kind === 'latest' && checkingByHand) {
      checkingByHand = false;
      notify?.('最新です');
    }
  });
</script>

<SettingRow name="バージョン" class="update-version-row">
  {#snippet control()}
    <div class="update-version-control">
      <span class="update-version">
        {#if !updater.supported}
          開発版
        {:else if updater.version}
          v{updater.version}
        {:else}
          <Loader size={12} label="バージョンを確認中" />
        {/if}
      </span>
      {#if updater.supported}
        <IconButton
          class="update-check"
          label="アップデートを確認"
          title="アップデートを確認"
          busy={st.kind === 'checking'}
          disabled={updating}
          onclick={checkUpdate}
        >
          <RefreshCw size={18} />
        </IconButton>
      {/if}
    </div>
  {/snippet}
</SettingRow>

{#if updater.supported && st.kind !== 'idle' && st.kind !== 'checking' && st.kind !== 'latest'}
  <div class="update-state">
    {#if st.kind === 'available'}
      <StatusLine kind="accent">新しいバージョンがあります: v{st.version}</StatusLine>
    {:else if st.kind === 'permission'}
      <StatusLine kind="accent">インストールの許可が必要です</StatusLine>
      <p class="update-note">
        アップデートをインストールするには、「不明なアプリのインストール」で {appName} を許可してください。開いた設定画面で許可したら、戻って「続ける」を押してください。
      </p>
    {:else if st.kind === 'downloading' || st.kind === 'installing'}
      <StatusLine kind="muted" busy>{st.kind === 'downloading' ? `ダウンロード中 ${amount}` : 'インストール中'}</StatusLine>
      <!-- 全体の大きさが分からない間と、インストール中は、バーを見せない。場所は取るので、下のものは動かない -->
      <progress
        class="update-progress"
        style:visibility={st.kind === 'downloading' && st.total ? null : 'hidden'}
        max={st.kind === 'downloading' && st.total ? st.total : 1}
        value={st.kind === 'downloading' && st.total ? st.downloaded : 0}
      ></progress>
    {:else if st.kind === 'error'}
      <StatusLine kind="error">エラー: {st.message}</StatusLine>
      {#if !st.unsaved}
        <p class="update-note">うまくいかないときは、リリースページから直接ダウンロードできます。</p>
      {/if}
    {/if}

    {#if st.kind === 'available' || st.kind === 'permission' || st.kind === 'error'}
      <div class="update-actions">
        {#if st.kind === 'available' || (st.kind === 'error' && st.unsaved)}
          <Button class="update-install" variant="primary" onclick={() => updater.install()}><Download size={15} />アップデート</Button>
        {:else if st.kind === 'permission'}
          <Button class="update-install" variant="primary" onclick={() => updater.install()}>続ける</Button>
        {:else}
          <Button class="update-release" onclick={() => updater.openReleasePage()}><ExternalLink size={15} />リリースページを開く</Button>
        {/if}
      </div>
    {/if}
  </div>
{/if}

<style>
  /* バージョンの行は、名前を控えめな色にする */
  :global(.update-version-row .setting-row-name) {
    color: var(--text-muted);
  }
  .update-version {
    font-family: var(--mono);
    font-size: var(--fs-sm);
  }
  .update-version-control {
    display: flex;
    align-items: center;
    gap: var(--space-3);
  }
  .update-state {
    display: flex;
    flex-direction: column;
    gap: var(--space-5);
    padding-top: var(--space-6);
    border-top: 1px solid var(--border);
  }
  .update-note {
    margin: 0;
    color: var(--text-muted);
    font-size: var(--fs-sm);
  }
  .update-progress {
    width: 100%;
    height: 8px;
    /* ブラウザの既定の色（青・緑）にせず、アプリのアクセントの色（--hue）にする */
    accent-color: var(--accent);
  }
  .update-actions {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-4);
  }
</style>
