# ドラえもんは猫かたぬきか

ドラえもんの画像から、その形態が猫の形態分布とたぬきの形態分布のどちらに近いかを判定し、確率で出す。

素朴に「ドラえもんは猫かたぬきか」と尋ねると、`ドラえもん → 猫型ロボット` という既有知識が即座に発火して結論が出てしまう。
そこで画像を見る段と判定する段を分け、判定段には画像もキャラクター名も渡さず、観測可能な形状特徴だけから確率を出す。

```mermaid
flowchart LR
    X[画像] --> S1[Stage 1<br/>特徴抽出<br/>name-blind]
    S1 --> Z["中間表現 z<br/>部位ごとの形状カテゴリ<br/>（画像と名前はここで捨てる）"]
    Z --> S2[Stage 2<br/>尤度表で合成<br/>決定的]
    S2 --> P["P(cat) / P(tanuki)<br/>＋ 軸ごとの寄与内訳"]
```

問題の定義、軸と尤度表、合格基準は
[`docs/problem-definition.md`](docs/problem-definition.md) にある。

判定には [TypeSafe](https://docs.typesafe.ai) の System One モデル Jev を使う。

## セットアップ

Node.js 22.18 以上。ビルドステップは無い。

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
  [A] 重み 1 相関 0.7
      A1  short                        logLR = -1.7346
      A2  stocky                       logLR = -1.6740
      A3  thick_short                  logLR = -2.0149
      → グループ平均 -1.8078 × 実効標本数 1.2500 → 寄与 -2.2598
  [B] 観測なし → 寄与 0
  [C] 観測なし → 寄与 0
  [D] 観測なし → 寄与 0

観測軸数: 3 / 6
log オッズ: -2.2598

  P(cat)    = 0.0945
  P(tanuki) = 0.9055
```

相関する軸はグループ内で平均され、実効標本数（A 群は 1.25）を掛けて合成される。
独立に数えれば log オッズは -5.42 になるが、同じ証拠を三重に数えることになる。

確信が無い軸は分布で渡せる。軸と値の一覧は `--help` で出る。

```sh
npm run explain -- "A1=short:0.7,long:0.3" C1=absent
npm run explain -- --help
```

## スクリプト

| コマンド                          | 内容                                   |
| --------------------------------- | -------------------------------------- |
| `npm test`                        | テスト（API 不要、決定的）             |
| `npm run typecheck`               | 型検査                                 |
| `npm run lint`                    | oxlint                                 |
| `npm run format`                  | oxfmt で整形                           |
| `npm run check`                   | 上記すべて                             |
| `npm run explain -- <軸>=<値>...` | 事後確率と寄与内訳を表示               |
| `npm run record`                  | 尤度を推定させて記録し、人手の表と比較 |
| `npm run eval -- --demo` | 合成データで検証の経路を確認（画像・API 不要） |
| `npm run eval -- --readings <path>` | 抽出済みの読み取り結果を評価 |

## API キー

`TYPESAFE_API_KEY` を設定すると Jev を実際に呼ぶ。
キーは `.env` に書く。コマンドラインに直接渡すとシェルの履歴に残るため。
`.env` は gitignore されている。

```sh
cp .env.example .env
# TYPESAFE_API_KEY を設定
npm run record
```

## ディレクトリ構成

```
docs/problem-definition.md   問題定義。軸・尤度表・合格基準
src/axes.ts                  軸とグループの定義
src/likelihood.ts            尤度表 P(z|y)
src/phrases.ts               軸の値の自然文記述
src/infer.ts                 事後確率の合成。純関数
src/stage1/                  特徴抽出（1-A: 自由記述 / 1-B: 型付き選択肢）
src/stage2/elicit.ts         尤度そのものを推定させる（2-B）
src/typesafe/client.ts       SDK ラッパと記録・再生
src/cli/                     explain と record
eval/                        検証と評価（指標・合格判定・再推定・選択・リーク検査）
eval/images/                 検証画像（コミットしない）
fixtures/                    記録済みレスポンス
```
