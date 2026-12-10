#!/usr/bin/env python3
"""Verify a restic restore in a NEW isolated directory. Never writes to production."""
import argparse, hashlib, json, os, pathlib, re, stat, sys

def verify(directory):
    root=pathlib.Path(directory).resolve(strict=True)
    manifest_path=root/'MANIFEST.json'
    if not stat.S_ISREG(manifest_path.lstat().st_mode):
        raise ValueError('Invalid restore manifest')
    manifest=json.loads(manifest_path.read_text(encoding='utf-8'))
    listed=manifest.get('files')
    if not isinstance(listed,dict) or not {'database.sql','app.env'}.issubset(listed):
        raise ValueError('Incomplete manifest')
    found={}
    for directory, dirs, files in os.walk(str(root)):
        for name in dirs+files:
            file=pathlib.Path(directory)/name
            mode=file.lstat().st_mode
            if stat.S_ISDIR(mode):
                continue
            if not stat.S_ISREG(mode):
                raise ValueError('Unsafe restored path')
            if file!=manifest_path:
                found[os.path.relpath(str(file),str(root)).replace(os.sep,'/')]=file
    if found.keys()!=listed.keys():
        raise ValueError('Restored files differ from the manifest')
    for name,p in found.items():
        expected=listed[name]
        if not isinstance(expected,str) or not re.fullmatch(r'[a-f0-9]{64}',expected):
            raise ValueError('Invalid restore checksum')
        h=hashlib.sha256()
        with p.open('rb') as stream:
            for block in iter(lambda:stream.read(1024*1024),b''): h.update(block)
        if h.hexdigest()!=expected: raise ValueError('Restored data checksum mismatch')
    return manifest

if __name__=='__main__':
    parser=argparse.ArgumentParser();parser.add_argument('directory');args=parser.parse_args()
    try:
        info=verify(args.directory)
        print(f"Verified {len(info['files'])} restored files. Database import and application smoke test still required.")
    except Exception as error:
        print('Restore verification failed: '+type(error).__name__,file=sys.stderr);sys.exit(1)
