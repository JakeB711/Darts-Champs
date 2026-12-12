"""A small, forgiving wikitext reader: templates, links, tables and plain text.

It does not try to be a full MediaWiki parser. It reads the pieces the dashboard
needs and is written to survive editors changing the article's layout.
"""
from __future__ import annotations

import html
import re
from dataclasses import dataclass, field

COMMENT_RE = re.compile(r"<!--.*?-->", re.S)
REF_RE = re.compile(r"<ref[^>/]*/>|<ref[^>]*>.*?</ref>", re.S | re.I)


def clean(text: str) -> str:
    """Remove comments and references, which only get in the way."""
    return REF_RE.sub("", COMMENT_RE.sub("", text or ""))


@dataclass
class Template:
    name: str
    params: dict  # positional params use keys "1", "2", ...
    start: int
    end: int
    raw: str = ""

    def get(self, *keys, default=""):
        for k in keys:
            if k in self.params and self.params[k].strip():
                return self.params[k].strip()
        return default


def split_top_level(text: str, sep: str = "|") -> list[str]:
    """Split on sep where it is not inside {{ }}, [[ ]] or {| |}."""
    parts, depth_t, depth_l, buf, i = [], 0, 0, [], 0
    while i < len(text):
        two = text[i:i + 2]
        if two == "{{":
            depth_t += 1; buf.append(two); i += 2; continue
        if two == "}}" and depth_t:
            depth_t -= 1; buf.append(two); i += 2; continue
        if two == "[[":
            depth_l += 1; buf.append(two); i += 2; continue
        if two == "]]" and depth_l:
            depth_l -= 1; buf.append(two); i += 2; continue
        if text[i] == sep and depth_t == 0 and depth_l == 0:
            parts.append("".join(buf)); buf = []; i += 1; continue
        buf.append(text[i]); i += 1
    parts.append("".join(buf))
    return parts


def find_matching(text: str, start: int, open_: str = "{{", close: str = "}}") -> int:
    """Index just past the close that matches the open at start, or -1."""
    depth, i = 0, start
    while i < len(text):
        if text.startswith(open_, i):
            depth += 1; i += len(open_); continue
        if text.startswith(close, i):
            depth -= 1; i += len(close)
            if depth == 0:
                return i
            continue
        i += 1
    return -1


def parse_template(raw: str, start: int = 0) -> Template:
    inner = raw[2:-2]
    parts = split_top_level(inner)
    name = parts[0].strip()
    params, pos = {}, 1
    for p in parts[1:]:
        key, eq, val = p.partition("=")
        # A named param has a simple key before '='; otherwise it is positional.
        if eq and re.fullmatch(r"\s*[\w \-]+\s*", key) and "{{" not in key and "[[" not in key:
            params[key.strip()] = val
        else:
            params[str(pos)] = p
            pos += 1
    return Template(name=name, params=params, start=start, end=start + len(raw), raw=raw)


def templates(text: str, top_level_only: bool = True) -> list[Template]:
    """All templates in text, in order. Top-level only by default."""
    out, i = [], 0
    while True:
        j = text.find("{{", i)
        if j < 0:
            break
        if text.startswith("{{{", j) and not text.startswith("{{{{", j):
            i = j + 3
            continue
        end = find_matching(text, j)
        if end < 0:
            break
        out.append(parse_template(text[j:end], j))
        if top_level_only:
            i = end
        else:
            i = j + 2
    return out


LINK_RE = re.compile(r"\[\[([^\[\]|]+)(?:\|([^\[\]]*))?\]\]")
SKIP_LINK_PREFIX = ("file:", "image:", "category:", "wikt:", "wp:", "help:")


def links(text: str) -> list[tuple[str, str]]:
    """(target, label) for each wiki link that is not a file or category."""
    res = []
    for m in LINK_RE.finditer(text or ""):
        target = m.group(1).strip()
        if target.lower().startswith(SKIP_LINK_PREFIX) or target.startswith("#"):
            continue
        label = (m.group(2) or target).strip()
        res.append((target.split("#")[0].strip(), label))
    return res


FLAG_TEMPLATES = re.compile(r"^(flag|flagicon|flagcountry|flagathlete|flagu|dartsflag|fb|fbaicon|flagdeco|flag icon)", re.I)
TEXT_TEMPLATES = re.compile(r"^(small|nowrap|abbr|resize|big|sup|sub|tooltip|color|font color|nobold|bold|ubl|hlist|plainlist|lang)\b", re.I)


def template_to_text(t: Template) -> str:
    n = t.name.lower()
    if FLAG_TEMPLATES.match(n):
        return ""
    if n.startswith(("birth date", "birth-date", "bda", "dob")):
        y, m, d = t.get("1"), t.get("2"), t.get("3")
        return f"{y}-{int(m):02d}-{int(d):02d}" if y.isdigit() and m.isdigit() and d.isdigit() else ""
    m = re.match(r"^tourn\s*(w|ru|f|sf|qf|lr|nh|dnq|dnp|[a-z0-9]{1,4})$", n)
    if m:  # performance-timeline cells: {{TournW|2025 UK Open}}, {{TournLR|2024 UK Open|4R}}
        if t.get("2"):
            return t.get("2")
        code = m.group(1).upper()
        return {"RU": "F"}.get(code, code)
    if n in ("dart score", "dartscore", "score"):
        a, b = t.get("1"), t.get("2")
        return f"{a}–{b}" if a or b else ""
    if n.startswith("hidden begin") or n == "hidden":
        return t.get("title", "1")
    if n in ("n/a", "na", "dash", "—", "-"):
        return ""
    if n in ("snd", "spaced ndash", "ndash", "–"):
        return " – "
    if n in ("nbsp", "space"):
        return " "
    if n.startswith(("efn", "refn", "sfn", "cite", "citation", "#tag", "notetag")):
        return ""
    if n in ("ubl", "unbulleted list", "plainlist", "hlist", "flatlist"):
        return ", ".join(plain(v) for k, v in sorted(t.params.items()) if k.isdigit())
    positional = [v for k, v in sorted(t.params.items(), key=lambda kv: int(kv[0]) if kv[0].isdigit() else 999) if k.isdigit()]
    if TEXT_TEMPLATES.match(n):
        return positional[0] if positional else ""
    # Unknown template: its last short positional value is usually the visible text.
    for v in reversed(positional):
        if v.strip():
            return v
    return ""


def plain(text: str) -> str:
    """Wikitext to readable plain text."""
    text = clean(text)
    for _ in range(6):  # templates can nest; resolve innermost first
        ts = templates(text)
        if not ts:
            break
        out, last = [], 0
        for t in ts:
            out.append(text[last:t.start])
            inner_text = template_to_text(t)
            out.append(inner_text)
            last = t.end
        out.append(text[last:])
        new = "".join(out)
        if new == text:
            break
        text = new
    text = re.sub(r"\[\[(?:File|Image):[^\]]*(?:\[\[[^\]]*\]\][^\]]*)*\]\]", "", text, flags=re.I)
    text = LINK_RE.sub(lambda m: (m.group(2) if m.group(2) is not None else m.group(1)), text)
    text = re.sub(r"\[https?://\S+\s+([^\]]+)\]", r"\1", text)
    text = re.sub(r"\[https?://\S+\]", "", text)
    text = re.sub(r"'{2,}", "", text)
    text = re.sub(r"<br\s*/?>", ", ", text, flags=re.I)
    text = re.sub(r"<[^>]+>", "", text)
    text = html.unescape(text).replace(" ", " ")
    return re.sub(r"\s+", " ", text).strip(" ,")


# ---------------------------------------------------------------- tables

@dataclass
class Cell:
    raw: str
    header: bool = False
    rowspan: int = 1
    colspan: int = 1
    style: str = ""


@dataclass
class Table:
    rows: list[list[Cell]] = field(default_factory=list)
    context: list[str] = field(default_factory=list)  # headings and bold lines seen before the table
    start: int = 0


def _split_cell_attr(raw: str) -> tuple[str, str]:
    parts = split_top_level(raw)
    if len(parts) > 1 and "=" in parts[0] and "[[" not in parts[0] and "{{" not in parts[0]:
        return parts[0], "|".join(parts[1:])
    if len(parts) > 1 and re.fullmatch(r"\s*(style|class|rowspan|colspan|align|bgcolor|width|scope)\b.*", parts[0], re.S):
        return parts[0], "|".join(parts[1:])
    return "", raw


def _make_cell(raw: str, header: bool) -> Cell:
    attr, content = _split_cell_attr(raw)
    rs = re.search(r"rowspan\s*=\s*\"?(\d+)", attr)
    cs = re.search(r"colspan\s*=\s*\"?(\d+)", attr)
    return Cell(raw=content.strip(), header=header,
                rowspan=int(rs.group(1)) if rs else 1,
                colspan=int(cs.group(1)) if cs else 1,
                style=attr)


def parse_table_body(body: str) -> list[list[Cell]]:
    rows, cur = [], []
    lines = body.split("\n")
    buf_cell = None  # multi-line cell content
    for line in lines:
        s = line.strip()
        if s.startswith("|-"):
            if buf_cell is not None:
                cur.append(buf_cell); buf_cell = None
            if cur:
                rows.append(cur)
            cur = []
            continue
        if s.startswith("|+"):
            continue
        if s.startswith("!") or (s.startswith("|") and not s.startswith("|}")):
            if buf_cell is not None:
                cur.append(buf_cell); buf_cell = None
            header = s.startswith("!")
            content = s[1:]
            sep = "!!" if header else "||"
            pieces = _split_double(content, sep) if header else _split_double(content, "||")
            if header and len(pieces) == 1:
                pieces = _split_double(content, "||")
            for k, p in enumerate(pieces):
                c = _make_cell(p, header)
                if k == len(pieces) - 1:
                    buf_cell = c
                else:
                    cur.append(c)
            continue
        if buf_cell is not None:
            buf_cell.raw += "\n" + line
    if buf_cell is not None:
        cur.append(buf_cell)
    if cur:
        rows.append(cur)
    return rows


def _split_double(text: str, sep: str) -> list[str]:
    parts, depth_t, depth_l, buf, i = [], 0, 0, [], 0
    while i < len(text):
        two = text[i:i + 2]
        if two == "{{":
            depth_t += 1
        elif two == "}}" and depth_t:
            depth_t -= 1
        elif two == "[[":
            depth_l += 1
        elif two == "]]" and depth_l:
            depth_l -= 1
        if two == sep and depth_t == 0 and depth_l == 0:
            parts.append("".join(buf)); buf = []; i += 2; continue
        buf.append(text[i]); i += 1
    parts.append("".join(buf))
    return parts


def expand_spans(rows: list[list[Cell]]) -> list[list[Cell]]:
    """Copy rowspan/colspan cells so each row has its full set of columns."""
    out, carry = [], {}  # col index -> (cell, rows left)
    for row in rows:
        new, col, it = [], 0, iter(row)
        pending = list(row)
        while pending or col in carry:
            if col in carry:
                cell, left = carry[col]
                new.append(cell)
                if left <= 1:
                    del carry[col]
                else:
                    carry[col] = (cell, left - 1)
                col += 1
                continue
            cell = pending.pop(0)
            for _ in range(cell.colspan):
                new.append(cell)
                if cell.rowspan > 1:
                    carry[col] = (cell, cell.rowspan - 1)
                col += 1
        out.append(new)
    return out


HEADING_RE = re.compile(r"^(={2,6})\s*(.*?)\s*\1\s*$", re.M)


def tables(text: str) -> list[Table]:
    """Every {| |} table, top-level, with the headings and bold/plain lines before it."""
    text = clean(text)
    out, i = [], 0
    while True:
        j = text.find("{|", i)
        if j < 0:
            break
        end = find_matching(text, j, "{|", "|}")
        if end < 0:
            break
        body = text[j + 2:end - 2]
        first_nl = body.find("\n")
        body = body[first_nl + 1:] if first_nl >= 0 else ""
        # Context: the last heading plus the non-empty lines between it and the table.
        before = text[max(0, j - 3000):j]
        heads = list(HEADING_RE.finditer(text[:j]))
        ctx = []
        if heads:
            ctx.append(plain(heads[-1].group(2)))
            tail = text[heads[-1].end():j]
            if len(tail) > 3000:
                tail = before
        else:
            tail = before
        tail = re.sub(r"\{\|.*?\|\}", "", tail, flags=re.S)
        for line in tail.split("\n"):
            p = plain(line)
            if p:
                ctx.append(p)
        for cap in re.findall(r"^\s*\|\+(.*)$", body, flags=re.M):
            if plain(cap):
                ctx.append(plain(cap))
        out.append(Table(rows=expand_spans(parse_table_body(body)), context=ctx, start=j))
        i = end
    return out


def section(text: str, title_pattern: str) -> str:
    """The text of the first section whose heading matches the regex, up to the next heading of the same or higher level."""
    for m in HEADING_RE.finditer(text):
        if re.search(title_pattern, plain(m.group(2)), re.I):
            level = len(m.group(1))
            rest = text[m.end():]
            for n in HEADING_RE.finditer(rest):
                if len(n.group(1)) <= level:
                    return rest[:n.start()]
            return rest
    return ""
