#!/usr/bin/env python3
"""Attach the C enum names of each game's colours to its inventory JSON.

Every puzzle declares its palette as an enum that starts with
COL_BACKGROUND (or similar) and ends with NCOLOURS. This finds that enum
in <game>.c, expands simple `NAME = value` and `NAME, NAME_END = NAME + n`
forms, and stores the names, index-aligned with "colours", as
"colour_names". Entries it cannot name are left as null.

Usage: colour_names.py <upstream dir> <inventory dir>
"""
import json
import pathlib
import re
import sys


def strip_comments(src):
    src = re.sub(r"/\*.*?\*/", " ", src, flags=re.S)
    return re.sub(r"//[^\n]*", " ", src)


def find_colour_enum(src):
    for m in re.finditer(r"enum\s*(\w*)\s*\{(.*?)\}", src, flags=re.S):
        body = m.group(2)
        if "NCOLOURS" in body and "COL_" in body:
            return body
    return None


def expand(body, ncolours):
    names = [None] * ncolours
    values = {}
    index = 0
    for raw in body.split(","):
        item = raw.strip()
        if not item:
            continue
        if "=" in item:
            name, expr = (s.strip() for s in item.split("=", 1))
            expr_py = expr
            for k, v in sorted(values.items(), key=lambda kv: -len(kv[0])):
                expr_py = re.sub(r"\b%s\b" % re.escape(k), str(v), expr_py)
            try:
                index = int(eval(expr_py, {"__builtins__": {}}))
            except Exception:
                index += 1          # unknown expression: keep counting
                continue
        else:
            name = item
        values[name] = index
        if name == "NCOLOURS":
            break
        if 0 <= index < ncolours and names[index] is None:
            names[index] = name
        index += 1
    # A range like COL_1 ... COL_9 = COL_1 + 8 leaves gaps; fill them.
    last = None
    for i, n in enumerate(names):
        if n is not None:
            last = (n, i)
        elif last is not None:
            names[i] = "%s+%d" % (last[0], i - last[1])
    return names


def main():
    upstream, inventory = map(pathlib.Path, sys.argv[1:3])
    for path in sorted(inventory.glob("*.json")):
        data = json.loads(path.read_text())
        game = path.stem
        src = strip_comments((upstream / (game + ".c")).read_text())
        body = find_colour_enum(src)
        names = expand(body, data["ncolours"]) if body else [None] * data["ncolours"]
        data["colour_names"] = names
        path.write_text(json.dumps(data, indent=1, ensure_ascii=False) + "\n")
        missing = sum(1 for n in names if n is None)
        if missing:
            print("%s: %d unnamed colours" % (game, missing), file=sys.stderr)


if __name__ == "__main__":
    main()
