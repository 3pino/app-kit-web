# pinohub（Pinohub の状態を画面で使う）

最終更新: v0.22.0

`@3pino/app-kit-web/pinohub`。アプリに、tauri-kit の `tauri-plugin-pinohub`（状態の `phase` を返す版。v0.15.0 より後）と権限 `pinohub:default`・`core:event:default` が要る。状態の項目の意味は、tauri-kit の README。

## 購読

```ts
import { watchPinohubServer, canConnect } from '@3pino/app-kit-web/pinohub';

const watch = watchPinohubServer((server) => {
  if (canConnect(server)) connect(`${server.url}/disnans`);
});
watch.refresh(); // 自分の接続が失敗したときに読み直す
watch.stop();
```

- 初回と、状態が変わるたびに呼ぶ。Tauri の外では何もしない
- PC はプラグインのイベント `pinohub://server` で受ける。Android はイベントが無いので、接続済みになるまで 3 秒おきに読み直す（`pollMs`）。どちらも、画面に戻ったときに読み直す

## 画面の中央の表示

```svelte
<script lang="ts">
  import ConnectionState from '@3pino/app-kit-web/pinohub/ConnectionState.svelte';
  import { blockedView, openPinohub } from '@3pino/app-kit-web/pinohub';
  const view = $derived(server && blockedView(server));
</script>

{#if view}
  <ConnectionState {view} onaction={openPinohub} />
{/if}
```

| 関数 | 返すもの |
| --- | --- |
| `blockedView(server)` | 接続できない状態（未インストール・版が古い・停止中・未設定）の表示。接続できるときは null |
| `causeView(server)` | アプリがサーバーに届かなかった（HTTP の応答が無い）ときの、Pinohub から分かる原因（tailnet のログイン待ち・未承認・管理者権限・サーバーのデバイスがオフライン・接続先の誤り）。分からなければ null |
| `connectionPath(stop, state)` | 経路の表示（このデバイス → Pinohub → サーバーのデバイス → サーバー）。アプリが判定する原因の `ConnectionView` に使う |

- 待っている間は、`{ title: '接続中', busy: true }` を渡す
- いつ出すか（開いた直後に待つ時間、途中で切れたときの通知）は、アプリが決める。帯とポップアップは使わない
