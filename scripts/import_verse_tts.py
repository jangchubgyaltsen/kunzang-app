#!/usr/bin/env python3
"""把 mms_tts.py 生成的词音频收进仓库。

用法（在 w 的电脑上，mms_tts.py 跑完以后）：
  python3 scripts/import_verse_tts.py
读 scripts/data/verse-tts-todo.tsv（id → 词）和 scripts/<id>.mp3，按内容哈希改名放进
scripts/data/verse-extra-audio/，写 scripts/data/verse-extra-audio.tsv（词 → 文件）。
然后跑 build_verses.py，新词的发音就进了 public/verse/w/。
"""
import hashlib
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / 'scripts'
DST = ROOT / 'scripts/data/verse-extra-audio'
todo = [l.split('\t') for l in (ROOT / 'scripts/data/verse-tts-todo.tsv').read_text(encoding='utf-8').splitlines()[1:] if l]
DST.mkdir(parents=True, exist_ok=True)
rows = ['word\tfile']
for iid, word in todo:
    mp3 = SRC / f'{iid}.mp3'
    if not mp3.exists():
        continue
    b = mp3.read_bytes()
    name = hashlib.sha1(b).hexdigest()[:16] + '.mp3'
    (DST / name).write_bytes(b)
    rows.append(f'{word}\t{name}')
(ROOT / 'scripts/data/verse-extra-audio.tsv').write_text('\n'.join(rows) + '\n', encoding='utf-8')
print(f'收进 {len(rows) - 1} / {len(todo)} 个词的发音')
