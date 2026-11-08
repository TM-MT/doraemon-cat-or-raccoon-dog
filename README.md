# ドラえもんは猫かたぬきか

ドラえもんの画像から、その形態が**猫の形態分布とたぬきの形態分布のどちらに近いか**を
判定し、確率で出す。

素朴に「ドラえもんは猫かたぬきか」と尋ねると、`ドラえもん → 猫型ロボット` という
既有知識が即座に発火して結論が出てしまう。そこで画像を見る段と判定する段を分け、
判定段には画像もキャラクター名も渡さず、観測可能な形状特徴だけから確率を出す。

```mermaid
flowchart LR
    X[画像] --> S1[Stage 1<br/>特徴抽出<br/>name-blind]
    S1 --> Z["中間表現 z<br/>部位ごとの形状カテゴリ<br/>（画像と名前はここで捨てる）"]
    Z --> S2[Stage 2<br/>尤度表で合成<br/>決定的]
    S2 --> P["P(cat) / P(tanuki)<br/>＋ 軸ごとの寄与内訳"]
```

問題の定義、軸と尤度表、合格基準は
[`docs/problem-definition.md`](docs/problem-definition.md) にある。
実験結果を見る前に確定させた仕様なので、実装より先にそちらを読むとよい。

判定には [TypeSafe](https://docs.typesafe.ai) の System One モデル Jev を使う。

## セットアップ

Node.js 22.18 以上（ネイティブの TypeScript 型ストリップを使う）。ビルドステップは無い。

```sh
npm install
```

## 使い方

手打ちの特徴から事後確率と寄与内訳を表示する。**API キーは不要。**

```sh
npm run explain -- A1=short A2=stocky A3=thick_short
```

```
尤度表: hand-authored (spec §3, real-animal basis)
事前  : P(cat) = 0.500

寄与内訳 (正 = 猫寄り, 負 = たぬき寄り):
  [A] 重み 1
      A1  short                        logLR = -1.7346
      A2  stocky                       logLR = -1.6740
      A3  thick_short                  logLR = -2.0149
      → グループ平均 -1.8078 → 寄与 -1.8078
  [B] 観測なし → 寄与 0
  [C] 観測なし → 寄与 0
  [D] 観測なし → 寄与 0

観測軸数: 3 / 7
log オッズ: -1.8078

  P(cat)    = 0.1409
  P(tanuki) = 0.8591
```

相関する軸をグループ内で平均しているため、3 軸ともたぬき側でも寄与は -1.81 に留まる。
独立に積を取れば P(cat) = 0.0044 まで振り切れる。

確信が無い軸は分布で渡せる。軸と値の一覧は `--help` で出る。

```sh
npm run explain -- "C2=round:0.8,slit:0.2" C1=absent
npm run explain -- --help
```

## スクリプト

| コマンド | 内容 |
|---|---|
| `npm test` | テスト（API 不要、決定的） |
| `npm run typecheck` | 型検査 |
| `npm run lint` | oxlint |
| `npm run format` | oxfmt で整形 |
| `npm run check` | 上記すべて |
| `npm run explain -- <軸>=<値>...` | 事後確率と寄与内訳を表示 |
| `npm run record` | 尤度を推定させて記録し、人手の表と比較 |

## API キー

`TYPESAFE_API_KEY` を設定すると Jev を実際に呼ぶ。**未設定でも全テストが通る**
（記録済みレスポンスの再生に切り替わる）。一度記録すれば以後はキー無しで再生される。

```sh
TYPESAFE_API_KEY=... npm run record
```

`.env` に書いても読まれる。`.env` は gitignore されている。

## ディレクトリ構成

```
docs/problem-definition.md   問題定義。軸・尤度表・合格基準の事前登録
src/axes.ts                  軸とグループの定義
src/likelihood.ts            尤度表 P(z|y)
src/phrases.ts               軸の値の自然文記述
src/infer.ts                 事後確率の合成。純関数
src/stage1/                  特徴抽出（1-A: 自由記述 / 1-B: 型付き選択肢）
src/stage2/elicit.ts         尤度そのものを推定させる（2-B）
src/typesafe/client.ts       SDK ラッパと記録・再生
src/cli/                     explain と record
fixtures/                    記録済みレスポンス
```
