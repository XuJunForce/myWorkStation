"""Regenerate the local, variable-weight board fonts only when changing presets.

Install fonttools[woff] in a virtualenv. Pass an unmodified copy of
https://github.com/google/fonts/raw/main/ofl/notosanssc/NotoSansSC%5Bwght%5D.ttf
as the single argument. No document or clipboard data is used.
"""
from hashlib import sha256
from pathlib import Path
import re
import sys

from fontTools import subset
from fontTools.ttLib import TTFont

board = Path(__file__).resolve().parents[1] / 'web/src/whiteboard'
dest = board / 'fonts'
source = Path(sys.argv[1])
if sha256(source.read_bytes()).hexdigest() != 'a3041811a78c361b1de50f953c805e0244951c21c5bd412f7232ef0d899af0da':
    sys.exit('Expected the Noto Sans SC 2.004 font used by the whiteboard')
license_text = (dest / 'OFL.txt').read_text(encoding='utf-8')
latin = set(range(32, 256)) | set(range(0x2000, 0x2070))
punctuation = set(range(0x3000, 0x3040)) | set(range(0xFF01, 0xFF60))
symbols = set(map(ord, '←→↑↓↵│✓⇧①②③④⑤⑥⑦⑧⑨⑩✔✕©®。•￥'))
presets = {ord(c) for path in board.glob('*.ts*')
           for c in re.findall('[\u3000-\u9fff\uff00-\uffef]', path.read_text(encoding='utf-8'))}
common = {ord(c) for a in range(0xB0, 0xF8) for b in range(0xA1, 0xFF)
          for c in bytes([a, b]).decode('gb2312', 'ignore')}
core = latin | symbols | presets | punctuation

for name, chars in [('board-sans', core), ('board-sans-sc', common - core)]:
    font = TTFont(source, recalcTimestamp=False)
    options = subset.Options()
    options.hinting = False
    options.name_IDs = ['*']
    options.layout_features = ['kern', 'liga', 'ccmp', 'calt', 'locl']
    tool = subset.Subsetter(options=options)
    tool.populate(unicodes=chars)
    tool.subset(font)
    # Keep the complete licence even inside a standalone, exported SVG.
    font['name'].setName(license_text, 13, 3, 1, 0x409)
    font.flavor = 'woff2'
    font.save(dest / (name + '.woff2'))
    if name == 'board-sans':
        covered = ''.join(chr(c) for c in sorted(font.getBestCmap()) if 0x3400 <= c <= 0x9FFF)
        (dest / 'core-han.txt').write_text(covered + '\n', encoding='utf-8')
