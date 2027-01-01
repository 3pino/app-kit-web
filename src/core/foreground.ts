/**
 * ウィンドウに戻ったとき（フォーカス・表示になったとき）に fn を呼ぶ。
 * CLI など別の経路で変えられたものを読み直すためのもの。間引きはしない。
 * 返り値で外せる。
 */
export function onForeground(fn: () => void): () => void {
  const onVisibility = () => {
    if (document.visibilityState === 'visible') fn();
  };
  window.addEventListener('focus', fn);
  document.addEventListener('visibilitychange', onVisibility);
  return () => {
    window.removeEventListener('focus', fn);
    document.removeEventListener('visibilitychange', onVisibility);
  };
}
