// localStorage のキーの登録の照合（土台）。どのキーがアプリの登録にあるかを決める。
// 登録の中身（キーの名前・所有者・種類と、接頭辞。例: "myapp."）は持たず、引数で受け取る。
// prefix: true の登録は、そのキーで始まるキー（動的なキー）を表す。完全一致の登録が先に当たる。

export type KeyRule = { key: string; prefix?: true };

/** 登録の 1 件の基本の形（種類 kind の値は決めない。scope などの項目は、`&` で足せる） */
export type LocalKeyEntry<Kind extends string = string> = KeyRule & { owner: string; purpose: string; kind: Kind };

/** キーに当たる登録（完全一致が先。無ければ、prefix で始まるもの）。登録が無ければ undefined */
export function findRegisteredKey<T extends KeyRule>(rules: readonly T[], key: string): T | undefined {
  return rules.find((k) => !k.prefix && k.key === key) ?? rules.find((k) => k.prefix && key.startsWith(k.key));
}
