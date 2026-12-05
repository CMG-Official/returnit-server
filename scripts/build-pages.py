import re, sys
src, dst = sys.argv[1], sys.argv[2]
s = open(src).read()

def css_min(c):
    c = re.sub(r"/\*.*?\*/", "", c, flags=re.S)
    c = re.sub(r"\s*\n\s*", "", c)
    c = re.sub(r"\s*([{};])\s*", r"\1", c)
    return c.replace(";}", "}")

def js_min(j):
    j = re.sub(r"/\* -{3,}.*?-{3,} \*/", "", j)          # section banner comments only
    lines = [l.strip() for l in j.split("\n")]
    return "\n".join(l for l in lines if l)                # keep newlines (safe for ASI)

s = re.sub(r"(<style>)(.*?)(</style>)", lambda m: m.group(1) + css_min(m.group(2)) + m.group(3), s, flags=re.S)
s = re.sub(r"(<script>)(.*?)(</script>)", lambda m: m.group(1) + js_min(m.group(2)) + m.group(3), s, flags=re.S)
s = re.sub(r"<!--(?!\[).*?-->", "", s, flags=re.S)
s = re.sub(r">\s*\n\s*<", "><", s)
s = s.replace("<!doctype html>", "<!doctype html>\n<!-- ReturnIt © 2026 Tejas (CMG). All rights reserved. Not licensed for reuse. -->\n", 1)
open(dst, "w").write(s)
print(len(open(src).read()), "->", len(s))
