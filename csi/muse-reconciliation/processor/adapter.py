import argparse
import hashlib
import json
import os
from pathlib import Path

import reconcile as muse


def sha256(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def read_input(root, role, label, spec, hashes):
    name = spec["file"]
    if name.lower() not in (role + ".csv", role + ".xlsx"):
        raise ValueError("invalid input filename")
    path = root / name
    if path.is_junction() or path.is_symlink() or hashes[name] != spec["sha256"] or sha256(path) != hashes[name]:
        raise ValueError("input hash mismatch")
    side = muse.read_side(path, label, spec["key"], spec["quantity"], spec["sheet"], spec["encoding"])
    fields = spec["conditions"]
    conditions = {jp: fields[key] for jp, key in (("基準日時", "as_of"), ("倉庫範囲", "warehouse_scope"), ("単位", "unit"))}
    return side, conditions


def process(request_path, dest):
    request = json.loads(request_path.read_text(encoding="utf-8-sig"))
    job = request_path.parent
    attempt = request["attempt"]
    if (request["schema_version"] != 1 or job.name != request["job_id"]
            or type(attempt) is not int or attempt < 1
            or dest.resolve() != job.resolve() / "attempts" / str(attempt)):
        raise ValueError("invalid job or attempt")
    specs = request["inputs"]
    hashes = request["input_hashes"]
    ledger, left = read_input(job / "input", "ledger", "台帳", specs["ledger"], hashes)
    stock, right = read_input(job / "input", "stocktake", "棚卸", specs["stocktake"], hashes)
    status, problems = muse.condition_status(left, right)
    rows = muse.reconcile(ledger, stock, status == "一致", problems)
    counts = dict.fromkeys(("matched", "different", "left_only", "right_only", "review", "condition_review"), 0)
    for row in rows:
        if problems:
            # KAGARI requires the condition gate for every row, including one-sided records.
            if row["category"] != "比較条件要確認":
                row["reason"] = " / ".join(problems) + "。" + row["reason"]
            row.update(category="比較条件要確認", diff=None, proposal=muse.PROPOSAL_CONDITION)
            category = "condition_review"
        elif row["category"] == "片側のみ":
            category = "right_only" if row["l_rows"] == muse.rows_str([]) else "left_only"
        else:
            category = {"一致": "matched", "差異": "different", "要確認": "review"}[row["category"]]
        counts[category] += 1
    counts["total"] = len(rows)
    ledger_key, stock_key = (specs[r]["key"] for r in ("ledger", "stocktake"))
    display = ledger_key if ledger_key == stock_key else f"台帳「{ledger_key}」／棚卸「{stock_key}」"
    report = dest / "report.xlsx"
    tmp = dest / "report.pending.xlsx"
    muse.write_report(tmp, ledger, stock, left, right, status, problems, rows, display,
                      specs["ledger"]["quantity"], specs["stocktake"]["quantity"])
    os.replace(tmp, report)
    result = dict(schema_version=1, job_id=job.name, attempt=attempt, input_hashes=hashes,
                  outcome="matched" if counts["matched"] == len(rows) and not problems else "review",
                  report=dict(path=report.name, sha256=sha256(report)), counts=counts, error_code=None)
    pending = dest / "result.pending.json"
    pending.write_text(json.dumps(result, ensure_ascii=False), encoding="utf-8")
    os.replace(pending, dest / "result.json")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--request", type=Path, required=True)
    parser.add_argument("--attempt-dir", type=Path, required=True)
    args = parser.parse_args()
    process(args.request, args.attempt_dir)
