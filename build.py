"""Build index.html from original.html: tag each text block with its source range and add the review layer."""
import hashlib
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


def main():
    src = (HERE / "original.html").read_text(encoding="utf8")
    assert "\r" not in src
    version = hashlib.sha256(src.encode()).hexdigest()[:12]
    out = src
    for start, end in sorted(Blocks(src).found, reverse=True):
        # JavaScript string offsets count UTF-16 units
        a, b = (len(src[:i].encode("utf-16-le")) // 2 for i in (start, end))
        out = out[: start - 1] + f' data-rv="{a}-{b}">' + out[start:]
    js, css = (hashlib.sha256((HERE / f).read_bytes()).hexdigest()[:8] for f in ("review.js", "review.css"))
    out = out.replace("<title>", f'<link rel="stylesheet" href="review.css?v={css}">\n<title>', 1)
    out += f'\n<script src="review.js?v={js}" data-version="{version}"></script>\n'
    (HERE / "index.html").write_text(out, encoding="utf8")
    print(version, out.count("data-rv="), "blocks")


if __name__ == "__main__":
    main()
