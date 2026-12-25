<script lang="ts">
  import FileText from '@lucide/svelte/icons/file-text';
  import SettingRow from '@3pino/ui-kit-web/SettingRow.svelte';

  // Settings row placed inside <Section title="アプリについて"> below UpdateSettings.
  let {
    onclick,
    class: className = '',
  }: {
    onclick: () => void;
    class?: string;
  } = $props();
</script>

<SettingRow name="診断ログ" icon={FileText} class="diag-row {className}" {onclick} />
