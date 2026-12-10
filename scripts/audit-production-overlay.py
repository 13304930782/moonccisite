#!/usr/bin/env python3
"""Verify, stage and transact the limited audit release while the caller holds the deployment lock."""
import argparse
import contextlib
import errno
import hashlib
import json
import os
import re
import shutil
import stat
import tarfile
import tempfile
from pathlib import Path, PurePosixPath

MODULES = (
    'server/node_modules/nodemailer',
    'server/node_modules/ws',
    'server/runtime/node_modules/ws',
)
FILES = {
    'dist/index.html', 'dist/asset-manifest.json', 'dist/mail/config-v1.1.xml',
    'dist/sitemap-index.xml', 'server/package.json', 'server/package-lock.json',
    'server/runtime/document.mjs', 'server/runtime/styles.json', 'server/runtime/home.css',
}
REQUIRED = FILES - {'dist/sitemap-index.xml'}
IMMUTABLE_PREFIXES = ('dist/assets/', 'server/runtime/chunks/')


def require(condition, message):
    if not condition:
        raise ValueError(message)


def safe_name(name):
    path = PurePosixPath(name)
    return bool(path.parts) and not path.is_absolute() and path.as_posix() == name \
        and '..' not in path.parts and not re.search(r'[:\\\x00-\x20\x7f]', name)


def allowed(name):
    if not safe_name(name):
        return False
    if name in FILES or name in MODULES or any(name.startswith(root + '/') for root in MODULES):
        return True
    if any(part.startswith('.') for part in PurePosixPath(name).parts):
        return False
    return name.startswith(IMMUTABLE_PREFIXES) or (
        name.startswith('server/src/') and not name.startswith('server/src/lib/mailbox-vendor')
    )


def info(path):
    try:
        result = path.lstat()
    except FileNotFoundError:
        return None
    require(not path.is_symlink(), 'Unexpected link: ' + str(path))
    require(stat.S_ISREG(result.st_mode) or stat.S_ISDIR(result.st_mode), 'Unexpected file type: ' + str(path))
    require(not stat.S_IMODE(result.st_mode) & 0o6000, 'Special permission bits: ' + str(path))
    return result


def local_path(root, relative):
    require(safe_name(relative), 'Unsafe path: ' + relative)
    path = root
    parts = PurePosixPath(relative).parts
    for part in parts[:-1]:
        path = path / part
        item = info(path)
        require(item is None or stat.S_ISDIR(item.st_mode), 'Invalid parent: ' + str(path))
    return path / parts[-1]


def normalize_roots(roots):
    require(set(roots) == {'server', 'dist'}, 'Expected server and dist roots')
    normalized = {name: Path(root).absolute() for name, root in roots.items()}
    require(normalized['server'] != normalized['dist'], 'Release roots must differ')
    for root in normalized.values():
        for path in [root] + list(root.parents):
            item = info(path)
            require(item is not None and stat.S_ISDIR(item.st_mode), 'Invalid root: ' + str(path))
    return normalized


def destination(roots, name):
    require(allowed(name), 'Unexpected target: ' + name)
    kind, relative = name.split('/', 1)
    return local_path(roots[kind], relative)


def sha(stream):
    digest = hashlib.sha256()
    for chunk in iter(lambda: stream.read(1024 * 1024), b''):
        digest.update(chunk)
    return digest.hexdigest()


@contextlib.contextmanager
def payload(archive, revision):
    archive = Path(archive)
    require(re.fullmatch(r'[0-9a-f]{40}', revision) is not None, 'Invalid approved revision')
    sidecar = archive.with_name(archive.name + '.sha256')
    for path in (archive, sidecar):
        item = info(path)
        require(item is not None and stat.S_ISREG(item.st_mode), 'Missing archive or sidecar')
    with archive.open('rb') as source:
        digest = sha(source)
        expected = '{}  {}\n'.format(digest, archive.name).encode('utf-8')
        require(sidecar.read_bytes() == expected, 'Archive SHA-256 mismatch')
        source.seek(0)
        with tarfile.open(fileobj=source, mode='r:gz') as packaged:
            all_members = packaged.getmembers()
            by_name = {member.name: member for member in all_members}
            require(len(by_name) == len(all_members), 'Duplicate archive members')
            for member in all_members:
                require(member.isfile() and safe_name(member.name) and (member.mode & ~0o111) == 0o644,
                        'Invalid archive member: ' + member.name)
            require({'REVISION', 'SHA256SUMS'} <= set(by_name), 'Archive lacks metadata')
            require(by_name['REVISION'].size == 41 and packaged.extractfile('REVISION').read() == (revision + '\n').encode(),
                    'Archive revision differs from approval')
            checksums = packaged.extractfile('SHA256SUMS').read()
            require(checksums.endswith(b'\n') and b'\r' not in checksums, 'Invalid checksum manifest')
            records = {}
            for line in checksums.decode('utf-8').splitlines():
                match = re.fullmatch(r'([a-f0-9]{64})  (.+)', line)
                require(match is not None and match[2] not in records, 'Invalid checksum line')
                records[match[2]] = match[1]
            require(set(records) | {'SHA256SUMS'} == set(by_name) and 'SHA256SUMS' not in records,
                    'Archive does not match declared inventory')
            files = {}
            for name in records:
                with packaged.extractfile(name) as item:
                    require(sha(item) == records[name], 'Corrupt archive member: ' + name)
                if name == 'REVISION':
                    continue
                require(name.startswith('payload/') and allowed(name[8:]) and name[8:] not in MODULES,
                        'Out-of-scope payload member: ' + name)
                files[name[8:]] = (by_name[name], records[name])
            require(REQUIRED <= set(files) and any(name.startswith('dist/assets/') for name in files),
                    'Incomplete paired application archive')
            require(all(root + '/package.json' in files for root in MODULES), 'Incomplete dependency replacements')
            yield packaged, files, digest


def targets(files):
    return sorted({next((module for module in MODULES if name.startswith(module + '/')), name) for name in files})


def details(path, item):
    data = {'mode': stat.S_IMODE(item.st_mode), 'uid': item.st_uid, 'gid': item.st_gid,
            'mtime_ns': item.st_mtime_ns}
    if stat.S_ISDIR(item.st_mode):
        return dict(data, type='dir')
    with path.open('rb') as stream:
        return dict(data, type='file', sha256=sha(stream))


def snapshot(path, tree):
    item = info(path)
    if item is None:
        return None
    require(stat.S_ISDIR(item.st_mode) == tree, 'Destination kind differs: ' + str(path))
    if not tree:
        return details(path, item)
    entries = {}
    pending = [path]
    while pending:
        child = pending.pop()
        relative = child.relative_to(path).as_posix()
        require(relative == '.' or safe_name(relative), 'Unexpected module entry: ' + str(child))
        entry = info(child)
        require(entry is not None, 'Module entry disappeared: ' + str(child))
        entries[relative] = details(child, entry)
        if stat.S_ISDIR(entry.st_mode):
            pending.extend(child.iterdir())
    return {'type': 'tree', 'entries': entries}


def baseline_record(revision, files, digest, roots):
    return {
        'version': 1,
        'revision': revision,
        'archiveSha256': digest,
        'targets': {name: snapshot(destination(roots, name), name in MODULES) for name in targets(files)},
    }


def inspect(archive, revision):
    with payload(archive, revision) as (_, files, digest):
        return {'revision': revision, 'archiveSha256': digest,
                'files': {name: entry[1] for name, entry in sorted(files.items())}}


def baseline(archive, revision, roots):
    roots = normalize_roots(roots)
    with payload(archive, revision) as (_, files, digest):
        return baseline_record(revision, files, digest, roots)


def json_write(path, data):
    encoded = (json.dumps(data, sort_keys=True, indent=2) + '\n').encode('utf-8')
    with tempfile.NamedTemporaryFile(dir=str(path.parent), delete=False) as output:
        temporary = Path(output.name)
        output.write(encoded)
        output.flush()
        os.fsync(output.fileno())
    os.replace(temporary, path)


def restore_metadata(path, record):
    result = path.stat()
    if (result.st_uid, result.st_gid) != (record['uid'], record['gid']):
        os.chown(path, record['uid'], record['gid'])
    os.chmod(path, record['mode'])
    os.utime(path, ns=(record['mtime_ns'], record['mtime_ns']))


def backup_copy(source, target, record):
    target.parent.mkdir(parents=True, exist_ok=True)
    if record['type'] == 'tree':
        shutil.copytree(source, target, symlinks=True)
        entries = record['entries']
        for name in sorted(entries, key=lambda name: (name != '.', name.count('/')), reverse=True):
            restore_metadata(target / name, entries[name])
    else:
        shutil.copy2(source, target)
        restore_metadata(target, record)


def nearest_parent(path):
    parent = path.parent
    while info(parent) is None:
        parent = parent.parent
    return parent


class Transaction:
    def __init__(self, directory, roots, journal):
        self.directory = directory
        self.roots = roots
        self.journal = journal

    def save(self):
        json_write(self.directory / 'transaction.json', self.journal)

    def private(self, kind, name):
        require(kind in {'before', 'stage', 'displaced', 'restore', 'rejected'}, 'Invalid private operation')
        return local_path(self.directory / kind, name)

    def preflight(self, reverting=False):
        for row in self.journal['rows']:
            name = row['name']
            tree = name in MODULES
            target = destination(self.roots, name)
            current = snapshot(target, tree)
            state = row['state']
            observed = (row['before'], row['after']) if reverting else (
                row['after'] if state == 'applied' else row['before'],
            )
            partial_tree = reverting and tree and current is None and state in ('intent', 'restore_intent') and (
                snap_displaced(self, name, row['before'], 'displaced') or snap_displaced(self, name, row['after'], 'rejected')
            )
            require(current in observed or partial_tree, 'Unreviewed file drift: ' + name)
            if reverting and row['before'] is not None and row['before'] != row['after']:
                require(snapshot(self.private('before', name), tree) == row['before'],
                        'Rollback snapshot mismatch: ' + name)
            if not reverting and state == 'pending' and row['before'] != row['after']:
                require(snapshot(self.private('stage', name), tree) == row['after'],
                        'Staged file drift: ' + name)

    def destination_parents(self, target, name):
        root_name = name.split('/', 1)[0]
        root = self.roots[root_name]
        missing = []
        parent = target.parent
        while parent != root and info(parent) is None:
            missing.append(parent)
            parent = parent.parent
        for directory in reversed(missing):
            scoped = root_name + '/' + directory.relative_to(root).as_posix()
            self.journal['directories'].append(scoped)
            self.save()
            directory.mkdir(mode=0o755)
            owner = directory.parent.stat()
            restore_metadata(directory, {'uid': owner.st_uid, 'gid': owner.st_gid, 'mode': 0o755,
                                         'mtime_ns': directory.stat().st_mtime_ns})

    def split_apply(self, additive_only):
        self.preflight()
        try:
            for row in self.journal['rows']:
                name = row['name']
                if row['state'] != 'pending' or row['before'] == row['after']:
                    continue
                if additive_only and (row['before'] is not None or not name.startswith(IMMUTABLE_PREFIXES)):
                    continue
                target = destination(self.roots, name)
                self.destination_parents(target, name)
                row['state'] = 'intent'
                self.save()
                if name in MODULES and row['before'] is not None:
                    previous = self.private('displaced', name)
                    previous.parent.mkdir(parents=True, exist_ok=True)
                    os.replace(target, previous)
                os.replace(self.private('stage', name), target)
                row['state'] = 'applied'
                self.save()
            self.preflight()
        except BaseException:
            self.rollback()
            raise

    def preload(self):
        """Install missing browser assets/render chunks before the API maintenance window."""
        self.split_apply(True)

    def apply(self):
        """Install the remaining source, mutable browser/SSR files and complete dependency trees."""
        self.split_apply(False)

    def rollback(self):
        self.preflight(reverting=True)
        for row in reversed(self.journal['rows']):
            name = row['name']
            if row['state'] == 'pending':
                continue
            target = destination(self.roots, name)
            tree = name in MODULES
            previous = row['before']
            current = snapshot(target, tree)
            if current == previous:
                row['state'] = 'reverted'
                self.save()
                continue
            row['state'] = 'restore_intent'
            self.save()
            if previous is not None:
                if tree and snap_displaced(self, name, previous, 'displaced'):
                    prepared = self.private('displaced', name)
                else:
                    prepared = self.private('restore', name)
                    if info(prepared) is None:
                        backup_copy(self.private('before', name), prepared, previous)
                require(snapshot(prepared, tree) == previous, 'Restore staging mismatch: ' + name)
            if tree and current is not None:
                rejected = self.private('rejected', name)
                rejected.parent.mkdir(parents=True, exist_ok=True)
                require(info(rejected) is None, 'Duplicate restore quarantine')
                os.replace(target, rejected)
            if previous is not None:
                os.replace(prepared, target)
            elif not tree:
                target.unlink()
            row['state'] = 'reverted'
            self.save()
        for name in reversed(self.journal['directories']):
            root_name, relative = name.split('/', 1)
            directory = local_path(self.roots[root_name], relative)
            item = info(directory)
            if item is None:
                continue
            require(stat.S_ISDIR(item.st_mode), 'Unexpected directory during rollback: ' + name)
            try:
                directory.rmdir()
            except OSError as error:
                if error.errno != errno.ENOTEMPTY:
                    raise
        for row in self.journal['rows']:
            require(snapshot(destination(self.roots, row['name']), row['name'] in MODULES) == row['before'],
                    'Rollback verification failed: ' + row['name'])


def snap_displaced(transaction, name, expected, folder):
    return expected is not None and snapshot(transaction.private(folder, name), True) == expected


def prepare(archive, revision, baseline_path, roots, backup_root):
    roots = normalize_roots(roots)
    backup_root = Path(backup_root).absolute()
    for path in [backup_root] + list(backup_root.parents):
        item = info(path)
        require(item is not None and stat.S_ISDIR(item.st_mode), 'Invalid backup location')
    approved = json.loads(Path(baseline_path).read_bytes())
    with payload(archive, revision) as (packaged, files, digest):
        before = baseline_record(revision, files, digest, roots)
        require(approved == before, 'Approved production fingerprints do not match current files')
        directory = Path(tempfile.mkdtemp(prefix='mooncci-audit-release-', dir=str(backup_root)))
        device = directory.stat().st_dev
        rows = []
        for name, record in before['targets'].items():
            tree = name in MODULES
            target = destination(roots, name)
            parent = nearest_parent(target)
            require(parent.stat().st_dev == device and (record is None or target.stat().st_dev == device),
                    'Backup and targets must use the same filesystem: ' + name)
            if not tree and record is not None and record['sha256'] == files[name][1]:
                rows.append({'name': name, 'before': record, 'after': record, 'state': 'pending'})
                continue
            if name.startswith(IMMUTABLE_PREFIXES):
                require(record is None, 'Refusing to overwrite an existing hashed asset: ' + name)
            owner = target.stat() if record is not None else parent.stat()
            staging = directory / 'stage' / name
            entries = [(key, *entry) for key, entry in files.items() if key.startswith(name + '/')] if tree else [(name, *files[name])]
            for key, member, expected in entries:
                assert key == name if not tree else key.startswith(name + '/')
                output = directory / 'stage' / key
                output.parent.mkdir(parents=True, exist_ok=True)
                with packaged.extractfile(member) as encoded, output.open('xb') as stored:
                    shutil.copyfileobj(encoded, stored)
                with output.open('rb') as stored:
                    require(sha(stored) == expected, 'Staging digest mismatch: ' + key)
                mode = member.mode if tree or record is None else record['mode']
                restore_metadata(output, {'uid': owner.st_uid, 'gid': owner.st_gid, 'mode': mode,
                                          'mtime_ns': output.stat().st_mtime_ns})
            if tree:
                for parent_name, _, _ in os.walk(str(staging)):
                    path = Path(parent_name)
                    restore_metadata(path, {'uid': owner.st_uid, 'gid': owner.st_gid, 'mode': 0o755,
                                            'mtime_ns': path.stat().st_mtime_ns})
            saved = directory / 'before' / name
            if record is not None:
                backup_copy(target, saved, record)
                require(snapshot(saved, tree) == record, 'Original snapshot mismatch: ' + name)
            rows.append({'name': name, 'before': record, 'after': snapshot(staging, tree), 'state': 'pending'})
        transaction = Transaction(directory, roots, {'version': 1, 'revision': revision, 'archiveSha256': digest,
            'roots': {key: str(value) for key, value in roots.items()}, 'rows': rows, 'directories': []})
        transaction.save()
        transaction.preflight()
        return transaction


def load(backup_dir, roots):
    backup_dir = Path(backup_dir).absolute()
    for path in [backup_dir] + list(backup_dir.parents):
        item = info(path)
        require(item is not None and stat.S_ISDIR(item.st_mode), 'Invalid backup directory')
    require(backup_dir.name.startswith('mooncci-audit-release-')
            and stat.S_IMODE(backup_dir.stat().st_mode) == 0o700
            and backup_dir.stat().st_uid == os.geteuid(), 'Unexpected rollback backup')
    roots = normalize_roots(roots)
    journal = json.loads(local_path(backup_dir, 'transaction.json').read_bytes())
    require(journal['version'] == 1 and journal['roots'] == {key: str(value) for key, value in roots.items()},
            'Rollback roots differ')
    members = [row['name'] for row in journal['rows']]
    require(len(members) == len(set(members)) and set(MODULES) <= set(members)
            and all(allowed(member) for member in members), 'Invalid rollback inventory')
    require(all(any(member.startswith(directory + '/') for member in members)
                for directory in journal['directories']), 'Invalid rollback parent directory')
    return Transaction(backup_dir, roots, journal)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('archive', type=Path)
    parser.add_argument('revision')
    parser.add_argument('--baseline', nargs=2, metavar=('SERVER_ROOT', 'DIST_ROOT'))
    args = parser.parse_args()
    report = inspect(args.archive, args.revision)
    if args.baseline:
        report = baseline(args.archive, args.revision, dict(zip(('server', 'dist'), args.baseline)))
    print(json.dumps(report, ensure_ascii=True, sort_keys=True, indent=2))
