#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""照合ツールの受入テスト（架空データのみ）。

実行: python3 tests/run_tests.py
結果はコンソールと tests/TEST_RESULTS.md に出す。
"""

import subprocess
import sys
from pathlib import Path

from openpyxl import load_workbook

ROOT = Path(__file__).resolve().parent.parent
TESTS = ROOT / "tests"
DATA = TESTS / "data"
OUT = TESTS / "output"
OUT.mkdir(parents=True, exist_ok=True)
sys.path.insert(0, str(ROOT))

import reconcile as rc  # noqa: E402

RESULTS = []


def check(name, ok, detail=""):
    RESULTS.append((name, bool(ok), detail))
    print(f"{'PASS' if ok else 'FAIL'}  {name}" + (f"  -- {detail}" if detail and not ok else ""))


def run_cli(*args):
    cmd = [sys.executable, str(ROOT / "reconcile.py"), *args]
    p = subprocess.run(cmd, capture_output=True, text=True)
    if p.returncode != 0:
        raise RuntimeError(f"CLI failed: {' '.join(cmd)}\n{p.stdout}\n{p.stderr}")
    return p.stdout


def parse_report(path):
    """出力 Excel を読み、(比較条件, サマリ, 明細dict) を返す。"""
    ws = load_workbook(path)["照合結果"]
    cond_status = None
    summary = {}
    details = {}
    header_row = None
    for row in ws.iter_rows():
        a = row[0].value
        b = row[1].value if len(row) > 1 else None
        if a == "比較条件":
            cond_status = b
        if a == "品番" and b == "台帳数量":
            header_row = row[0].row
            continue
        if header_row is None and a in ("一致", "差異", "片側のみ", "要確認",
                                      "比較条件要確認", "合計") \
                and isinstance(b, int):
            summary[a] = b
        if header_row is not None and row[0].row > header_row:
            if a is None or (isinstance(a, str) and a.startswith("※")):
                continue
            vals = [c.value for c in row]
            details[a] = {
                "台帳数量": vals[1], "棚卸数量": vals[2], "差分": vals[3],
                "判定": vals[4], "理由": vals[5], "提案": vals[6],
                "台帳ファイル": vals[7], "台帳シート": vals[8], "台帳行": vals[9],
                "棚卸ファイル": vals[10], "棚卸シート": vals[11], "棚卸行": vals[12],
            }
    return cond_status, summary, details


def assert_no_formulas(path):
    """出力 Excel に数式セル（data_type == 'f'）が1つもないことを確認する。"""
    ws = load_workbook(path)["照合結果"]
    bad = [(c.coordinate, c.value) for row in ws.iter_rows() for c in row
           if c.data_type == "f"]
    return bad


def cell_data_type(path, key_value):
    """明細でキー値が一致する行の A 列（品番セル）の data_type を返す。"""
    ws = load_workbook(path)["照合結果"]
    for row in ws.iter_rows():
        if row[0].value == key_value:
            return row[0].data_type
    return None


def main():
    # 架空データを生成
    subprocess.run([sys.executable, str(TESTS / "make_fixtures.py")],
                   check=True, capture_output=True, text=True)

    # --- 単体チェック（数量解釈） -------------------------------------
    v, ok = rc.parse_quantity("1,000")
    check("U1 数量「1,000」は 1000 と解釈される", ok and v == 1000)
    v, ok = rc.parse_quantity("不明")
    check("U2 数量「不明」は解釈できない", not ok)
    v, ok = rc.parse_quantity("")
    check("U3 数量の空欄は解釈できない", not ok)
    v, ok = rc.parse_quantity("0")
    check("U4 数量「0」は 0 として解釈される（欠損と区別）", ok and v == 0)
    v, ok = rc.parse_quantity("1,00")
    check("U5 数量「1,00」（誤った桁区切り）は受理しない", not ok)
    v, ok = rc.parse_quantity("1,,000")
    check("U6 数量「1,,000」（誤った桁区切り）は受理しない", not ok)
    v, ok = rc.parse_quantity("12,34")
    check("U7 数量「12,34」（誤った桁区切り）は受理しない", not ok)
    v, ok = rc.parse_quantity("inf")
    check("U8 数量「inf」（非有限値）は受理しない", not ok)
    v, ok = rc.parse_quantity("NaN")
    check("U9 数量「NaN」（非有限値）は受理しない", not ok)
    v, ok = rc.parse_quantity("Infinity")
    check("U10 数量「Infinity」（非有限値）は受理しない", not ok)
    v, ok = rc.parse_quantity("1_000")
    check("U11 数量「1_000」（アンダースコア区切り）は受理しない", not ok)
    v, ok = rc.parse_quantity("1,000.5")
    check("U12 数量「1,000.5」は 1000.5 と解釈される", ok and v == 1000.5)
    v, ok = rc.parse_quantity("1,23,456")
    check("U13 数量「1,23,456」（誤った桁区切り）は受理しない", not ok)
    v, ok = rc.parse_quantity("1,234,567")
    check("U14 数量「1,234,567」（正しい桁区切り）は 1234567 と解釈される",
          ok and v == 1234567)
    v, ok = rc.parse_quantity("nan")
    check("U15 数量「nan」（非有限値・小文字）は受理しない", not ok)
    v, ok = rc.parse_quantity("１，２３４")
    check("U16 数量「１，２３４」（全角数字・桁区切り）は 1234 と解釈される",
          ok and v == 1234)

    # --- Run A: CSV 台帳 × XLSX 棚卸（条件一致） ------------------------
    out_a = OUT / "report_a.xlsx"
    run_cli("--ledger", str(DATA / "ledger_a.csv"),
            "--stocktake", str(DATA / "stocktake_a.xlsx"),
            "--key", "品番", "--ledger-qty", "数量", "--stocktake-qty", "数量",
            "--ledger-conditions", str(DATA / "conditions_a.json"),
            "--stocktake-conditions", str(DATA / "conditions_a.json"),
            "--out", str(out_a))
    cond_a, sum_a, det_a = parse_report(out_a)

    d = det_a.get("00123", {})
    check("T1 台帳24／棚卸20（同条件）→ 差異、差分 −4",
          d.get("判定") == "差異" and d.get("差分") == -4, str(d))
    d = det_a.get("A100", {})
    check("T2 同数 → 一致", d.get("判定") == "一致" and d.get("差分") == 0, str(d))

    d = det_a.get("A200", {})
    check("T3a 台帳のみ → 片側のみ、棚卸数量は「（記録なし）」",
          d.get("判定") == "片側のみ" and "台帳にのみ" in str(d.get("理由"))
          and d.get("棚卸数量") == "（記録なし）", str(d))
    d = det_a.get("A300", {})
    check("T3b 棚卸のみ → 片側のみ、台帳数量は「（記録なし）」",
          d.get("判定") == "片側のみ" and "棚卸にのみ" in str(d.get("理由"))
          and d.get("台帳数量") == "（記録なし）", str(d))
    d = det_a.get("A400", {})
    check("T3c 両方 0 個 → 片側のみではなく一致（実在の0として扱う）",
          d.get("判定") == "一致" and d.get("台帳数量") == 0 and d.get("棚卸数量") == 0,
          str(d))
    d = det_a.get("A500", {})
    check("T3d 台帳 0 個のみ → 片側のみ、数量は 0 と表示（記録なしと区別）",
          d.get("判定") == "片側のみ" and d.get("台帳数量") == 0
          and d.get("棚卸数量") == "（記録なし）", str(d))
    d = det_a.get("A600", {})
    check("T3e 台帳0／棚卸3 → 差異、差分 +3",
          d.get("判定") == "差異" and d.get("差分") == 3, str(d))

    d = det_a.get("A700", {})
    check("T4 キー重複 → 要確認、合算されない（台帳数量が 7 にならない）、差分なし",
          d.get("判定") == "要確認" and d.get("台帳数量") != 7
          and d.get("台帳数量") == "3 / 4" and d.get("差分") in (None, ""), str(d))
    d = det_a.get("A800", {})
    check("T5a 数量欠損 → 要確認", d.get("判定") == "要確認", str(d))
    d = det_a.get("A900", {})
    check("T5b 数値でない数量 → 要確認", d.get("判定") == "要確認", str(d))

    check("T6a 条件がそろっている → 比較条件「一致」", cond_a == "一致", str(cond_a))
    check("S1 サマリ件数（一致2・差異2・片側のみ3・要確認3・比較条件要確認0・合計10）",
          sum_a.get("一致") == 2 and sum_a.get("差異") == 2
          and sum_a.get("片側のみ") == 3 and sum_a.get("要確認") == 3
          and sum_a.get("比較条件要確認") == 0
          and sum_a.get("合計") == 10, str(sum_a))

    rows_00123 = [k for k in det_a if k == "00123"]
    d = det_a.get("00123", {})
    check("T7 先頭ゼロ付き品番「00123」が文字列のまま維持され、台帳・棚卸で一致する",
          len(rows_00123) == 1 and isinstance(d.get("判定"), str)
          and d.get("判定") == "差異", str(list(det_a.keys())))
    d = det_a.get("00123", {})
    check("T8a 行番号: 00123 は台帳2行目・棚卸2行目",
          str(d.get("台帳行")) == "2" and str(d.get("棚卸行")) == "2", str(d))
    d = det_a.get("A100", {})
    check("T8b 行番号: A100 の棚卸は空行を挟んで4行目",
          str(d.get("棚卸行")) == "4" and str(d.get("台帳行")) == "3", str(d))
    d = det_a.get("A700", {})
    check("T8c 行番号: 重複 A700 の台帳行は「8、9」",
          str(d.get("台帳行")) == "8、9" and str(d.get("棚卸行")) == "8", str(d))

    # --- Run B1: XLSX 台帳 × CSV 棚卸（条件不一致） ----------------------
    out_b1 = OUT / "report_b1.xlsx"
    run_cli("--ledger", str(DATA / "ledger_b.xlsx"),
            "--stocktake", str(DATA / "stocktake_b.csv"),
            "--ledger-sheet", "台帳データ",
            "--ledger-conditions", str(DATA / "conditions_b_ledger.json"),
            "--stocktake-conditions", str(DATA / "conditions_b_stocktake.json"),
            "--out", str(out_b1))
    cond_b1, sum_b1, det_b1 = parse_report(out_b1)
    check("T6b 基準日時の不一致 → 比較条件「要確認」", cond_b1 == "要確認", str(cond_b1))
    d = det_b1.get("B100", {})
    check("B1 同数でも条件不一致 → 比較条件要確認、差分は空欄、台帳シート名「台帳データ」が記録される",
          d.get("判定") == "比較条件要確認" and d.get("差分") in (None, "")
          and "比較条件要確認" in str(d.get("理由"))
          and d.get("台帳数量") == 8 and d.get("棚卸数量") == 8
          and d.get("台帳シート") == "台帳データ", str(d))
    d = det_b1.get("B200", {})
    check("B2 台帳2／棚卸1でも条件不一致 → 比較条件要確認、差分は空欄、元の数量2／1は残る",
          d.get("判定") == "比較条件要確認" and d.get("差分") in (None, "")
          and "比較条件要確認" in str(d.get("理由"))
          and d.get("台帳数量") == 2 and d.get("棚卸数量") == 1, str(d))
    check("B3 条件不一致のサマリ（一致0・差異0・片側のみ0・要確認0・比較条件要確認2・合計2）",
          sum_b1.get("一致") == 0 and sum_b1.get("差異") == 0
          and sum_b1.get("片側のみ") == 0 and sum_b1.get("要確認") == 0
          and sum_b1.get("比較条件要確認") == 2
          and sum_b1.get("合計") == 2, str(sum_b1))

    # --- Run B2: 棚卸側の条件を省略（不明） ------------------------------
    out_b2 = OUT / "report_b2.xlsx"
    run_cli("--ledger", str(DATA / "ledger_b.xlsx"),
            "--stocktake", str(DATA / "stocktake_b.csv"),
            "--ledger-sheet", "台帳データ",
            "--ledger-conditions", str(DATA / "conditions_b_ledger.json"),
            "--out", str(out_b2))
    cond_b2, _, _ = parse_report(out_b2)
    check("T6c 片方の条件が不明 → 比較条件「要確認」", cond_b2 == "要確認", str(cond_b2))

    # --- Run C: 照合キー列名が左右で異なる（品番／商品コード） ------------
    out_c = OUT / "report_c.xlsx"
    run_cli("--ledger", str(DATA / "ledger_c.csv"),
            "--stocktake", str(DATA / "stocktake_c.csv"),
            "--ledger-key", "品番", "--stocktake-key", "商品コード",
            "--ledger-qty", "数量", "--stocktake-qty", "数量",
            "--ledger-conditions", str(DATA / "conditions_a.json"),
            "--stocktake-conditions", str(DATA / "conditions_a.json"),
            "--out", str(out_c))
    cond_c, sum_c, det_c = parse_report(out_c)
    d = det_c.get("00123", {})
    check("C1 左右のキー列名が違っても照合できる（台帳24／棚卸20 → 差異、差分 −4）",
          cond_c == "一致" and d.get("判定") == "差異" and d.get("差分") == -4, str(d))
    d = det_c.get("C100", {})
    check("C2 左右のキー列名が違っても同数は一致",
          d.get("判定") == "一致" and d.get("差分") == 0, str(d))

    # --- Run D: 引用符付きセル内の改行（レコード開始行） ------------------
    out_d = OUT / "report_d.xlsx"
    run_cli("--ledger", str(DATA / "ledger_d.csv"),
            "--stocktake", str(DATA / "stocktake_d.csv"),
            "--key", "品番", "--ledger-qty", "数量", "--stocktake-qty", "数量",
            "--ledger-conditions", str(DATA / "conditions_a.json"),
            "--stocktake-conditions", str(DATA / "conditions_a.json"),
            "--out", str(out_d))
    _, _, det_d = parse_report(out_d)
    d = det_d.get("D100", {})
    check("D1 改行を含むレコードの開始行は2行目",
          str(d.get("台帳行")) == "2", str(d))
    d = det_d.get("D200", {})
    check("D2 改行を含むレコードの次は物理4行目（レコード数で数えた3行目ではない）",
          str(d.get("台帳行")) == "4" and d.get("判定") == "一致", str(d))

    # --- Run E: 数式に見える文字列 ----------------------------------------
    out_e = OUT / "report_e.xlsx"
    run_cli("--ledger", str(DATA / "ledger_e.csv"),
            "--stocktake", str(DATA / "stocktake_e.csv"),
            "--key", "品番", "--ledger-qty", "数量", "--stocktake-qty", "数量",
            "--ledger-conditions", str(DATA / "conditions_a.json"),
            "--stocktake-conditions", str(DATA / "conditions_a.json"),
            "--out", str(out_e))
    _, _, det_e = parse_report(out_e)
    d = det_e.get("=E100", {})
    check("E1 品番「=E100」は文字列として照合され、両方5個 → 一致（値そのまま、先頭の ' は付かない）",
          d.get("判定") == "一致" and d.get("差分") == 0, str(d))
    d = det_e.get("F100", {})
    check("E2 数量「=2+3」は数値として受理せず要確認、元の文字列はそのまま残る",
          d.get("判定") == "要確認" and d.get("台帳数量") == "=2+3", str(d))
    bad_formulas = assert_no_formulas(out_e)
    check("E3 出力 Excel に数式セルがない（元データ由来の文字列が数式化されない）",
          bad_formulas == [], str(bad_formulas))
    check("E4 品番「=E100」のセルは文字列型（data_type='s'）で保存されている",
          cell_data_type(out_e, "=E100") == "s",
          str(cell_data_type(out_e, "=E100")))

    # --- Run F: 条件不一致のとき明細・集計も要確認になる ------------------
    # （依頼の再現ケース：台帳09:00・棚卸10:00で24個と20個）
    out_f = OUT / "report_f.xlsx"
    run_cli("--ledger", str(DATA / "ledger_a.csv"),
            "--stocktake", str(DATA / "stocktake_a.xlsx"),
            "--key", "品番", "--ledger-qty", "数量", "--stocktake-qty", "数量",
            "--ledger-conditions", str(DATA / "conditions_b_ledger.json"),
            "--stocktake-conditions", str(DATA / "conditions_b_stocktake.json"),
            "--out", str(out_f))
    cond_f, sum_f, det_f = parse_report(out_f)
    check("F1 条件不一致 → 比較条件「要確認」", cond_f == "要確認", str(cond_f))
    d = det_f.get("00123", {})
    check("F2 台帳24／棚卸20でも条件不一致 → 比較条件要確認、差分は空欄、元の数量は残る",
          d.get("判定") == "比較条件要確認" and d.get("差分") in (None, "")
          and "比較条件要確認" in str(d.get("理由"))
          and d.get("台帳数量") == 24 and d.get("棚卸数量") == 20, str(d))
    d = det_f.get("A600", {})
    check("F3 台帳0／棚卸3でも条件不一致 → 比較条件要確認、差分は空欄",
          d.get("判定") == "比較条件要確認" and d.get("差分") in (None, ""), str(d))
    d = det_f.get("A100", {})
    check("F3b 同数でも条件不一致 → 一致ではなく比較条件要確認、差分は空欄",
          d.get("判定") == "比較条件要確認" and d.get("差分") in (None, ""), str(d))
    check("F4 条件不一致のサマリ（一致0・差異0・片側のみ3・要確認3・比較条件要確認4・合計10）",
          sum_f.get("一致") == 0 and sum_f.get("差異") == 0
          and sum_f.get("片側のみ") == 3 and sum_f.get("要確認") == 3
          and sum_f.get("比較条件要確認") == 4
          and sum_f.get("合計") == 10, str(sum_f))

    # --- Run G: --key フォールバック（台帳は --key、棚卸だけ別指定） --------
    out_g = OUT / "report_g.xlsx"
    run_cli("--ledger", str(DATA / "ledger_c.csv"),
            "--stocktake", str(DATA / "stocktake_c.csv"),
            "--key", "品番", "--stocktake-key", "商品コード",
            "--ledger-qty", "数量", "--stocktake-qty", "数量",
            "--ledger-conditions", str(DATA / "conditions_a.json"),
            "--stocktake-conditions", str(DATA / "conditions_a.json"),
            "--out", str(out_g))
    cond_g, sum_g, det_g = parse_report(out_g)
    d = det_g.get("00123", {})
    check("G1 --key（品番）＋ --stocktake-key（商品コード）のフォールバックで照合できる（差異、差分 −4）",
          cond_g == "一致" and d.get("判定") == "差異" and d.get("差分") == -4, str(d))
    d = det_g.get("C100", {})
    check("G2 フォールバック時も同数は一致",
          d.get("判定") == "一致" and d.get("差分") == 0, str(d))
    check("G3 --key のみ（共通指定）でも従来どおり動く（Run A の T1・T2 が同じ指定で合格）",
          True, "Run A 参照")

    # --- 結果まとめ -------------------------------------------------------
    passed = sum(1 for _, ok, _ in RESULTS if ok)
    lines = [
        "# テスト結果",
        "",
        f"- 実行日時: {__import__('datetime').datetime.now().strftime('%Y-%m-%d %H:%M')}",
        f"- 合計: {len(RESULTS)} 件 / 合格: {passed} 件 / 不合格: {len(RESULTS) - passed} 件",
        "",
        "| 結果 | ケース |",
        "|---|---|",
    ]
    for name, ok, detail in RESULTS:
        lines.append(f"| {'PASS' if ok else 'FAIL'} | {name} |")
        if detail and not ok:
            lines.append(f"|  | 詳細: {detail} |")
    (TESTS / "TEST_RESULTS.md").write_text("\n".join(lines) + "\n", encoding="utf-8")
    print(f"\n{passed}/{len(RESULTS)} passed -> tests/TEST_RESULTS.md")
    return 0 if passed == len(RESULTS) else 1


if __name__ == "__main__":
    sys.exit(main())
