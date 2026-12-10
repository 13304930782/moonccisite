#!/usr/bin/env python3
"""Build the audited production overlay from clean, Linux-built release inputs."""
import argparse
import gzip
import hashlib
import io
import json
import os
import platform
import re
import stat
import subprocess
import tarfile
import tempfile
from pathlib import Path, PurePosixPath

ROOT = Path(__file__).resolve().parent.parent
BASE = '89db27b65dcf6e8918e48061f7196c657b6bcf7a'
BACKEND_PACKAGES = ('node_modules/nodemailer', 'node_modules/ws')
RENDERER_PACKAGES = ('node_modules/ws',)
STATIC_FILES = ('index.html', 'asset-manifest.json', 'mail/config-v1.1.xml', 'sitemap-index.xml')


def require(condition, message):
    if not condition:
        raise ValueError(message)


def git(*args):
    return subprocess.check_output(['git', *args], cwd=ROOT)


def safe_name(name):
    path = PurePosixPath(name)
    return bool(path.parts) and not path.is_absolute() and name == path.as_posix() \
        and all(part not in ('.', '..') for part in path.parts) and not re.search(r'[\\\x00-\x20\x7f]', name)


def digest(stream):
    sha = hashlib.sha256()
    for data in iter(lambda: stream.read(1024 * 1024), b''):
        sha.update(data)
    return sha.hexdigest()


def add_file(entries, source, name):
    require(safe_name(name) and name not in entries, 'Invalid or duplicate member: ' + name)
    cursor = source
    while cursor != ROOT:
        require(not cursor.is_symlink(), 'Unexpected link: ' + str(cursor))
        cursor = cursor.parent
    require(stat.S_ISREG(source.lstat().st_mode), 'Expected regular file: ' + str(source))
    entries[name] = source


def add_tree(entries, source, destination):
    require(source.is_dir() and not source.is_symlink(), 'Missing build tree: ' + str(source))
    for item in sorted(source.iterdir()):
        target = destination + '/' + item.name
        if item.is_dir() and not item.is_symlink():
            add_tree(entries, item, target)
        else:
            add_file(entries, item, target)


def sources(entries):
    fields = git('diff', '--name-status', '--no-renames', '-z', BASE, 'HEAD', '--', 'server/src').split(b'\0')
    require(fields.pop() == b'' and len(fields) % 2 == 0, 'Invalid source diff')
    require(fields, 'No audited source changes in the current commit')
    for index in range(0, len(fields), 2):
        status, path = fields[index].decode('ascii'), fields[index + 1].decode('utf-8')
        require(status in ('A', 'M') and path.startswith('server/src/') and safe_name(path),
                'Source change requires a separate reviewed scope: ' + path)
        add_file(entries, ROOT / path, 'payload/' + path)
    for path in ('server/package.json', 'server/package-lock.json'):
        add_file(entries, ROOT / path, 'payload/' + path)


def dependencies(entries, lock_path, allowed, output):
    current = json.loads((ROOT / lock_path).read_bytes())['packages']
    before = json.loads(git('show', BASE + ':' + lock_path))['packages']
    changed = {name for name in before.keys() | current.keys() if name and before.get(name) != current.get(name)}
    require(changed == set(allowed), 'Unexpected dependency delta in {}: {}'.format(lock_path, sorted(changed)))
    for name in allowed:
        location = (ROOT / lock_path).parent / name
        metadata = json.loads((location / 'package.json').read_bytes())
        require(metadata['version'] == current[name]['version'] and current[name].get('integrity'),
                'Installed dependency differs from the checked lock: ' + name)
        add_tree(entries, location, output + '/' + name)


def build_inputs():
    entries = {}
    sources(entries)
    for name in STATIC_FILES:
        add_file(entries, ROOT / 'dist' / name, 'payload/dist/' + name)
    add_tree(entries, ROOT / 'dist/assets', 'payload/dist/assets')
    for name in ('document.mjs', 'styles.json', 'home.css'):
        add_file(entries, ROOT / 'server/runtime' / name, 'payload/server/runtime/' + name)
    chunks = ROOT / 'server/runtime/chunks'
    if chunks.is_dir():
        add_tree(entries, chunks, 'payload/server/runtime/chunks')
    dependencies(entries, 'server/package-lock.json', BACKEND_PACKAGES, 'payload/server')
    dependencies(entries, 'scripts/document-runtime/package-lock.json', RENDERER_PACKAGES, 'payload/server/runtime')

    assets = json.loads(entries['payload/dist/asset-manifest.json'].read_bytes())
    styles = json.loads(entries['payload/server/runtime/styles.json'].read_bytes())
    html = entries['payload/dist/index.html'].read_bytes()
    entry = assets['index.html']['file']
    require(('/' + entry).encode('utf-8') in html and 'payload/dist/' + entry in entries,
            'Frontend entry and manifest disagree')
    for style in styles.values():
        for url in style['js'] + style['css']:
            require(url.startswith('/assets/') and 'payload/dist' + url in entries,
                    'SSR references an asset outside the payload: ' + url)
    return entries


def add_metadata(archive, name, data):
    item = tarfile.TarInfo(name)
    item.mode = 0o644
    item.size = len(data)
    archive.addfile(item, io.BytesIO(data))


def build(destination):
    require(platform.system() == 'Linux' and platform.machine() == 'x86_64', 'Use Linux x86_64')
    node = subprocess.check_output(['node', '--version'], cwd=ROOT).strip()
    require(node == b'v24.24.0', 'Use Node v24.24.0')
    require(not git('status', '--porcelain', '--untracked-files=normal').strip(), 'Build from a clean commit')
    revision = git('rev-parse', 'HEAD').strip()
    require(re.fullmatch(br'[0-9a-f]{40}', revision), 'Invalid source revision')
    revision += b'\n'
    require(destination.name.endswith('.tar.gz') and safe_name(destination.name), 'Use a .tar.gz release name')
    sidecar = destination.with_name(destination.name + '.sha256')
    require(not os.path.lexists(destination) and not os.path.lexists(sidecar), 'Release output already exists')

    entries = build_inputs()
    hashes = {'REVISION': hashlib.sha256(revision).hexdigest()}
    for name, path in entries.items():
        with path.open('rb') as stream:
            hashes[name] = digest(stream)
    sums = ''.join('{}  {}\n'.format(value, name) for name, value in sorted(hashes.items())).encode('utf-8')
    destination.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix='.audited-release-', dir=destination.parent) as scratch:
        archive_path = Path(scratch) / 'payload.tar.gz'
        with archive_path.open('wb') as stored, gzip.GzipFile(filename='', mode='wb', fileobj=stored, mtime=0) as compressed:
            with tarfile.open(mode='w', fileobj=compressed) as archive:
                for name, path in sorted(entries.items()):
                    item = archive.gettarinfo(str(path), arcname=name)
                    require(item.isfile(), 'Invalid build input: ' + name)
                    item.uid = item.gid = item.mtime = 0
                    item.uname = item.gname = ''
                    item.mode = 0o644 | (item.mode & 0o111)
                    with path.open('rb') as stream:
                        archive.addfile(item, stream)
                add_metadata(archive, 'REVISION', revision)
                add_metadata(archive, 'SHA256SUMS', sums)
        with tarfile.open(archive_path, 'r:gz') as archive:
            members = archive.getmembers()
            require(len(members) == len(hashes) + 1
                    and {member.name for member in members} == set(hashes) | {'SHA256SUMS'},
                    'Archive inventory differs from the manifest')
            require(archive.extractfile('SHA256SUMS').read() == sums, 'Archive manifest changed')
            for member in members:
                require(member.isfile() and safe_name(member.name), 'Invalid archive member: ' + member.name)
                if member.name in hashes:
                    with archive.extractfile(member) as stream:
                        require(digest(stream) == hashes[member.name], 'Archive member changed: ' + member.name)
        with archive_path.open('rb') as stream:
            checksum = digest(stream)
        os.link(archive_path, destination)
        with sidecar.open('xb') as stream:
            stream.write('{}  {}\n'.format(checksum, destination.name).encode('utf-8'))
    print('Built {} with {} verified payload files from {}'.format(destination, len(entries), revision.decode().strip()))


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('archive', type=Path)
    build(parser.parse_args().archive)
