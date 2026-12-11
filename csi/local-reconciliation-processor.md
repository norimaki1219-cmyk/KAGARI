# 棚卸照合プロセッサーの接続規約

投入フォルダー起点の受付は左サイドメニューの「共通スキル設定」→「従来の投入フォルダー設定」で登録プロジェクト、同期対象外の既存のNTFSディレクトリ、検証済みEXE、左右の列などを設定する。初版はアクティブな受渡しルートを一つ持つ。設定保存時のEXEのSHA-256を処理版として使用する。修正版を受け入れた際は再設定し、新規フォルダーで依頼する。

同梱EXEの配置先は `csi/muse-reconciliation/processor/KagariReconciliation.exe`。Muse本体とKAGARI用アダプターをEXEに格納し、ビルド時に指定したローカルPythonのDLLと、その環境のopenpyxlで動かす。現在の検証環境はPython 3.13 x64、openpyxl 3.1.5。Pythonの配置先を変えた場合は、同ディレクトリの `build.ps1` で再ビルドして設定を保存し直す。

## 呼び出し

KAGARIは実行ファイルを直接起動し、次の引数を渡す。作業ディレクトリは試行ディレクトリ。

```text
processor.exe --request "<jobs>/<job_id>/request.json" --attempt-dir "<jobs>/<job_id>/attempts/<n>"
```

依頼JSONは schema_version（整数1）、job_id、attempt（1始まり）、profile_version、processor_version、input_hashes、inputs を含む。input_hashes は条件ファイルを含む固定コピーのファイル名から小文字SHA-256への対応表。inputs の ledger と stocktake はそれぞれ file、size、sha256、key（品番列）、quantity（数量列）、sheet、encoding、conditions を持つ。conditions の as_of、warehouse_scope、unit は未確定なら null。入力ファイルは依頼JSONと同じディレクトリの input/ から読む。

## 応答

試行ディレクトリに一時名で生成した report.xlsx と result.json を確定してから終了する。終了コード0の場合にのみKAGARIが内容を検証する。result.json の例ではハッシュとIDを省略記号で示す。

```json
{"schema_version":1,"job_id":"…","attempt":1,"input_hashes":{"ledger.csv":"…","stocktake.xlsx":"…"},"outcome":"review","report":{"path":"report.xlsx","sha256":"…"},"counts":{"matched":0,"different":1,"left_only":0,"right_only":0,"review":0,"condition_review":0,"total":1},"error_code":null}
```

outcome は比較条件が揃い全明細が一致すれば matched、その他は review。条件不明で明細が0件の場合も review。業務上の比較条件が不明または不一致なら condition_review に計上する。入力要修正は元フォルダーを修正すると再走査される。入力確定後の訂正は新規フォルダーで行う。失敗と中断は同じタスクの「再実行」から新しい試行を開始する。

## 先行組み込みの検証範囲

Windowsで LocalReconciliationCheck を run-check.ps1 経由で実行。片側待機、役割重複、書き込みロック、結果欠落、再試行と結果公開、固定コピー、再起動時の重複抑止、Excel改変の拒否、中断復元の9項目が合格。この9項目は試験用EXEによる検証。その後、実際のMuse版EXEでCSVとExcelを照合し、作業キューからExcelを開いて明細まで確認した。各試験の範囲と未実施項目は[利用・判定仕様の第8節](kagari-local-reconciliation-spec.md)を参照。

## 追加スキルの接続規約（schema_version 2）

登録したEXEを `--request "<依頼記録>" --attempt-dir "<試行先>"` で呼び出す。作業ディレクトリは試行先。実行ファイルはスキル定義から渡された値に基づいて入力を解析する。KAGARIは入力を固定コピーしてハッシュを照合する。実際の列の存在や値の型はプロセッサーが検査する。

依頼には schema_version（2）、skill_id、job_id、attempt、profile_version、processor_version、output、input_hashes、inputs がある。output は `report.xlsx`、`report.pdf`、`report.csv`、`report.txt` のうち設定された1つ。inputs は入力IDをキーとするオブジェクト。未配置の任意入力は省略する。inputs の例を示す。

```json
{"source":{"file":"支払.csv","size":128,"sha256":"…","columns":{"amount":"支払金額"},"options":{"currency":"JPY"}}}
```

入力は依頼記録と同じディレクトリの input/ から読む。試行先に output の名前で成果物を確定し、次の形式の result.json を生成して終了する。入力ハッシュは依頼の input_hashes と同じものを返す。成果物のハッシュは確定したファイルのSHA-256を小文字で返す。outcome は completed または review。技術的失敗時は非ゼロで終了する。

```json
{"schema_version":2,"job_id":"…","attempt":1,"input_hashes":{"支払.csv":"…"},"outcome":"completed","report":{"path":"report.txt","sha256":"…"},"error_code":null}
```

一括保存した全スキル（棚卸照合を含む）の登録先は `%LOCALAPPDATA%/RustAIWorkspace/skills/catalog.json`。標準の棚卸照合と既存依頼には従来のschema_version 1の規約を適用する。共通設定の編集は、関連付け済みタスクの入出力定義を変更しない。

## 外部実行済みスキルの受け渡し

タスクの「使用するスキル」→「実行済みスキルを取り込む」で、スキル定義と全案件を一緒に登録する。プロジェクト内の `.kagari/skill-packages/<固定タスクID>.json` を自動検出し、それ以外の場所ではJSONを選択する。

JSONの `skill` は共通台帳の1件分で、実行ファイルとそのSHA-256、固定のスキルID、必須・任意の入力ファイルと列対応、出力形式、自動選択の依頼文を含む。`runs` は各案件の `name`、依頼記録の `request`、結果記録の `result` の配列。両記録はプロジェクトからの相対パスで指定する。各入力は依頼記録の隣の input フォルダー、成果物は結果記録の隣に置く。取り込み時に依頼ID、試行番号、入力と成果物のハッシュを検証する。同じ案件を再度取り込んでも表示件数は増えない。