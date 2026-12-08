#!/usr/bin/env python3
"""将 ECDICT CSV 转为应用使用的只读 SQLite 词库。仅开发阶段需要 Python。"""
import csv
import sqlite3
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DEFAULT_CSV = Path(r"D:\workbuddy\tmp\ECDICT\ecdict.csv")
source = Path(sys.argv[1]) if len(sys.argv) > 1 else DEFAULT_CSV
target = ROOT / "resources" / "dictionary.db"
target.parent.mkdir(parents=True, exist_ok=True)
if target.exists():
    target.unlink()

if not source.exists():
    raise SystemExit(f"找不到 ECDICT 数据文件：{source}")

connection = sqlite3.connect(target)
connection.executescript("""
PRAGMA journal_mode=OFF;
PRAGMA synchronous=OFF;
PRAGMA temp_store=MEMORY;
CREATE TABLE entries (
    id INTEGER PRIMARY KEY,
    word TEXT NOT NULL,
    sw TEXT NOT NULL,
    phonetic TEXT DEFAULT '',
    definition TEXT DEFAULT '',
    translation TEXT DEFAULT '',
    pos TEXT DEFAULT '',
    collins TEXT DEFAULT '',
    oxford INTEGER DEFAULT 0,
    tag TEXT DEFAULT '',
    bnc INTEGER DEFAULT 0,
    frq INTEGER DEFAULT 0,
    exchange TEXT DEFAULT ''
);
""")
fields = ["word", "phonetic", "definition", "translation", "pos", "collins", "oxford", "tag", "bnc", "frq", "exchange"]
insert = "INSERT INTO entries(word,sw,phonetic,definition,translation,pos,collins,oxford,tag,bnc,frq,exchange) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)"
count = 0
with source.open("r", encoding="utf-8-sig", newline="") as handle:
    reader = csv.DictReader(handle)
    batch = []
    for row in reader:
        word = (row.get("word") or "").strip()
        if not word:
            continue
        stripped = "".join(char for char in word.lower() if char.isalnum())
        values = [(row.get(field) or "").strip() for field in fields[1:]]
        try:
            values[5] = 1 if values[5] else 0
            values[7] = int(values[7] or 0)
            values[8] = int(values[8] or 0)
        except ValueError:
            values[7] = values[8] = 0
        batch.append((word, stripped, *values))
        if len(batch) >= 5000:
            connection.executemany(insert, batch)
            count += len(batch)
            batch.clear()
            if count % 100000 == 0:
                print(f"已导入 {count:,} 条", flush=True)
    if batch:
        connection.executemany(insert, batch)
        count += len(batch)
connection.commit()
print("正在创建查询索引…", flush=True)
connection.executescript("""
CREATE INDEX idx_entries_word ON entries(word COLLATE NOCASE);
CREATE INDEX idx_entries_sw ON entries(sw);
PRAGMA user_version=1;
""")
connection.commit()
connection.execute("PRAGMA optimize")
connection.close()
print(f"完成：{count:,} 条词条，{target.stat().st_size / 1024 / 1024:.1f} MB -> {target}")
