<script lang="ts">
  // For tests: an App.svelte that starts the shared startup with a TabUi.
  import { startAppShell, type AppShellOptions } from '../shell/appShell.svelte';
  import type { TabUi } from '../shell/tabUi.svelte';

  let { ui, options = {} }: { ui: TabUi<string>; options?: Partial<AppShellOptions> } = $props();

  // svelte-ignore state_referenced_locally
  startAppShell({
    nav: ui,
    depthKey: 'testDepth',
    confirmLayer: { request: () => ui.shell.confirmReq, pushLayer: (close) => ui.pushLayer(close) },
    ...options,
  });
</script>
