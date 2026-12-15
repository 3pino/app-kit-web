// 戻る操作（Android の戻るボタン）を、アプリの遷移の履歴（target.back）につなぐ。
// Android の WebView は、戻るボタンで履歴を戻る（戻れなければアプリが裏に回る）。
// そこで、戻れる回数（target.depth）だけ WebView の履歴を積み、履歴の深さ（state の depthKey）といつもそろえる。
// 画面のボタンで戻ったり閉じたりしたときは、その分だけ履歴を戻す
// WebView（Chromium）は、ユーザーの操作の外で積んだ履歴の手前を、戻るで飛ばす（履歴の操作への対策）。
// 操作の外（起動時・戻った直後）には積まず、次の操作（タップ・キー）まで待って積む

/** 既定の state のキー（アプリごとに変えてよい。startBackNav の opts.depthKey） */
const DEFAULT_DEPTH_KEY = 'appDepth';

export type BackNav = {
  /** 戻れる回数が変わったら呼ぶ。履歴を積むか戻して、深さを合わせる */
  sync(): void;
  stop(): void;
};

type HistoryLike = Pick<History, 'state' | 'pushState' | 'go'>;
type EventTargetLike = Pick<Window, 'addEventListener' | 'removeEventListener'>;

/** ユーザーの操作の中か（調べられない環境では true） */
function userActive(): boolean {
  const a = (globalThis as { navigator?: { userActivation?: { isActive: boolean } } }).navigator?.userActivation;
  return a ? a.isActive : true;
}

/** 履歴を積む操作として数える入力（操作の最中に、ユーザーの操作の扱いになるもの） */
const ACTIVATION_EVENTS = ['pointerup', 'keydown', 'touchend', 'mouseup'];

function depthOf(state: unknown, key: string): number {
  const d = (state as Record<string, unknown> | null)?.[key];
  return typeof d === 'number' && d > 0 ? d : 0;
}

/** 戻る先。depth は戻れる回数、back は1回戻る（戻れなければ false） */
export type BackTarget = { depth(): number; back(): boolean };

/** 戻る操作のたびに、履歴の深さになるまで target.back() で戻る */
export function startBackNav(
  target: BackTarget,
  h: HistoryLike = history,
  w: EventTargetLike = window,
  opts: { depthKey?: string } = {},
): BackNav {
  const DEPTH_KEY = opts.depthKey ?? DEFAULT_DEPTH_KEY;
  let depth = depthOf(h.state, DEPTH_KEY);
  /** 自分で履歴を戻している最中。終わったら（popstate）合わせ直す */
  let going = false;

  /** 積むのを、次のユーザーの操作まで待っているか */
  let waiting = false;
  function wake(): void {
    if (!waiting) return;
    waiting = false;
    for (const e of ACTIVATION_EVENTS) w.removeEventListener(e, wake, true);
    sync();
  }

  function sync(): void {
    if (going) return;
    const want = target.depth();
    if (want > depth) {
      if (!userActive()) {
        if (!waiting) {
          waiting = true;
          for (const e of ACTIVATION_EVENTS) w.addEventListener(e, wake, true);
        }
        return;
      }
      while (depth < want) h.pushState({ [DEPTH_KEY]: ++depth }, '');
    } else if (want < depth) {
      going = true;
      h.go(want - depth);
    }
  }

  function onPop(): void {
    depth = depthOf(h.state, DEPTH_KEY);
    if (going) {
      going = false;
      sync();
      return;
    }
    // 戻る操作。履歴の深さになるまで戻る（戻っても深さが減らないときに回り続けないよう、上限を置く）
    for (let guard = 32; guard > 0 && target.depth() > depth; guard--) if (!target.back()) break;
    // 進む操作などで、層より深くなったときは戻す
    sync();
  }

  w.addEventListener('popstate', onPop);
  return {
    sync,
    stop: () => {
      w.removeEventListener('popstate', onPop);
      waiting = false;
      for (const e of ACTIVATION_EVENTS) w.removeEventListener(e, wake, true);
    },
  };
}

/** PC の Alt+←（戻る）かどうか。Ctrl・Meta・Shift を一緒に押していれば違う操作なので除く */
export function isBackKey(e: Pick<KeyboardEvent, 'key' | 'altKey' | 'ctrlKey' | 'metaKey' | 'shiftKey' | 'isComposing'>): boolean {
  return e.key === 'ArrowLeft' && e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && !e.isComposing;
}
