# KAGARI 改善の依頼（2026-12-12）

オーナーの依頼「他に改善すべき点を洗い出して PR にする。ほかのセッションに頼む。ロジックは Duet またはローカル Opus、素材などのデザインは Dots」で、
秘書（Claude Code）が洗い出した。**1つの依頼＝1つの PR** の大きさに分けてある。
**分け方・担当の割り振り・順は秘書の案で、オーナーの決定ではない。** コードは変えていない（読んだだけ）。

これまでの整理は [改善点の整理](../改善点の整理_20261211.md)（A〜F、9.〜11.）。ここには、そのあとに残ったものと、新版のコードを読んで新しく見つけたものを書いた。

## 1. 担当の分け方

```
 この依頼は、Windows でビルドして画面を動かさないと確かめられないか？
        │
        ├─ いいえ（node だけ・資料だけで確かめられる） ──▶ D：Duet（クラウド）
        ├─ はい                                          ──▶ L：ローカル Opus（この PC）
        └─ 絵・色・配置の見本を作る                      ──▶ G：Dots（デザイン）
```

クラウドでは Windows のビルド（Tauri・WebView2）と画面の検証（`desktop/scripts/check-all.ps1`）が動かない。
そのため D は「node のテストと資料だけで確かめられる形」に限った。

## 2. 一覧

各依頼は Issue にしてある（[一覧](https://github.com/norimaki1219-cmyk/KAGARI/issues)。ラベルは担当ごとに `duet`・`local-opus`・`dots`）。
実装の PR は Issue ごとに1本出し、説明に `Closes #<Issue の番号>` を書く。

| 番号 | Issue | 依頼 | 担当 | 大きさ | 先に要るもの | 出どころ |
|---|---|---|---|---|---|---|
| [D01](D01_画面のロジックの単体テスト.md) | [#2](https://github.com/norimaki1219-cmyk/KAGARI/issues/2) | 画面のロジックに単体テストを足す | Duet | 小 | — | 新しく見つけた |
| [D02](D02_READMEと土台の整理.md) | [#3](https://github.com/norimaki1219-cmyk/KAGARI/issues/3) | README を新版に合わせる・改行の決まり・目次 | Duet | 小 | — | E4・新しく見つけた |
| [D03](D03_自動の確認.md) | [#4](https://github.com/norimaki1219-cmyk/KAGARI/issues/4) | PR ごとの自動の確認（GitHub Actions） | Duet | 小 | D01 | 新しく見つけた |
| [L01](L01_回答のリンクからのプレビュー.md) | [#5](https://github.com/norimaki1219-cmyk/KAGARI/issues/5) | 回答の中のリンクからのプレビュー | ローカル Opus | 中 | — | 10.5 |
| [L02](L02_AI使用枠の表示と改善提案.md) | [#6](https://github.com/norimaki1219-cmyk/KAGARI/issues/6) | AI 使用枠の表示と、そこからの改善提案 | ローカル Opus | 中 | — | 10.5 |
| [L03](L03_AIニュースの巡回時刻の設定.md) | [#7](https://github.com/norimaki1219-cmyk/KAGARI/issues/7) | AIニュースの毎日の巡回時刻を画面から決める | ローカル Opus | 小 | — | 9.5 |
| [L04](L04_長い形のパスの斜線.md) | [#8](https://github.com/norimaki1219-cmyk/KAGARI/issues/8) | 長い形のパスで資料が見つからない可能性を直す | ローカル Opus | 小 | — | 10.8 |
| [L05](L05_取得中と失敗と0件の区別.md) | [#9](https://github.com/norimaki1219-cmyk/KAGARI/issues/9) | 取得中／失敗／0件の区別・前回の結果を失わない | ローカル Opus | 中 | — | B6 |
| [L06](L06_キーボードと表示倍率と高コントラスト.md) | [#10](https://github.com/norimaki1219-cmyk/KAGARI/issues/10) | キーボード・表示倍率・高コントラスト | ローカル Opus | 中 | G02 | B5 |
| [L07](L07_空の画面とエラーと主操作.md) | [#11](https://github.com/norimaki1219-cmyk/KAGARI/issues/11) | 空の画面・エラー・主操作の強調・長いタイトル | ローカル Opus | 中 | G02・G03 | B7・B8 |
| [L08](L08_ホームの確認待ちの並び.md) | [#12](https://github.com/norimaki1219-cmyk/KAGARI/issues/12) | ホームの確認待ちの並びをそろえる | ローカル Opus | 小 | — | 9.3 |
| [L09](L09_プロジェクト一覧の幅.md) | [#13](https://github.com/norimaki1219-cmyk/KAGARI/issues/13) | プロジェクト一覧の幅を変える・狭いときの扱い | ローカル Opus | 小 | — | B4 の残り |
| [L10](L10_詳細の描き直しを減らす.md) | [#14](https://github.com/norimaki1219-cmyk/KAGARI/issues/14) | 詳細の描き直しで開いたものが閉じるのを直す | ローカル Opus | 中 | — | 新しく見つけた |
| [L11](L11_mainを画面ごとに分ける.md) | [#15](https://github.com/norimaki1219-cmyk/KAGARI/issues/15) | `main.js` を画面ごとのファイルに分ける | ローカル Opus | 中 | D01 | 新しく見つけた |
| [L12](L12_画面の検証の共通化.md) | [#16](https://github.com/norimaki1219-cmyk/KAGARI/issues/16) | 画面の検証の前段を1つにまとめる | ローカル Opus | 小 | — | 新しく見つけた |
| [L13](L13_版とビルドの表示.md) | [#17](https://github.com/norimaki1219-cmyk/KAGARI/issues/17) | 版・ビルドした日時を画面に出す | ローカル Opus | 小 | — | 新しく見つけた |
| [L14](L14_旧版と新版の比較の台本.md) | [#18](https://github.com/norimaki1219-cmyk/KAGARI/issues/18) | 旧版と新版を同じデータで比べる台本 | ローカル Opus | 中 | — | D の受入 |
| [L15](L15_タスクの状態の変更と削除.md) | [#28](https://github.com/norimaki1219-cmyk/KAGARI/issues/28) | タスクの状態を変える・タスクを削除する | ローカル Opus | 中 | — | 旧版との差（12/14） |
| [L16](L16_コマンドの承認.md) | [#29](https://github.com/norimaki1219-cmyk/KAGARI/issues/29) | AI がコマンドの承認を求めたときに、新版から答える | ローカル Opus | 中 | — | 旧版との差（12/14） |
| [L17](L17_セッションを選ぶ・分ける.md) | [#30](https://github.com/norimaki1219-cmyk/KAGARI/issues/30) | セッションを選ぶ・分ける、推論の強さ・履歴・再送 | ローカル Opus | 大 | L15 | 旧版との差（12/14） |
| [L18](L18_タスクの編集とプロジェクトの登録.md) | [#31](https://github.com/norimaki1219-cmyk/KAGARI/issues/31) | 期限・ピン留め・完了条件・名前の編集、プロジェクトの登録 | ローカル Opus | 中 | L15 | 旧版との差（12/14） |
| [L19](L19_タスクを登録する導線.md) | [#33](https://github.com/norimaki1219-cmyk/KAGARI/issues/33) | タスクを登録する導線（一覧からすぐ足す・続けて足す・親を選ぶ） | ローカル Opus | 小〜中 | — | オーナーの指摘（12/14） |
| [L20](L20_AIが作業中かどうかの表示.md) | [#34](https://github.com/norimaki1219-cmyk/KAGARI/issues/34) | AI が作業中かどうかを一覧と詳細で見る・自動で読み直す | ローカル Opus | 中 | — | オーナーの指摘（12/14） |
| [G01](G01_アイコン.md) | [#19](https://github.com/norimaki1219-cmyk/KAGARI/issues/19) | アプリのアイコンと、画面のアイコン一式 | Dots | 小 | — | 新しく見つけた |
| [G02](G02_色と余白の決まり.md) | [#20](https://github.com/norimaki1219-cmyk/KAGARI/issues/20) | 色・余白・文字の大きさの決まり（高コントラストを含む） | Dots | 中 | — | B5・B8 |
| [G03](G03_空の画面とエラーの見本.md) | [#21](https://github.com/norimaki1219-cmyk/KAGARI/issues/21) | 空の画面・エラーの見本と文面の型 | Dots | 小 | G02 | B7 |
| [G04](G04_紹介用の画面の見本.md) | [#22](https://github.com/norimaki1219-cmyk/KAGARI/issues/22) | 紹介用の画面の見本（架空のデータ） | Dots | 小 | G01・G02 | 新しく見つけた |

**番号の重なり**：Issue [#24](https://github.com/norimaki1219-cmyk/KAGARI/issues/24)（@ai：タスクから新しいスレッドで依頼を出す）と
[#25](https://github.com/norimaki1219-cmyk/KAGARI/issues/25)（受付フォルダー）も、題に L15・L16 と書いてある（資料のファイルはなく、Issue だけ）。
上の表の L15・L16（#28・#29）とは別の依頼なので、**呼ぶときは Issue の番号で**。

### 先に進めるもの：タスクの登録・編集（2026-12-14 オーナーの指摘）

オーナー「タスクの登録・編集が不便」。困っているのは、状態を変えられない・削除できない／編集できない／登録までの導線と AI 作業中の状態の確認。
順は秘書の案（オーナーの決定ではない）。

```
 L15（状態・削除）─▶ L18（名前・期限・完了条件・ピンの編集）
 L19（登録の導線）      ← 単独で始められる。L18 のあとなら「くわしく」に期限などの欄が付く
 L20（作業中の表示）    ← 単独で始められる
```

L15・L18・L19・L20 はどれも `desktop/src/main.js` の一覧と詳細を触る。並べて進めるとぶつかるので、1本ずつマージしてから次を始める。

## 3. 秘書の案の順

```
 すぐ始められる      D01 ─▶ D03 ─▶ L11（テストと自動の確認があってから分ける）
 （並べて進められる） D02
                     L12（先にあると、L の各 PR で検証を足すのが楽）
                     L04・L08・L13・L03（小さい・単独）
                     G01・G02 ─▶ G03 ─▶ G04

 デザインのあと      G02 ─▶ L06
                     G02・G03 ─▶ L07

 中くらい・単独      L01・L02・L05・L09・L10
 最後                L14（比べる台本。受入はオーナー）
```

同じファイル（`desktop/src/main.js`・`style.css`・`tool-dialog.js`）を触る依頼が多い。L11（分ける）は、ほかの PR が入っていないときに1本で通す。

## 4. どの依頼にも共通の決まり

| 決まり | 中身 |
|---|---|
| PR まで | main に直接 push しない。マージと `KAGARI.exe` の入れ替えは、この PC で確かめて、オーナーの許可のあと |
| 公開のリポジトリ | 鍵・個人の情報・社内のリンク・実データ・非公開のプロジェクトの名前や記録の項目を、コード・資料・検証用のデータ・コミットの文面に入れない |
| 触れないもの | 実運用の保存データ（`%LOCALAPPDATA%\RustAIWorkspace`）、実際の @ai への発言、SHIRANUI の設定と記録、モデル培養の手元の設定（`culture.json`） |
| 検証（ローカル） | `desktop` で `node node_modules/vite/bin/vite.js build` → `desktop/src-tauri` で `cargo test --locked --release` と `cargo build --locked --release` → KAGARI を閉じて `desktop/scripts/check-all.ps1`（今は9本） |
| 検証（クラウド） | node のテストだけ。Windows のビルドと画面の検証は、PR を受け取ったこの PC で回す |
| 画面を変えたら | `desktop/scripts/` に検証を1本足すか、今ある検証に足す（隔離した保存フォルダー・架空のデータ） |
| 書き方 | 文面は日本語。`.ps1` は BOM 付きの UTF-8。図は文字で読める形 |
| 範囲 | 依頼に書いていない所は変えない。気づいたことは PR の説明に書く |

## 5. 依頼にしていないもの（オーナーの判断が先）

| 項目 | 今 | 決めること |
|---|---|---|
| SHIRANUI の判断の登録（問題なし・要確認） | 新版に無い。SHIRANUI の受付フォルダーに書く処理 | 新版に入れるか・入れるならどんな形か |
| 旧版の `KAGARI.Workspace.exe`・`kagari_core.dll` | 12/08 のビルドのまま。今のソースでコンパイルは通る | ビルドし直して入れ替えるか、旧版をやめる日を決めるか |
| ライセンス | 公開のリポジトリに LICENSE が無い | どの条件で公開するか |
| `csi/KAGARI-UI-review.pdf` | 中を確かめられず、コミットしていない | 入れるか、置き場を変えるか |

## 6. 確かめていないこと

- 各依頼の「今」は、コードと資料を読んで書いた。画面を動かして1つずつ再現したわけではない（依頼ごとに「確かめていない」と書いた所がある）
- Duet のクラウドの環境で `desktop/` の node のテストが動くか（D01 の最初に確かめる）
- GitHub Actions の Windows の実行環境で新版のビルドが通るか（D03）
