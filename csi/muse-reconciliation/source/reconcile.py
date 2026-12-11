#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
在庫台帳 × 棚卸実績 照合ツール（初版）

台帳ファイルと棚卸ファイルを読み、照合キー（品番）で突き合わせて
差分レポート（Excel）を出力する内部用ツール。

方針:
- 品番は文字列として扱い、先頭ゼロを維持する
- キー重複・数量欠損は合算・補完せず「要確認」とする
- 片側にしか記録がない行は「片側のみ」とし、実際の 0 個とは区別する
- 比較条件（基準日時・倉庫範囲・単位）が不明または不一致なら
  「比較条件要確認」と表示し、不足とは断定しない
- 原因の確定や台帳の修正は行わない（対応は「提案」まで）
"""

import argparse
import csv
import json
import math
import re
import sys
import unicodedata
from datetime import datetime
from pathlib import Path

from openpyxl import Workbook, load_workbook
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side

# ---------------------------------------------------------------------------
# 定数
# ---------------------------------------------------------------------------

CATEGORY_ORDER = {"差異": 0, "片側のみ": 1, "要確認": 2, "比較条件要確認": 3, "一致": 4}

SUMMARY_CATEGORIES = ["一致", "差異", "片側のみ", "要確認", "比較条件要確認"]

PROPOSAL_MATCH = "対応不要"
PROPOSAL_DIFF = "現物と記録の再確認を提案"
PROPOSAL_LEDGER_ONLY = "棚卸漏れ・出庫記録の確認を提案"
PROPOSAL_STOCKTAKE_ONLY = "台帳未登録の確認を提案"
PROPOSAL_CHECK = "重複・欠損の解消を提案"
PROPOSAL_CONDITION = "比較条件の確認を提案"

COND_FIELDS = ["基準日時", "倉庫範囲", "単位"]
COND_ALIASES = {
    "基準日時": ["基準日時", "as_of", "asof", "date", "基準日", "日時"],
    "倉庫範囲": ["倉庫範囲", "warehouse", "warehouse_scope", "scope", "倉庫"],
    "単位": ["単位", "unit"],
}

MISSING_MARK = "（記録なし）"
NO_KEY_MARK = "（キーなし）"

# ---------------------------------------------------------------------------
# 数量・セルの解釈
# ---------------------------------------------------------------------------


# 数量として受理する文字列の形（全角は NFKC で半角化してから判定する）。
# - 整数部は桁区切りなし、または 3 桁ごとのカンマ区切り（例: 1,000）のみ
# - 小数部は任意。符号・小数点のみの形（.5）も許す
# - これに当てはまらないもの（誤った桁区切り「1,00」「1,,000」「12,34」、
#   非有限値「inf」「NaN」、アンダースコア「1_000」など）は受理しない
_QTY_RE = re.compile(
    r"^[+-]?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?$|^[+-]?\.\d+$"
)


def parse_quantity(raw):
    """数量文字列を数値として解釈する。解釈できなければ (None, False)。

    誤った桁区切りや非有限値は数量として受理しない。
    """
    if raw is None:
        return None, False
    s = unicodedata.normalize("NFKC", str(raw)).strip()
    if s == "":
        return None, False
    if not _QTY_RE.match(s):
        return None, False
    v = float(s.replace(",", ""))
    if not math.isfinite(v):
        return None, False
    return (int(v) if v.is_integer() else v), True


def cell_display(cell):
    """XLSX セルの表示値ベースの文字列を返す。

    - 文字列セルはそのまま（先頭ゼロを維持）
    - 数値セルで表示形式が "00000" のようなゼロ埋めなら、その桁数に合わせて復元
    - それ以外の数値セルは通常の文字列化（既にゼロが落ちている場合は復元できない）
    """
    v = cell.value
    if v is None:
        return ""
    if isinstance(v, bool):
        return str(v)
    if isinstance(v, (int, float)):
        fmt = cell.number_format or ""
        if re.fullmatch(r"0+", fmt):
            return str(int(v)).zfill(len(fmt))
        if isinstance(v, float) and v.is_integer():
            return str(int(v))
        return str(v)
    return str(v)


# ---------------------------------------------------------------------------
# ファイル読み込み
# ---------------------------------------------------------------------------


def find_col(header, name, label):
    """ヘッダー行から列名の位置（0始まり）を探す。無ければエラー。"""
    if name in header:
        return header.index(name)
    raise ValueError(
        f"{label}ファイルに列「{name}」が見つかりません。"
        f"利用可能な列: {', '.join(h for h in header if h)}"
    )


def make_record(key, qty_raw, row_no):
    qty, ok = parse_quantity(qty_raw)
    return {"key": key, "qty_raw": qty_raw, "qty": qty, "qty_ok": ok, "row": row_no}


def group_by_key(records):
    by = {}
    for r in records:
        by.setdefault(r["key"], []).append(r)
    return by


def read_csv_side(path, label, key_col, qty_col, encoding):
    with open(path, newline="", encoding=encoding) as f:
        reader = csv.reader(f)
        try:
            header_row = next(reader)
        except StopIteration:
            raise ValueError(f"{label}ファイルにデータがありません: {path}")
        header = [(h or "").strip() for h in header_row]
        ki = find_col(header, key_col, label)
        qi = find_col(header, qty_col, label)
        records = []
        # 行番号はレコードの「開始行」（物理行）で記録する。
        # reader.line_num は直前に読み終えたレコードの末尾の物理行なので、
        # 「前レコードの末尾 + 1」が次のレコードの開始行になる。
        # 引用符付きセル内の改行でレコードが複数行にまたがる場合も、
        # 次のレコードの開始行が正しく求まる。空行も読み飛ばすが、
        # その分の行数は line_num が吸収するためずれない。
        prev_end = reader.line_num
        for row in reader:
            start = prev_end + 1
            prev_end = reader.line_num
            if not row or all((c or "").strip() == "" for c in row):
                continue
            key = row[ki] if ki < len(row) else ""
            qty_raw = (row[qi] if qi < len(row) else "").strip()
            records.append(make_record(key, qty_raw, start))
    return {
        "label": label,
        "file": Path(path).name,
        "sheet": "―",
        "records": records,
        "by_key": group_by_key(records),
    }


def read_xlsx_side(path, label, key_col, qty_col, sheet_name):
    wb = load_workbook(path, data_only=True)
    if sheet_name:
        if sheet_name not in wb.sheetnames:
            raise ValueError(
                f"{label}ファイルにシート「{sheet_name}」が見つかりません。"
                f"利用可能なシート: {', '.join(wb.sheetnames)}"
            )
        ws = wb[sheet_name]
    else:
        ws = wb.active
    header = []
    for c in range(1, ws.max_column + 1):
        v = ws.cell(row=1, column=c).value
        header.append("" if v is None else str(v).strip())
    ki = find_col(header, key_col, label)
    qi = find_col(header, qty_col, label)
    records = []
    for r in range(2, ws.max_row + 1):
        row_vals = [ws.cell(row=r, column=c).value for c in range(1, ws.max_column + 1)]
        if all(v is None or (isinstance(v, str) and v.strip() == "") for v in row_vals):
            continue
        key = cell_display(ws.cell(row=r, column=ki + 1))
        qty_raw = cell_display(ws.cell(row=r, column=qi + 1))
        records.append(make_record(key, qty_raw, r))
    return {
        "label": label,
        "file": Path(path).name,
        "sheet": ws.title,
        "records": records,
        "by_key": group_by_key(records),
    }


def read_side(path, label, key_col, qty_col, sheet_name, encoding):
    suffix = Path(path).suffix.lower()
    if suffix == ".csv":
        return read_csv_side(path, label, key_col, qty_col, encoding)
    if suffix in (".xlsx", ".xlsm"):
        return read_xlsx_side(path, label, key_col, qty_col, sheet_name)
    raise ValueError(f"{label}ファイルの形式に対応していません（.csv / .xlsx のみ）: {path}")


# ---------------------------------------------------------------------------
# 比較条件
# ---------------------------------------------------------------------------


def load_conditions(source, overrides):
    """条件 JSON（ファイルパスまたは JSON 文字列）と個別オプションから条件を読む。

    戻り値: {"基準日時": str|None, "倉庫範囲": str|None, "単位": str|None}
    未指定の項目は None（＝不明）。
    """
    data = {}
    if source:
        p = Path(source)
        if p.is_file():
            text = p.read_text(encoding="utf-8")
        elif source.strip().startswith("{"):
            text = source
        else:
            raise ValueError(f"条件ファイルが見つかりません: {source}")
        raw = json.loads(text)
        for field, aliases in COND_ALIASES.items():
            for a in aliases:
                if a in raw and raw[a] not in (None, ""):
                    data[field] = str(raw[a]).strip()
                    break
    for field, val in overrides.items():
        if val:
            data[field] = str(val).strip()
    return {f: data.get(f) for f in COND_FIELDS}


def condition_status(lcond, scond):
    """比較条件の状態を返す: ("一致", []) または ("要確認", [理由...])。"""
    problems = []
    for f in COND_FIELDS:
        lv, sv = lcond.get(f), scond.get(f)
        if lv is None or sv is None:
            missing = []
            if lv is None:
                missing.append("台帳")
            if sv is None:
                missing.append("棚卸")
            problems.append(f"{f}が不明（{'・'.join(missing)}側）")
        elif lv != sv:
            problems.append(f"{f}が不一致（台帳: {lv} / 棚卸: {sv}）")
    if problems:
        return "要確認", problems
    return "一致", []


# ---------------------------------------------------------------------------
# 照合
# ---------------------------------------------------------------------------


def qty_bad_reason(side_label, rec):
    if rec["qty_raw"] == "":
        return f"{side_label}側の数量が未入力"
    return f"{side_label}側の数量が数値ではない（「{rec['qty_raw']}」）"


def rows_str(rows):
    if not rows:
        return "―"
    return "、".join(str(r["row"]) for r in rows)


def qty_cell_value(rows):
    """明細の数量セルに入れる値。単一行かつ数値なら数値、それ以外は表示文字列。"""
    if not rows:
        return MISSING_MARK
    if len(rows) == 1:
        r = rows[0]
        if r["qty_ok"]:
            return r["qty"]
        return r["qty_raw"] if r["qty_raw"] != "" else "（欠損）"
    parts = []
    for r in rows:
        if r["qty_ok"]:
            parts.append(str(r["qty"]))
        else:
            parts.append(r["qty_raw"] if r["qty_raw"] != "" else "（欠損）")
    return " / ".join(parts)


def classify(key, lrows, srows, conditions_ok=True, cond_problems=None):
    """1キー分の判定を行う。

    比較条件が要確認（conditions_ok=False）の場合、数量の比較で決まる
    一致・差異は確定せず「要確認（比較条件要確認）」とする。元の数量は
    そのまま残し、確定差分は空欄にし、確定した一致・差異には数えない。
    片側のみ・既存の要確認（重複・数量欠損）は数量の比較によらないため
    そのままの判定とする。
    """
    base = {
        "key": key if key != "" else NO_KEY_MARK,
        "l_qty": qty_cell_value(lrows),
        "s_qty": qty_cell_value(srows),
        "diff": None,
        "l_rows": rows_str(lrows),
        "s_rows": rows_str(srows),
    }

    if key == "":
        base.update(
            category="要確認",
            reason="キーが空の行があるため、照合できません",
            proposal=PROPOSAL_CHECK,
        )
        return base

    dup_notes = []
    if len(lrows) > 1:
        dup_notes.append(
            f"台帳側でキーが重複しています（{len(lrows)}行：{rows_str(lrows)}行目）"
        )
    if len(srows) > 1:
        dup_notes.append(
            f"棚卸側でキーが重複しています（{len(srows)}行：{rows_str(srows)}行目）"
        )
    if dup_notes:
        base.update(
            category="要確認",
            reason="。".join(dup_notes) + "。合算はしていません",
            proposal=PROPOSAL_CHECK,
        )
        return base

    if lrows and srows:
        l, s = lrows[0], srows[0]
        bad = []
        if not l["qty_ok"]:
            bad.append(qty_bad_reason("台帳", l))
        if not s["qty_ok"]:
            bad.append(qty_bad_reason("棚卸", s))
        if bad:
            base.update(
                category="要確認",
                reason="。".join(bad) + "のため、差分を確定できません",
                proposal=PROPOSAL_CHECK,
            )
            return base
        if not conditions_ok:
            problems = " / ".join(cond_problems) if cond_problems else "比較条件が不明または不一致"
            base.update(
                category="比較条件要確認",
                reason=f"比較条件要確認（{problems}）のため、差分を確定できません",
                proposal=PROPOSAL_CONDITION,
            )
            return base
        diff = s["qty"] - l["qty"]
        base["diff"] = diff
        if diff == 0:
            base.update(
                category="一致",
                reason="両方の数量が一致しています",
                proposal=PROPOSAL_MATCH,
            )
        else:
            base.update(
                category="差異",
                reason=f"数量に差があります（台帳 {l['qty']} / 棚卸 {s['qty']}）",
                proposal=PROPOSAL_DIFF,
            )
        return base

    if lrows:
        l = lrows[0]
        if not l["qty_ok"]:
            base.update(
                category="要確認",
                reason="台帳にのみ記録がありますが、"
                + qty_bad_reason("台帳", l)
                + "のため、確定できません",
                proposal=PROPOSAL_CHECK,
            )
            return base
        base.update(
            category="片側のみ",
            reason="台帳にのみ記録があります（棚卸側に記録なし）",
            proposal=PROPOSAL_LEDGER_ONLY,
        )
        return base

    # 棚卸のみ
    s = srows[0]
    if not s["qty_ok"]:
        base.update(
            category="要確認",
            reason="棚卸にのみ記録がありますが、"
            + qty_bad_reason("棚卸", s)
            + "のため、確定できません",
            proposal=PROPOSAL_CHECK,
        )
        return base
    base.update(
        category="片側のみ",
        reason="棚卸にのみ記録があります（台帳側に記録なし）",
        proposal=PROPOSAL_STOCKTAKE_ONLY,
    )
    return base


def reconcile(ledger, stocktake, conditions_ok=True, cond_problems=None):
    keys = set(ledger["by_key"]) | set(stocktake["by_key"])
    results = [
        classify(k, ledger["by_key"].get(k, []), stocktake["by_key"].get(k, []),
                 conditions_ok, cond_problems)
        for k in keys
    ]
    results.sort(key=lambda r: (CATEGORY_ORDER[r["category"]], r["key"]))
    return results


# ---------------------------------------------------------------------------
# レポート出力
# ---------------------------------------------------------------------------

FILL_TITLE = PatternFill("solid", fgColor="1F4E79")
FILL_SECTION = PatternFill("solid", fgColor="D9E2F3")
FILL_HEADER = PatternFill("solid", fgColor="404040")
FILL_BY_CATEGORY = {
    "差異": PatternFill("solid", fgColor="FCE4E4"),
    "片側のみ": PatternFill("solid", fgColor="FFF2CC"),
    "要確認": PatternFill("solid", fgColor="FDEBD0"),
    "比較条件要確認": PatternFill("solid", fgColor="E8DAEF"),
    "一致": PatternFill("solid", fgColor="E2EFDA"),
}
THIN = Side(style="thin", color="BFBFBF")
BORDER = Border(left=THIN, right=THIN, top=THIN, bottom=THIN)

DETAIL_HEADERS = [
    "品番",
    "台帳数量",
    "棚卸数量",
    "差分（棚卸 − 台帳）",
    "判定",
    "判定理由",
    "次の対応（提案）",
    "台帳 元ファイル",
    "台帳 シート",
    "台帳 行番号",
    "棚卸 元ファイル",
    "棚卸 シート",
    "棚卸 行番号",
]
DETAIL_WIDTHS = [14, 12, 12, 15, 10, 48, 30, 18, 12, 11, 18, 12, 11]

NOTES = [
    "※ 差異は、不足・過剰などの原因を断定するものではありません。",
    "※ 比較条件が「要確認」の場合、基準日時・倉庫範囲・単位をそろえてから判断してください。数量の一致・差異は確定せず、明細は「比較条件要確認」として差分は空欄にしています。",
    "※ 「片側のみ」は相手側に記録そのものがないことを示します。数量が実際に 0 の記録とは区別しています。",
    "※ キー重複・数量欠損の行は合算・補完せず「要確認」としています。",
    "※ 行番号は元ファイルのレコードの開始行です（ヘッダーを 1 行目として数えます）。",
]


FORMULA_LEADERS = ("=", "+", "-", "@", "\t", "\r")


def set_cell(ws, row, column, value):
    """セルに値を書き、元データ由来の文字列が意図しない Excel 数式にならないようにする。

    先頭が = + - @ などの文字列は、共有文字列（data_type="s"）として
    出力する。値そのまま（先頭に ' は付かない）で文字列として扱われ、
    Excel で数式として解釈されることはない。
    """
    c = ws.cell(row=row, column=column, value=value)
    if isinstance(value, str) and value[:1] in FORMULA_LEADERS:
        c.data_type = "s"
    return c


def write_report(out_path, ledger, stocktake, lcond, scond, cond_stat, cond_problems,
                 results, key_col, ledger_qty_col, stocktake_qty_col):
    wb = Workbook()
    ws = wb.active
    ws.title = "照合結果"

    counts = {c: 0 for c in CATEGORY_ORDER}
    for r in results:
        counts[r["category"]] += 1

    # タイトル部
    ws["A1"] = "照合レポート（在庫台帳 × 棚卸実績）"
    ws["A1"].font = Font(bold=True, size=14, color="FFFFFF")
    ws["A1"].fill = FILL_TITLE
    ws.merge_cells("A1:M1")
    ws["A2"] = f"作成日時： {datetime.now().strftime('%Y-%m-%d %H:%M')}"
    ws["A3"] = f"台帳ファイル： {ledger['file']}（シート： {ledger['sheet']}）"
    ws["A4"] = f"棚卸ファイル： {stocktake['file']}（シート： {stocktake['sheet']}）"
    ws["A5"] = (
        f"照合キー列： {key_col} ／ 台帳数量列： {ledger_qty_col}"
        f" ／ 棚卸数量列： {stocktake_qty_col}"
    )

    # 比較条件の記録
    row = 7
    ws.cell(row=row, column=1, value="■ 比較条件の記録").font = Font(bold=True)
    ws.cell(row=row, column=1).fill = FILL_SECTION
    ws.merge_cells(start_row=row, start_column=1, end_row=row, end_column=4)
    row += 1
    for col, name in enumerate(["項目", "台帳", "棚卸"], start=1):
        c = ws.cell(row=row, column=col, value=name)
        c.font = Font(bold=True)
        c.border = BORDER
    row += 1
    for f in COND_FIELDS:
        set_cell(ws, row, 1, f).border = BORDER
        set_cell(ws, row, 2, lcond.get(f) or "不明").border = BORDER
        set_cell(ws, row, 3, scond.get(f) or "不明").border = BORDER
        row += 1
    c = set_cell(ws, row, 1, "比較条件")
    c.font = Font(bold=True)
    c.border = BORDER
    c = set_cell(ws, row, 2, cond_stat)
    c.font = Font(bold=True)
    c.border = BORDER
    c = set_cell(ws, row, 3,
                 " / ".join(cond_problems) if cond_problems else "―")
    c.border = BORDER
    row += 2

    # 件数サマリ
    ws.cell(row=row, column=1, value="■ 件数サマリ").font = Font(bold=True)
    ws.cell(row=row, column=1).fill = FILL_SECTION
    ws.merge_cells(start_row=row, start_column=1, end_row=row, end_column=4)
    row += 1
    for cat in SUMMARY_CATEGORIES:
        ws.cell(row=row, column=1, value=cat).border = BORDER
        ws.cell(row=row, column=2, value=counts[cat]).border = BORDER
        row += 1
    ws.cell(row=row, column=1, value="合計").font = Font(bold=True)
    ws.cell(row=row, column=1).border = BORDER
    c = ws.cell(row=row, column=2, value=len(results))
    c.font = Font(bold=True)
    c.border = BORDER
    row += 2

    # 明細
    ws.cell(row=row, column=1, value="■ 明細").font = Font(bold=True)
    ws.cell(row=row, column=1).fill = FILL_SECTION
    ws.merge_cells(start_row=row, start_column=1, end_row=row, end_column=13)
    row += 1
    header_row = row
    for col, name in enumerate(DETAIL_HEADERS, start=1):
        c = ws.cell(row=row, column=col, value=name)
        c.font = Font(bold=True, color="FFFFFF")
        c.fill = FILL_HEADER
        c.border = BORDER
        c.alignment = Alignment(horizontal="center", vertical="center", wrap_text=True)
    row += 1
    for r in results:
        values = [
            r["key"],
            r["l_qty"],
            r["s_qty"],
            r["diff"] if r["diff"] is not None else "",
            r["category"],
            r["reason"],
            r["proposal"],
            ledger["file"],
            ledger["sheet"],
            r["l_rows"],
            stocktake["file"],
            stocktake["sheet"],
            r["s_rows"],
        ]
        for col, v in enumerate(values, start=1):
            c = set_cell(ws, row, col, v)
            c.border = BORDER
            if col == 1:
                c.number_format = "@"  # 品番は文字列（先頭ゼロ維持）
            if col in (6, 7):
                c.alignment = Alignment(wrap_text=True, vertical="top")
            if col == 5:
                c.fill = FILL_BY_CATEGORY[r["category"]]
                c.alignment = Alignment(horizontal="center")
        row += 1
    ws.freeze_panes = ws.cell(row=header_row + 1, column=1).coordinate
    row += 1
    for note in NOTES:
        ws.cell(row=row, column=1, value=note)
        ws.merge_cells(start_row=row, start_column=1, end_row=row, end_column=13)
        row += 1

    for col, w in enumerate(DETAIL_WIDTHS, start=1):
        from openpyxl.utils import get_column_letter

        ws.column_dimensions[get_column_letter(col)].width = w

    wb.save(out_path)
    return counts


# ---------------------------------------------------------------------------
# メイン
# ---------------------------------------------------------------------------


def main(argv=None):
    ap = argparse.ArgumentParser(
        description="在庫台帳 × 棚卸実績 照合ツール（初版）"
    )
    ap.add_argument("--ledger", required=True, help="台帳ファイル（.csv / .xlsx）")
    ap.add_argument("--stocktake", required=True, help="棚卸ファイル（.csv / .xlsx）")
    ap.add_argument("--key", default="品番", help="照合キー列名（両ファイル共通。既定: 品番）")
    ap.add_argument("--ledger-key", default=None, help="台帳の照合キー列名（省略時: --key と同じ）")
    ap.add_argument("--stocktake-key", default=None, help="棚卸の照合キー列名（省略時: --key と同じ）")
    ap.add_argument("--ledger-qty", default="数量", help="台帳の数量列名（既定: 数量）")
    ap.add_argument("--stocktake-qty", default="数量", help="棚卸の数量列名（既定: 数量）")
    ap.add_argument("--ledger-sheet", default=None, help="台帳 XLSX のシート名（省略時: 先頭シート）")
    ap.add_argument("--stocktake-sheet", default=None, help="棚卸 XLSX のシート名（省略時: 先頭シート）")
    ap.add_argument("--ledger-encoding", default="utf-8-sig", help="台帳 CSV の文字コード（既定: utf-8-sig）")
    ap.add_argument("--stocktake-encoding", default="utf-8-sig", help="棚卸 CSV の文字コード（既定: utf-8-sig）")
    ap.add_argument("--ledger-conditions", default=None, help="台帳の比較条件 JSON（ファイルパスまたは JSON 文字列）")
    ap.add_argument("--stocktake-conditions", default=None, help="棚卸の比較条件 JSON（ファイルパスまたは JSON 文字列）")
    ap.add_argument("--ledger-as-of", default=None, help="台帳の基準日時（条件 JSON より優先）")
    ap.add_argument("--ledger-warehouse", default=None, help="台帳の倉庫範囲")
    ap.add_argument("--ledger-unit", default=None, help="台帳の単位")
    ap.add_argument("--stocktake-as-of", default=None, help="棚卸の基準日時（条件 JSON より優先）")
    ap.add_argument("--stocktake-warehouse", default=None, help="棚卸の倉庫範囲")
    ap.add_argument("--stocktake-unit", default=None, help="棚卸の単位")
    ap.add_argument("--out", required=True, help="出力 Excel ファイル")
    args = ap.parse_args(argv)

    try:
        ledger_key = args.ledger_key or args.key
        stocktake_key = args.stocktake_key or args.key
        ledger = read_side(args.ledger, "台帳", ledger_key, args.ledger_qty,
                           args.ledger_sheet, args.ledger_encoding)
        stocktake = read_side(args.stocktake, "棚卸", stocktake_key, args.stocktake_qty,
                              args.stocktake_sheet, args.stocktake_encoding)
        lcond = load_conditions(
            args.ledger_conditions,
            {"基準日時": args.ledger_as_of, "倉庫範囲": args.ledger_warehouse,
             "単位": args.ledger_unit},
        )
        scond = load_conditions(
            args.stocktake_conditions,
            {"基準日時": args.stocktake_as_of, "倉庫範囲": args.stocktake_warehouse,
             "単位": args.stocktake_unit},
        )
    except (ValueError, FileNotFoundError, json.JSONDecodeError) as e:
        print(f"エラー: {e}", file=sys.stderr)
        return 2

    cond_stat, cond_problems = condition_status(lcond, scond)
    results = reconcile(ledger, stocktake, cond_stat == "一致", cond_problems)
    if ledger_key == stocktake_key:
        key_display = ledger_key
    else:
        key_display = f"台帳「{ledger_key}」／棚卸「{stocktake_key}」"
    counts = write_report(
        args.out, ledger, stocktake, lcond, scond, cond_stat, cond_problems,
        results, key_display, args.ledger_qty, args.stocktake_qty,
    )

    print(f"出力: {args.out}")
    print(f"比較条件: {cond_stat}"
          + (f"（{' / '.join(cond_problems)}）" if cond_problems else ""))
    print(f"一致 {counts['一致']} / 差異 {counts['差異']} / "
          f"片側のみ {counts['片側のみ']} / 要確認 {counts['要確認']} / "
          f"比較条件要確認 {counts['比較条件要確認']} / "
          f"合計 {len(results)}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
