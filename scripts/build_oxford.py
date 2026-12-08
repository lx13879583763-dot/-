#!/usr/bin/env python3
"""将用户合法提供的 OALD10 MDX 转为本地结构化 SQLite，仅在构建阶段运行。"""
import copy
import json
import re
import sqlite3
import sys
import types
from pathlib import Path

# 此词库使用 zlib；readmdict 在未安装 LZO 的 Windows Python 上也会导入 lzo，提供仅占位模块。
try:
    import lzo  # noqa: F401
except ImportError:
    fake_lzo = types.ModuleType("lzo")
    fake_lzo.decompress = lambda *_: (_ for _ in ()).throw(RuntimeError("此构建器不支持 LZO 压缩词库"))
    sys.modules["lzo"] = fake_lzo

from bs4 import BeautifulSoup
from readmdict import MDX

ROOT = Path(__file__).resolve().parent.parent
SOURCE = Path(sys.argv[1]) if len(sys.argv) > 1 else Path(r"D:\Microsoft Edge\牛津英汉汉英高解双语第十版\oald10.mdx")
TARGET = ROOT / "resources" / "oxford.db"
TARGET.parent.mkdir(parents=True, exist_ok=True)
if TARGET.exists():
    TARGET.unlink()
if not SOURCE.exists():
    raise SystemExit(f"找不到牛津 MDX：{SOURCE}")


def clean(node):
    if not node:
        return ""
    return re.sub(r"\s+", " ", node.get_text(" ", strip=True)).strip()


def english(node):
    if not node:
        return ""
    clone = copy.deepcopy(node)
    for selector in ["xt", "deft", "ot", "at", "undt", "closedt", "audio-wr", "script", "style", "o10"]:
        for child in clone.find_all(selector):
            child.decompose()
    return clean(clone)


def unique(items, key):
    result = []
    seen = set()
    for item in items:
        marker = key(item)
        if marker and marker not in seen:
            seen.add(marker)
            result.append(item)
    return result


def parse_entry(html):
    soup = BeautifulSoup(html, "html.parser")
    headword = soup.find("h1", class_="headword")
    pos_node = soup.select_one(".webtop .pos")
    pos = clean(pos_node)
    uk = soup.select_one(".phons_br .phon")
    us = soup.select_one(".phons_n_am .phon")
    uk_audio = soup.select_one('.phons_br a[href^="sound://"]')
    us_audio = soup.select_one('.phons_n_am a[href^="sound://"]')
    definitions = []
    translations = []
    examples = []
    phrases = []
    grammar = []

    for sense in soup.select("li.sense"):
        definition = english(sense.find("span", class_="def"))
        chinese_node = sense.find("deft")
        chinese = clean(chinese_node)
        cefr = sense.get("cefr", "").upper()
        if definition:
            definitions.append(f"{pos or '释义'}{(' · ' + cefr) if cefr else ''}. {definition}")
        if chinese:
            translations.append(f"{pos}. {chinese}" if pos else chinese)
        for collocation in sense.find_all("span", class_="cf"):
            text = english(collocation)
            if text:
                phrases.append({"en": text, "zh": chinese})

    # 习语和短语动词在 OALD 中使用 idm / pv 标记。
    for node in soup.select(".idm, .pv"):
        text = english(node)
        if text and len(text) < 150:
            container = node.find_parent(class_=re.compile("idm-g|pv-g")) or node.parent
            chinese_node = container.find("deft") if container else None
            phrases.append({"en": text, "zh": clean(chinese_node)})

    for item in soup.select("ul.examples > li"):
        en = english(item.find("span", class_="x") or item.find("span", class_="unx"))
        zh_node = item.find("xt") or item.find("ot") or item.find("at")
        zh = clean(zh_node)
        if en:
            examples.append({"en": en, "zh": zh, "source": "牛津高阶第10版"})

    form_names = {"thirdps": "第三人称单数", "past": "过去式", "pastpart": "过去分词", "prespart": "现在分词"}
    for row in soup.select("tr.verb_form"):
        form = row.get("form", "")
        if form not in form_names:
            continue
        cell = copy.deepcopy(row.find("td", class_="verb_form"))
        if not cell:
            continue
        for phonetic in cell.find_all(class_="phonetics"):
            phonetic.decompose()
        prefix = cell.find("span", class_="vf_prefix")
        if prefix:
            prefix.decompose()
        value = clean(cell)
        if value:
            grammar.append({"name": form_names[form], "value": value})

    for inflection in soup.select(".webtop .inflections"):
        value = clean(inflection)
        if value:
            grammar.append({"name": "词形变化", "value": value})
    for labels in soup.select(".webtop .labels"):
        value = clean(labels)
        if value:
            grammar.append({"name": "用法标签", "value": value})
    for variant in soup.select(".webtop .variants"):
        value = clean(variant)
        if value:
            grammar.append({"name": "拼写变体", "value": value})
    if pos:
        grammar.append({"name": "词性", "value": pos})
    head_cefr = soup.select_one('.webtop a[href*="ox3000&level="], .webtop a[href*="ox5000&level="]')
    if head_cefr:
        match = re.search(r"level=([a-c][12])", head_cefr.get("href", ""), re.I)
        if match:
            grammar.append({"name": "CEFR 等级", "value": match.group(1).upper()})

    return {
        "phonetic_uk": clean(uk).strip("/"),
        "phonetic_us": clean(us).strip("/"),
        "audio_uk": uk_audio.get("href", "")[8:] if uk_audio else "",
        "audio_us": us_audio.get("href", "")[8:] if us_audio else "",
        "pos": pos,
        "oxford3000": 1 if headword and headword.get("ox3000") == "y" else 0,
        "definitions": unique(definitions, lambda x: x)[:40],
        "translations": unique(translations, lambda x: x)[:40],
        "examples": unique(examples, lambda x: (x["en"], x["zh"]))[:20],
        "phrases": unique(phrases, lambda x: (x["en"], x["zh"]))[:30],
        "grammar": unique(grammar, lambda x: (x["name"], x["value"]))[:30],
    }


connection = sqlite3.connect(TARGET)
connection.executescript("""
PRAGMA journal_mode=OFF;
PRAGMA synchronous=OFF;
PRAGMA temp_store=MEMORY;
CREATE TABLE entries (
    word TEXT PRIMARY KEY COLLATE NOCASE,
    sw TEXT NOT NULL,
    phonetic_uk TEXT,
    phonetic_us TEXT,
    audio_uk TEXT,
    audio_us TEXT,
    pos TEXT,
    oxford3000 INTEGER DEFAULT 0,
    definitions TEXT,
    translations TEXT,
    examples TEXT,
    phrases TEXT,
    grammar TEXT
);
CREATE TABLE aliases(alias TEXT PRIMARY KEY COLLATE NOCASE, target TEXT NOT NULL);
CREATE TABLE metadata(key TEXT PRIMARY KEY, value TEXT);
""")
insert = """INSERT OR REPLACE INTO entries(word,sw,phonetic_uk,phonetic_us,audio_uk,audio_us,pos,oxford3000,definitions,translations,examples,phrases,grammar)
VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)"""
mdx = MDX(str(SOURCE))
redirects = []
count = 0
batch = []
for raw_key, raw_value in mdx.items():
    key = raw_key.decode("utf-8", "replace").strip("\x00").strip()
    if not key or key.startswith("__"):
        continue
    html = raw_value.decode("utf-8", "replace").strip("\x00")
    if html.startswith("@@@LINK="):
        redirects.append((key, html[8:].strip()))
        continue
    if "<" not in html:
        continue
    try:
        item = parse_entry(html)
    except Exception as error:
        print(f"跳过无法解析的词条 {key}: {error}", file=sys.stderr)
        continue
    stripped = "".join(char for char in key.lower() if char.isalnum())
    batch.append((key, stripped, item["phonetic_uk"], item["phonetic_us"], item["audio_uk"], item["audio_us"], item["pos"], item["oxford3000"],
                  json.dumps(item["definitions"], ensure_ascii=False), json.dumps(item["translations"], ensure_ascii=False),
                  json.dumps(item["examples"], ensure_ascii=False), json.dumps(item["phrases"], ensure_ascii=False),
                  json.dumps(item["grammar"], ensure_ascii=False)))
    if len(batch) >= 1000:
        connection.executemany(insert, batch)
        count += len(batch)
        batch.clear()
        if count % 10000 == 0:
            print(f"已转换 {count:,} 条牛津词条", flush=True)
if batch:
    connection.executemany(insert, batch)
    count += len(batch)
connection.executemany("INSERT OR REPLACE INTO aliases(alias,target) VALUES(?,?)", redirects)
connection.execute("INSERT INTO metadata VALUES(?,?)", ("title", "牛津高阶英汉双解词典（第10版）"))
connection.execute("INSERT INTO metadata VALUES(?,?)", ("source_file", SOURCE.name))
connection.commit()
print("正在创建牛津词库索引并解析跳转…", flush=True)
connection.executescript("CREATE INDEX idx_oxford_sw ON entries(sw); CREATE INDEX idx_aliases_target ON aliases(target);")
# 跳转词保留在 aliases 表中，由应用查询时跟随，避免重复存储正文。
connection.commit()
connection.execute("PRAGMA optimize")
connection.close()
print(f"完成：{count:,} 条牛津正文，{len(redirects):,} 条跳转，{TARGET.stat().st_size / 1024 / 1024:.1f} MB -> {TARGET}")
