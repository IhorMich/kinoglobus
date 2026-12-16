#!/usr/bin/env python3
"""Prepare mobile-only web resources without modifying web source."""

from pathlib import Path
import argparse
import hashlib
import re

parser=argparse.ArgumentParser()
parser.add_argument("--source",required=True)
parser.add_argument("--output",required=True)
args=parser.parse_args()

src=Path(args.source).resolve()
out=Path(args.output).resolve()

assert src!=out
assert src not in out.parents
assert out not in src.parents
assert not out.exists()

def sha(p):
    return hashlib.sha256(p.read_bytes()).hexdigest()

EXPECTED={'index.html': 'b35aec67be4f9ddff4d1fce4d67e2edb41cce2a8abee8ed7d24a3864e1435c14', 'settings-page.js': '61dc6dd342094e3f39d3046df595efee2745c72695676278a0bb101e67ae944a', 'admin-session.js': '655374013b1255a9a853ca9f5acdd3517672ffce407a64f82be7dd69917666ff'}
MOBILE={'index.html': '404b60368eb9d29f0ab5491c37837639dd08f6773ada60613958b9974704e312', 'settings-page.js': 'ff4094ce80d48cac14834925cb6db0fd64f01a7c547a25b794fefe7a37c24664'}

for name,digest in EXPECTED.items():
    assert sha(src/name)==digest,(
        "Source changed; review mobile isolation:",name
    )

def remove_exact(text,pattern,label):
    result,count=re.subn(
        pattern,"",text,flags=re.M|re.S
    )
    assert count==1,(label,count)
    return result

html=(src/"index.html").read_text()

html=remove_exact(
    html,
    r'^<script src="admin-session\.js\?v=1"></script>[ \t]*\n',
    "Admin script reference"
)

js=(src/"settings-page.js").read_text()

js=remove_exact(
    js,
    r'^<button type="button" hidden data-kgs-admin-open\b[^>]*>.*?</button>\s*<p data-kgs-admin-notice\b[^>]*></p>\n',
    "Admin button and notice"
)

js=remove_exact(
    js,
    r'^  const adminButton = .*?(?=^  const switchState =)',
    "Admin session handlers"
)

js=remove_exact(
    js,
    r'^    checkAdminAccess\(\);[ \t]*\n',
    "Admin check on settings open"
)

js=remove_exact(
    js,
    r'^    if \(!dialog\.open\) clearAdminAccess\(\);[ \t]*\n',
    "Admin cleanup on settings close"
)

for marker in [
    "MovenAdminSession",
    "data-kgs-admin",
    "checkAdminAccess",
    "clearAdminAccess",
    "admin-session.js"
]:
    assert marker not in html+js,marker

payload={
    "index.html":html.encode(),
    "settings-page.js":js.encode()
}

for name,data in payload.items():
    assert hashlib.sha256(data).hexdigest()==MOBILE[name]

out.mkdir(parents=True)

for name,data in payload.items():
    (out/name).write_bytes(data)

for name,digest in EXPECTED.items():
    assert sha(src/name)==digest,name

print("MOBILE TRANSFORMATION: PASS")
print("ADMIN REFERENCES: 0")
print("SOURCE INTEGRITY: 3/3")
print("OUTPUT:",out)
