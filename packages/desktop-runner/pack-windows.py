"""Produce a deterministic portable assistant from this package and the locked ws install."""
import json, pathlib, sys, zipfile
base = pathlib.Path(__file__).resolve().parent
ws = base/'node_modules/ws'
meta=json.loads((base/'package.json').read_text())
assert json.loads((ws/'package.json').read_text())['version']==meta['dependencies']['ws']
names=['package.json','THIRD-PARTY.md','README.md']
for suffix in ['*.mjs','*.ps1','*.cs']:
    names.extend(f.name for f in base.glob(suffix))
with zipfile.ZipFile(sys.argv[1],'w') as out:
    def add(name, source):
        info=zipfile.ZipInfo(name)
        info.compress_type=zipfile.ZIP_DEFLATED
        out.writestr(info,source.read_bytes())
    for name in sorted(names):
        add(name,base/name)
    for item in sorted(ws.rglob('*')):
        if item.is_file():
            add('node_modules/ws/'+item.relative_to(ws).as_posix(),item)
