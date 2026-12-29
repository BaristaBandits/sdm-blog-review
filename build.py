"""Build index.html from original.html: tag each text block with its source range and add the review layer."""
import difflib
import hashlib
import json
import sys
from html.parser import HTMLParser
from pathlib import Path

HERE = Path(__file__).parent
BLOCKS = {"p", "h1", "h2", "h3", "h4", "li", "figcaption", "td", "th", "div", "summary"}
SKIP = {"svg", "script", "style", "button", "pre", "title"}
SKIP_IDS = {"sf-phase"}  # rewritten by the page's own scripts
SKIP_CLASSES = {"wr-topbar-right"}  # holds the running race clock


class Blocks(HTMLParser):
    def __init__(self, src):
        super().__init__(convert_charrefs=False)
        self.starts = [0]
        for line in src.split("\n"):
            self.starts.append(self.starts[-1] + len(line) + 1)
        self.stack, self.skip, self.found = [], 0, []
        self.feed(src)

    def pos(self):
        line, col = self.getpos()
        return self.starts[line - 1] + col

    def handle_starttag(self, tag, attrs):
        if tag in SKIP:
            self.skip += 1
        elif tag in BLOCKS and not self.skip:
            for b in self.stack:
                b["leaf"] = False
            end = self.pos() + len(self.get_starttag_text())
            self.stack.append({"tag": tag, "id": dict(attrs).get("id"), "class": dict(attrs).get("class"), "start": end, "leaf": True, "text": False})

    def handle_endtag(self, tag):
        if tag in SKIP:
            self.skip -= 1
        elif tag in BLOCKS and not self.skip:
            b = self.stack.pop()
            assert b["tag"] == tag, (b, tag, self.getpos())
            if b["leaf"] and b["text"] and b["id"] not in SKIP_IDS and b["class"] not in SKIP_CLASSES:
                self.found.append((b["start"], self.pos()))

    def handle_data(self, data):
        if data.strip() and not self.skip and self.stack:
            self.stack[-1]["text"] = True


def utf16_range(src, start, end):
    # JavaScript string offsets count UTF-16 units
    return "-".join(str(len(src[:i].encode("utf-16-le")) // 2) for i in (start, end))


def version_of(src):
    return hashlib.sha256(src.encode()).hexdigest()[:12]


def write_migration(old, new):
    """Map unchanged blocks from the previous post so reviews started on it carry over."""
    a, b = sorted(Blocks(old).found), sorted(Blocks(new).found)
    sm = difflib.SequenceMatcher(None, [old[i:j] for i, j in a], [new[i:j] for i, j in b], autojunk=False)
    ranges = {utf16_range(old, *a[m.a + k]): utf16_range(new, *b[m.b + k]) for m in sm.get_matching_blocks() for k in range(m.size)}
    data = json.dumps({"version": version_of(old), "map": ranges})
    (HERE / "migrate.js").write_text(f"window.RVW_PREVIOUS = {data};\n")
    print("carried over", len(ranges), "of", len(a), "blocks")


def main():
    src = (HERE / "original.html").read_text(encoding="utf8")
    assert "\r" not in src
    version = version_of(src)
    if len(sys.argv) > 1:
        write_migration(Path(sys.argv[1]).read_text(encoding="utf8"), src)
    out = src
    for start, end in sorted(Blocks(src).found, reverse=True):
        out = out[: start - 1] + f' data-rv="{utf16_range(src, start, end)}">' + out[start:]
    js, css, mig = (hashlib.sha256((HERE / f).read_bytes()).hexdigest()[:8] for f in ("review.js", "review.css", "migrate.js"))
    out = out.replace("<title>", f'<link rel="stylesheet" href="review.css?v={css}">\n<title>', 1)
    out += f'\n<script src="migrate.js?v={mig}"></script>\n<script src="review.js?v={js}" data-version="{version}"></script>\n'
    (HERE / "index.html").write_text(out, encoding="utf8")
    print(version, out.count("data-rv="), "blocks")


if __name__ == "__main__":
    main()
