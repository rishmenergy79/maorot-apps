#!/usr/bin/env python3
"""להריץ לפני כל העלאה של האפליקציה: python3 hatzavot/bump.py
מקדם את מספר הגרסה והתאריך שבראש המסך, ומעדכן את app.js?v= ואת שם המטמון ב-sw.js,
כדי שהמספר, הקוד והמכשירים יתעדכנו תמיד יחד. אפשר לקבוע מספר: bump.py 3.0"""
import datetime, hashlib, pathlib, re, sys
from zoneinfo import ZoneInfo

D = pathlib.Path(__file__).resolve().parent
rd = lambda n: (D / n).read_bytes().decode("utf-8")
def sub(pat, rep, text, name):
    text, n = re.subn(pat, rep, text)
    if n != 1: sys.exit(f"{name}: נמצאו {n} התאמות במקום אחת, לא נשמר דבר")
    return text
h = lambda s: hashlib.sha256(s.encode()).hexdigest()[:10]

app, back, html, sw = rd("app.js"), rd("backend.js"), rd("index.html"), rd("sw.js")
VER = r'(id="ver">גרסה )(\d+)\.(\d+)( · )[\d.]+'
m = re.search(VER, html) or sys.exit("index.html: מספר הגרסה לא נמצא")
ver = sys.argv[1] if len(sys.argv) > 1 else f"{m[2]}.{int(m[3]) + 1}"
if not re.fullmatch(r"\d+\.\d+", ver): sys.exit("מספר גרסה לא תקין")
day = datetime.datetime.now(ZoneInfo("Asia/Jerusalem")).strftime("%d.%m.%Y")
html = sub(VER, lambda x: f"{x[1]}{ver}{x[4]}{day}", html, "index.html")
html = sub(r"app\.js\?v=[0-9a-f]{10}", "app.js?v=" + h(app), html, "index.html")
sw = sub(r"app\.js\?v=[0-9a-f]{10}", "app.js?v=" + h(app), sw, "sw.js")
html = sub(r"backend\.js\?v=[0-9a-f]{10}", "backend.js?v=" + h(back), html, "index.html")
sw = sub(r"backend\.js\?v=[0-9a-f]{10}", "backend.js?v=" + h(back), sw, "sw.js")
sw = sub(r'"hatzavot-[0-9a-f]{10}"', f'"hatzavot-{h(app + html)}"', sw, "sw.js")
(D / "index.html").write_bytes(html.encode()); (D / "sw.js").write_bytes(sw.encode())
print(f"גרסה {ver} · {day}")
