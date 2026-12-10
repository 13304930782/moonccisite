#!/usr/bin/env python3
"""Build and verify an isolated Linux release candidate. Stage into a fresh directory."""
import argparse
import hashlib
import os
from pathlib import Path, PurePosixPath
import re
import shutil
import stat
import subprocess
import tarfile

ROOT = Path(__file__).resolve().parent.parent


def require(condition, message):
    if not condition:
        raise ValueError(message)


def sha(path):
    digest = hashlib.sha256()
    with path.open('rb') as stream:
        for block in iter(lambda: stream.read(1024 * 1024), b''):
            digest.update(block)
    return digest.hexdigest()


def safe_name(name):
    path = PurePosixPath(name)
    return (bool(path.parts) and not path.is_absolute() and name == path.as_posix()
            and not re.search(r'[\\\x00-\x1f\x7f]', name)
            and all(not part.startswith('.') for part in path.parts))


def add_tree(entries, source, destination):
    require(source.is_dir() and not source.is_symlink(), 'Missing build directory: ' + str(source))
    for file in sorted(source.rglob('*')):
        relative = file.relative_to(source)
        if any(part.startswith('.') for part in relative.parts):
            continue
        require(not file.is_symlink(), 'Unexpected symlink: ' + str(file))
        if file.is_dir():
            continue
        require(file.is_file(), 'Expected a regular file: ' + str(file))
        name = destination + '/' + relative.as_posix()
        require(safe_name(name) and name not in entries, 'Invalid or duplicate package name: ' + name)
        entries[name] = file


def add_bytes(archive, name, data):
    import io
    item = tarfile.TarInfo(name)
    item.size = len(data)
    item.mode = 0o644
    archive.addfile(item, io.BytesIO(data))


def build(path):
    require(os.uname().sysname == 'Linux' and os.uname().machine == 'x86_64', 'Use the Linux x86_64 build environment')
    require(not subprocess.check_output(['git', 'status', '--porcelain'], cwd=ROOT).strip(), 'Build from a clean commit')
    revision = subprocess.check_output(['git', 'rev-parse', 'HEAD'], cwd=ROOT).decode().strip()
    require(re.fullmatch(r'[0-9a-f]{40}', revision), 'Invalid source revision')
    entries = {
        'verify-live.mjs': ROOT / 'scripts/verify-live.mjs',
        'server/package.json': ROOT / 'server/package.json',
        'server/package-lock.json': ROOT / 'server/package-lock.json',
        'server/runtime/document.mjs': ROOT / 'server/runtime/document.mjs',
        'server/runtime/styles.json': ROOT / 'server/runtime/styles.json',
        'server/runtime/home.css': ROOT / 'server/runtime/home.css',
    }
    for src, dest in (
        ('dist', 'dist'),
        ('server/src', 'server/src'),
        ('server/runtime/chunks', 'server/runtime/chunks'),
        ('server/node_modules', 'server/node_modules'),
        ('scripts/document-runtime/node_modules', 'server/runtime/node_modules'),
    ):
        add_tree(entries, ROOT / src, dest)
    require('dist/index.html' in entries and 'server/node_modules/sharp/package.json' in entries
            and 'server/runtime/node_modules/jsdom/package.json' in entries, 'Missing required assets or dependencies')
    path.parent.mkdir(parents=True, exist_ok=True)
    records = ['{}  {}\n'.format(sha(file), name) for name, file in sorted(entries.items())]
    rev_bytes = (revision + '\n').encode('ascii')
    records.append('{}  REVISION\n'.format(hashlib.sha256(rev_bytes).hexdigest()))
    with tarfile.open(path, 'w:gz', compresslevel=3) as archive:
        for name, file in sorted(entries.items()):
            item = archive.gettarinfo(str(file), name)
            require(item.isfile(), 'Unexpected non-file: ' + name)
            item.uid = item.gid = item.mtime = 0
            item.uname = item.gname = ''
            item.mode = 0o644 | (item.mode & stat.S_IXUSR)
            with file.open('rb') as stream:
                archive.addfile(item, stream)
        add_bytes(archive, 'REVISION', rev_bytes)
        add_bytes(archive, 'SHA256SUMS', ''.join(records).encode('utf-8'))
    Path(str(path) + '.sha256').write_bytes('{}  {}\n'.format(sha(path), path.name).encode('ascii'))


def stage(path, target):
    expected = Path(str(path) + '.sha256').read_bytes()
    require(expected == '{}  {}\n'.format(sha(path), path.name).encode('ascii'), 'Archive SHA-256 mismatch')
    require(not target.exists() and not target.is_symlink(), 'Stage into a new directory')
    with tarfile.open(path, 'r:gz') as archive:
        files = archive.getmembers()
        require(all(member.isfile() and safe_name(member.name) for member in files), 'Invalid archive member')
        names = {member.name for member in files}
        require(len(names) == len(files) and {'REVISION', 'SHA256SUMS', 'dist/index.html',
                'server/runtime/document.mjs'}.issubset(names), 'Incomplete or duplicate archive members')
        manifest = archive.extractfile('SHA256SUMS').read()
        require(manifest.endswith(b'\n') and b'\r' not in manifest, 'Invalid manifest line endings')
        records = {}
        for line in manifest.decode('utf-8').splitlines():
            match = re.fullmatch(r'([a-f0-9]{64})  (.+)', line)
            require(match and match[2] not in records, 'Invalid or duplicate hash record')
            records[match[2]] = match[1]
        require(set(records) == names - {'SHA256SUMS'}, 'Archive entries and hashes disagree')
        target.mkdir(mode=0o700)
        for member in files:
            output = target / member.name
            output.parent.mkdir(parents=True, exist_ok=True)
            with archive.extractfile(member) as stream, output.open('xb') as local:
                shutil.copyfileobj(stream, local)
            output.chmod(0o644 | (member.mode & stat.S_IXUSR))
            require(member.name == 'SHA256SUMS' or sha(output) == records[member.name],
                    'Staged bytes differ: ' + member.name)
    print('Verified {} files in {} (isolated stage)'.format(len(files), target))


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest='command')
    create = commands.add_parser('build')
    create.add_argument('archive', type=Path)
    extract = commands.add_parser('stage')
    extract.add_argument('archive', type=Path)
    extract.add_argument('target', type=Path)
    args = parser.parse_args()
    if args.command == 'build':
        build(args.archive)
    elif args.command == 'stage':
        stage(args.archive, args.target)
    else:
        parser.error('specify build or stage')
