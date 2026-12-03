#!/usr/bin/env python3
"""Bump the version and rewrite app/manifest.json with a SHA-256 for every app file.
Run this after editing anything in app/, then commit and push. Installed copies pick it up within ~10 minutes."""
import hashlib, json, os, sys
root = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'app')
mf = os.path.join(root, 'manifest.json')
old = json.load(open(mf)) if os.path.exists(mf) else {'version': 0}
files = []
for dp, _, fns in os.walk(root):
    for fn in sorted(fns):
        full = os.path.join(dp, fn); rel = os.path.relpath(full, root).replace(os.sep, '/')
        if rel == 'manifest.json' or fn.startswith('.'): continue
        files.append({'path': rel, 'sha256': hashlib.sha256(open(full, 'rb').read()).hexdigest()})
version = int(sys.argv[1]) if len(sys.argv) > 1 else old['version'] + 1
json.dump({'version': version, 'files': sorted(files, key=lambda f: f['path'])}, open(mf, 'w'), indent=2)
print('manifest version', version, '-', len(files), 'files')
