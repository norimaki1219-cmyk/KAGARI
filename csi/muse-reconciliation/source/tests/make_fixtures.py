#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""テスト用の架空データを生成する（実在のデータは使わない）。

生成物（tests/data/ 配下）:
- ledger_a.csv        台帳A（CSV）
- stocktake_a.xlsx    棚卸A（XLSX、途中に空行あり＝行番号の検証用）
- ledger_b.xlsx       台帳B（XLSX、シート名「台帳データ」）
- stocktake_b.csv     棚卸B（CSV）
- conditions_a.json   A用条件（台帳・棚卸で共通）
- conditions_b_ledger.json / conditions_b_stocktake.json  B用条件（基準日時が不一致）
- ledger_c.csv / stocktake_c.csv  C用：照合キー列名が左右で異なる（品番／商品コード）
- ledger_d.csv / stocktake_d.csv  D用：引用符付きセル内の改行（レコード開始行の検証用）
- ledger_e.csv / stocktake_e.csv  E用：数式に見える文字列（=E100、=2+3）
"""

import csv
import json
from pathlib import Path

from openpyxl import Workbook

DATA = Path(__file__).parent / "data"
DATA.mkdir(parents=True, exist_ok=True)

# --- A: 台帳（CSV） -------------------------------------------------------
# 行番号（ヘッダー=1行目）:
#  2: 00123,24   3: A100,10   4: A200,5   5: A400,0   6: A500,0
#  7: A600,0     8: A700,3    9: A700,4（重複）  10: A800,（数量空）  11: A900,不明
ledger_a = [
    ["品番", "数量"],
    ["00123", "24"],
    ["A100", "10"],
    ["A200", "5"],
    ["A400", "0"],
    ["A500", "0"],
    ["A600", "0"],
    ["A700", "3"],
    ["A700", "4"],
    ["A800", ""],
    ["A900", "不明"],
]
with open(DATA / "ledger_a.csv", "w", newline="", encoding="utf-8") as f:
    csv.writer(f).writerows(ledger_a)

# --- A: 棚卸（XLSX） ------------------------------------------------------
# 行番号: 2: 00123,20  3:（空行）  4: A100,10  5: A300,7  6: A400,0
#         7: A600,3    8: A700,7   9: A800,5   10: A900,5
wb = Workbook()
ws = wb.active
ws.title = "棚卸"
ws.append(["品番", "数量"])          # 1行目
ws.append(["00123", 20])             # 2行目（品番は文字列で先頭ゼロ維持）
ws.append([None, None])              # 3行目（空行）
ws.append(["A100", 10])              # 4行目
ws.append(["A300", 7])               # 5行目
ws.append(["A400", 0])               # 6行目
ws.append(["A600", 3])               # 7行目
ws.append(["A700", 7])               # 8行目
ws.append(["A800", 5])               # 9行目
ws.append(["A900", 5])               # 10行目
wb.save(DATA / "stocktake_a.xlsx")

# --- B: 台帳（XLSX、シート名指定の検証用） --------------------------------
wb = Workbook()
ws = wb.active
ws.title = "台帳データ"
ws.append(["品番", "数量"])          # 1行目
ws.append(["B100", 8])               # 2行目
ws.append(["B200", 2])               # 3行目
wb.save(DATA / "ledger_b.xlsx")

# --- B: 棚卸（CSV） -------------------------------------------------------
stocktake_b = [
    ["品番", "数量"],
    ["B100", "8"],
    ["B200", "1"],
]
with open(DATA / "stocktake_b.csv", "w", newline="", encoding="utf-8") as f:
    csv.writer(f).writerows(stocktake_b)

# --- 条件 JSON -------------------------------------------------------------
cond_a = {"基準日時": "2026-11-27 09:00", "倉庫範囲": "本社倉庫", "単位": "個"}
(DATA / "conditions_a.json").write_text(
    json.dumps(cond_a, ensure_ascii=False, indent=1), encoding="utf-8"
)
cond_b_ledger = {"基準日時": "2026-11-01", "倉庫範囲": "本社倉庫", "単位": "個"}
cond_b_stocktake = {"基準日時": "2026-11-02", "倉庫範囲": "本社倉庫", "単位": "個"}
(DATA / "conditions_b_ledger.json").write_text(
    json.dumps(cond_b_ledger, ensure_ascii=False, indent=1), encoding="utf-8"
)
(DATA / "conditions_b_stocktake.json").write_text(
    json.dumps(cond_b_stocktake, ensure_ascii=False, indent=1), encoding="utf-8"
)

# --- C: 照合キー列名が左右で異なる ---------------------------------------
# 台帳は「品番」、棚卸は「商品コード」。列名変更なしで照合できること。
ledger_c = [
    ["品番", "数量"],
    ["00123", "24"],
    ["C100", "5"],
]
with open(DATA / "ledger_c.csv", "w", newline="", encoding="utf-8") as f:
    csv.writer(f).writerows(ledger_c)
stocktake_c = [
    ["商品コード", "数量"],
    ["00123", "20"],
    ["C100", "5"],
]
with open(DATA / "stocktake_c.csv", "w", newline="", encoding="utf-8") as f:
    csv.writer(f).writerows(stocktake_c)

# --- D: 引用符付きセル内の改行 -------------------------------------------
# 台帳の物理行: 1:ヘッダー  2-3:D100（備考セル内に改行あり、レコード開始行は2）
#               4:D200（物理4行目）。レコード数で数えると3行目になってしまう。
ledger_d = [
    ["品番", "数量", "備考"],
    ["D100", "5", "a\nb"],
    ["D200", "7"],
]
with open(DATA / "ledger_d.csv", "w", newline="", encoding="utf-8") as f:
    csv.writer(f).writerows(ledger_d)
stocktake_d = [
    ["品番", "数量"],
    ["D100", "5"],
    ["D200", "7"],
]
with open(DATA / "stocktake_d.csv", "w", newline="", encoding="utf-8") as f:
    csv.writer(f).writerows(stocktake_d)

# --- E: 数式に見える文字列 ------------------------------------------------
# 品番「=E100」は Excel 数式になってはならない。数量「=2+3」は数値ではなく
# 「要確認」になり、出力でも数式として解釈されてはならない。
ledger_e = [
    ["品番", "数量"],
    ["=E100", "5"],
    ["F100", "=2+3"],
]
with open(DATA / "ledger_e.csv", "w", newline="", encoding="utf-8") as f:
    csv.writer(f).writerows(ledger_e)
stocktake_e = [
    ["品番", "数量"],
    ["=E100", "5"],
    ["F100", "4"],
]
with open(DATA / "stocktake_e.csv", "w", newline="", encoding="utf-8") as f:
    csv.writer(f).writerows(stocktake_e)

print("fixtures generated in", DATA)
