# pinohub（Pinohub の状態を画面で使う）

最終更新: v0.22.0

`@3pino/app-kit-web/pinohub`。アプリに、tauri-kit の `tauri-plugin-pinohub`（状態の `phase` を返す版。v0.15.0 より後）と権限 `pinohub:default`・`core:event:default` が要る。状態の項目の意味は、tauri-kit の README。

## 購読

```ts
import { watchPinohubServer, canConnect } from '@3pino/app-kit-web/pinohub';

let url = '';
const watch = watchPinohubServer((server) => {
  // ログイン名などが変わっても呼ばれるので、つなぎ直すのはアドレスが変わったときのみ
  const next = canConnect(server) ? server.url : '';
  if (next === url) return;
  url = next;
  if (url) connect(`${url}/disnans`);
  else disconnect();
});
watch.refresh(); // 自分の接続が失敗したときに読み直す
watch.stop();
```

- 初回と、状態が変わるたびに呼ぶ。Tauri の外では何もしない
- PC はプラグインのイベント `pinohub://server` で受ける。Android はイベントが無いので、接続済みになるまで 3 秒おきに読み直す（`pollMs`）。どちらも、画面に戻ったときに読み直す
- `refresh()` は、呼んだ後に読んだ状態を受け取ってから終わる
- 停止中は一時的なことがある（Pinohub より先にアプリが起動した、Android の v0.3.16 のコアの起動中や再起動中）。5 秒続くまでは `settling` が付く（`settleMs`）。`blockedView` は、その間「接続中」を返す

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
| `blockedView(server)` | 接続できない状態（未インストール・版が古い・停止中・未設定）の表示。停止中になったばかり（`settling`）は「接続中」。接続できるときは null |
| `causeView(server)` | アプリがサーバーに届かなかった（HTTP の応答が無い）ときの、Pinohub から分かる原因（tailnet のログイン待ち・未承認・管理者権限・サーバーのデバイスがオフライン・接続先の誤り）。tailnet の起動中は「接続中」。確かでなければ null |
| `connectionPath(stop, state)` | 経路の表示（このデバイス → Pinohub → サーバーのデバイス → サーバー）。アプリが判定する原因の `ConnectionView` に使う |

- 「接続先が見つかりません」は、アドレスが tailnet のもの（`*.ts.net` か 100.64.0.0/10）で、デバイスの一覧に無い場合のみ。LAN の IP・サブネットルート・公開の名前・短い名前・IPv6 は null

## アプリが守ること

- 「停止中」をすぐに確定しない。部品の「接続中」を出したまま、読み取りを続ける（`watchPinohubServer` が行う。自分で `get_server` を読む場合も同じ）
- 起動中（`causeView` の「接続中」、`blockedView` の「接続中」）は「接続中」を出す。15 秒を超えても接続できなければ、アプリが判定した原因を出す
- 待っている間は、`CONNECTING`（`{ title: '接続中', busy: true }`）を渡す
- いつ出すか（開いた直後に待つ時間、途中で切れたときの通知）は、アプリが決める。帯とポップアップは使わない
- CLI（`pinohub_link::pc::status`）は 1 回だけ尋ねる。起動の直後は `stopped` のことがある
