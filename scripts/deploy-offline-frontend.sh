#!/usr/bin/env bash
# Execute in a child shell or with nohup.
set -Eeuo pipefail
package=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
cd "$package"

revision=
case "$#:${1:-}" in
  0:)
    revision=$(cat REVISION)
    [[ "$revision" =~ ^[0-9a-f]{40}$ ]]
    ;;
  2:--rollback) ;;
  *) printf 'Usage: bash deploy.sh [--rollback BACKUP_DIR]\n' >&2; exit 2 ;;
esac

exec python3 - "$revision" "$@" <<'PY'
"""Install or restore the exact checked frontend scope on a Linux host."""
import fcntl
import hashlib
import json
import os
import pathlib
import re
import shutil
import signal
import stat
import subprocess
import sys
import tempfile
import time

META = {'REVISION', 'SOURCE_ID', 'deploy.sh', 'rollback.sh', 'verify-live.mjs',
        'MANIFEST.json', 'BACKEND_FILES', 'BASELINE.json', 'SOURCE_FILES.json'}
PRESENTATION = {'presentation/styles.json', 'presentation/home.css'}


def require(ok, message):
    if not ok:
        raise ValueError(message)


def checked_dir(path, create=False):
    path = pathlib.Path(os.path.abspath(str(path)))
    for part in reversed(path.parents):
        if create and not part.exists() and not part.is_symlink():
            part.mkdir(mode=0o700)
        require(part.is_dir() and not part.is_symlink(), 'Unsafe directory: ' + str(part))
    if create and not path.exists() and not path.is_symlink():
        path.mkdir(mode=0o700)
    require(path.is_dir() and not path.is_symlink(), 'Unsafe directory: ' + str(path))
    return path


def regular(path):
    if path.is_symlink():
        raise ValueError('Unexpected symlink: ' + str(path))
    if not path.exists():
        return False
    require(stat.S_ISREG(path.stat().st_mode), 'Expected a regular file: ' + str(path))
    return True


def digest(path):
    if not regular(path):
        return None
    h = hashlib.sha256()
    with path.open('rb') as stream:
        for data in iter(lambda: stream.read(1024 * 1024), b''):
            h.update(data)
    return h.hexdigest()


def write_atomic(path, data):
    fd, name = tempfile.mkstemp(prefix='.mooncci-', dir=str(path.parent))
    try:
        with os.fdopen(fd, 'w', encoding='utf-8') as stream:
            stream.write(data)
            stream.flush()
            os.fsync(stream.fileno())
        os.replace(name, str(path))
    finally:
        if os.path.exists(name):
            os.unlink(name)


def safe_relative(name):
    return isinstance(name, str) and all(part and not part.startswith('.') for part in name.split('/'))


def unpacked_manifest(package):
    manifest = package / 'SHA256SUMS'
    require(regular(manifest), 'Missing checksum manifest')
    text = manifest.read_bytes()
    require(text.endswith(b'\n') and b'\r' not in text, 'Manifest must use LF records')
    entries = {}
    for line in text.decode('utf-8').split('\n')[:-1]:
        match = re.fullmatch(r'([a-f0-9]{64})  ([^\\\x00-\x1f\x7f]+)', line)
        require(match, 'Invalid checksum record')
        checksum, name = match.groups()
        require(safe_relative(name), 'Unsafe checksum path: ' + name)
        require(name in META or name.startswith('dist/') or name in PRESENTATION,
                'Unexpected checksum path: ' + name)
        require(name not in entries, 'Duplicate checksum path: ' + name)
        entries[name] = checksum

    found = set()
    for root, dirs, files in os.walk(str(package), followlinks=False):
        for name in dirs:
            require(not (pathlib.Path(root) / name).is_symlink(), 'Symlink in unpacked archive')
        for name in files:
            path = pathlib.Path(root) / name
            require(regular(path), 'Invalid unpacked file')
            found.add(path.relative_to(package).as_posix())
    require(found == set(entries) | {'SHA256SUMS'}, 'Unpacked files differ from checksum manifest')
    require('dist/index.html' in entries and 'deploy.sh' in entries
            and ('REVISION' in entries) != ('SOURCE_ID' in entries), 'Missing release files')
    require(not PRESENTATION.intersection(entries) or PRESENTATION.issubset(entries),
            'Incomplete presentation pair')
    for name, checksum in entries.items():
        require(digest(package / name) == checksum, 'Package checksum mismatch: ' + name)
    require((package / 'dist/index.html').stat().st_size > 0, 'Empty candidate index')
    return entries


def paths(name, web, runtime, backup):
    require(safe_relative(name), 'Unsafe journal path')
    if name == 'dist/index.html':
        return web / 'index.html', backup / 'index.html'
    if name.startswith('dist/'):
        return web / name[5:], backup / 'frontend' / name[5:]
    require(name in PRESENTATION, 'Out-of-scope journal path')
    return runtime / name[13:], backup / name


def missing_parents(path, root):
    missing = []
    for parent in reversed(list(path.parents)[:len(path.parts) - len(root.parts) - 1]):
        require(not parent.is_symlink(), 'Symlink destination parent: ' + str(parent))
        if parent.exists():
            require(parent.is_dir(), 'Destination parent is not a directory: ' + str(parent))
        else:
            missing.append(parent)
    return missing


def atomic_copy(source, target, metadata=None):
    fd, tmp = tempfile.mkstemp(prefix='.mooncci-', dir=str(target.parent))
    os.close(fd)
    try:
        shutil.copy2(str(source), tmp)
        if metadata:
            uid, gid, mode = metadata
            current = os.stat(tmp)
            if (current.st_uid, current.st_gid) != (uid, gid):
                os.chown(tmp, uid, gid)
            os.chmod(tmp, mode)
        os.replace(tmp, str(target))
    finally:
        if os.path.exists(tmp):
            os.unlink(tmp)


def journal(backup, state, phase):
    state['phase'] = phase
    write_atomic(backup / 'JOURNAL.json', json.dumps(state, ensure_ascii=False) + '\n')


def current(pointer):
    return pointer.read_text(encoding='utf-8').strip() if regular(pointer) else ''


def checked_backup(path, root):
    backup = checked_dir(path)
    require(backup.parent == root and backup.name.startswith('mooncci-offline.'),
            'Unexpected rollback backup')
    require(regular(backup / 'JOURNAL.json'), 'Rollback journal missing')
    return backup


def restore(backup, state, web, runtime, pointer, automatic=False):
    require(state['web'] == str(web) and (state['runtime'] is None or state['runtime'] == str(runtime)),
            'Rollback roots differ from the original release')
    rows = state['files']
    target_set = {paths(row['name'], web, runtime, backup)[0] for row in rows}
    require(len(rows) == len(target_set), 'Duplicate rollback target')
    require(all(safe_relative(name) for name in state['new_directories']),
            'Unsafe rollback directory path')
    new_dirs = {web / name for name in state['new_directories']}
    for directory in new_dirs:
        require(any(directory in target.parents for target in target_set), 'Out-of-scope rollback directory')
        missing_parents(directory, web)
        require(not directory.is_symlink() and (not directory.exists() or directory.is_dir()),
                'Invalid rollback directory: ' + str(directory))
        if not automatic and directory.is_dir():
            require(all(child in target_set or child in new_dirs for child in directory.iterdir()),
                    'Unrelated files exist in a release-created directory: ' + str(directory))
    for row in rows:
        name, before, after = row['name'], row['before'], row['after']
        target, saved = paths(name, web, runtime, backup)
        missing_parents(target, web if name.startswith('dist/') else runtime)
        if before is not None:
            require(digest(saved) == before, 'Backup checksum mismatch: ' + name)
        observed = digest(target)
        if not automatic:
            expected = {after} if state['phase'] == 'deployed' else {after, before}
            require(observed in expected, 'Live file drift; refusing rollback: ' + name)

    journal(backup, state, 'restoring')
    for row in sorted(rows, key=lambda row: row['name'] == 'dist/index.html'):
        if row['before'] is None:
            continue
        target, saved = paths(row['name'], web, runtime, backup)
        atomic_copy(saved, target, row['mode_owner'])
        require(digest(target) == row['before'], 'Restored checksum mismatch: ' + row['name'])
    for row in rows:
        target, _ = paths(row['name'], web, runtime, backup)
        if row['before'] is None and regular(target):
            target.unlink()
    for directory in sorted(new_dirs, key=lambda path: len(path.parts), reverse=True):
        if directory.exists():
            directory.rmdir()
    write_atomic(pointer, state['previous'] + '\n')
    journal(backup, state, 'rolled-back')
    print('Rollback verified. Backup: ' + str(backup), flush=True)


def deploy(revision, web, runtime_path, backups, pointer):
    package = pathlib.Path.cwd()
    entries = unpacked_manifest(package)
    runtime = checked_dir(runtime_path) if PRESENTATION.issubset(entries) else None
    previous = current(pointer)
    if previous:
        prior = checked_backup(previous, backups)
        phase = json.loads((prior / 'JOURNAL.json').read_text(encoding='utf-8'))['phase']
        require(phase == 'deployed', 'Previous release requires recovery: ' + str(prior))

    backup = pathlib.Path(tempfile.mkdtemp(prefix='mooncci-offline.', dir=str(backups)))
    print('备份目录：' + str(backup), flush=True)
    files = []
    new_dirs = set()
    for name, after in sorted(entries.items()):
        if not (name.startswith('dist/') or name in PRESENTATION):
            continue
        target, saved = paths(name, web, runtime, backup)
        new_dirs.update(missing_parents(target, web if name.startswith('dist/') else runtime))
        before = digest(target)
        if name == 'dist/index.html' or name in PRESENTATION:
            require(before is not None and target.stat().st_size > 0, 'Missing live file: ' + name)
        mode_owner = None
        if before is not None:
            status = target.stat()
            mode_owner = [status.st_uid, status.st_gid, stat.S_IMODE(status.st_mode)]
            saved.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(str(target), str(saved))
            require(digest(saved) == before, 'Backup checksum mismatch: ' + name)
        files.append(dict(name=name, before=before, after=after, mode_owner=mode_owner))
    require(all(web in directory.parents for directory in new_dirs), 'Unexpected new directory')
    state = dict(version=1, web=str(web), runtime=str(runtime) if runtime else None, previous=previous,
                 files=files, new_directories=sorted(p.relative_to(web).as_posix() for p in new_dirs))
    journal(backup, state, 'applying')
    write_atomic(pointer, str(backup) + '\n')
    try:
        for directory in sorted(new_dirs, key=lambda path: len(path.parts)):
            directory.mkdir(mode=0o755)
        names = [row['name'][5:] for row in files
                 if row['name'].startswith('dist/') and row['name'] != 'dist/index.html']
        inputs = backup / 'frontend-paths'
        inputs.write_bytes(''.join(name + '\0' for name in names).encode('utf-8'))
        if names:
            subprocess.run(['rsync', '-rc', '--from0', '--no-implied-dirs', '--chmod=F644',
                            '--files-from=' + str(inputs), '--', 'dist/', str(web) + '/'], check=True)
        for row in sorted(files, key=lambda row: row['name'] == 'dist/index.html'):
            name = row['name']
            if name in PRESENTATION or name == 'dist/index.html':
                target, _ = paths(name, web, runtime, backup)
                atomic_copy(package / name, target, row['mode_owner'])
        for row in files:
            target, _ = paths(row['name'], web, runtime, backup)
            require(digest(target) == row['after'], 'Installed checksum mismatch: ' + row['name'])
        write_atomic(backup / 'deployed-commit.txt', revision + '\n')
        journal(backup, state, 'deployed')
        write_atomic(backup / 'exit-code', '0\n')
        print('前端部署完成：' + revision, flush=True)
    except BaseException:
        try:
            restore(backup, state, web, runtime, pointer, automatic=True)
        finally:
            write_atomic(backup / 'exit-code', '1\n')
        raise


def main():
    web = checked_dir(os.environ.get('MOONCCI_WEB_ROOT', '/www/wwwroot/mooncci.site'))
    runtime = pathlib.Path(os.environ.get('MOONCCI_PRESENTATION_ROOT', '/www/wwwroot/mooncci-source/server/runtime'))
    backups = checked_dir(os.environ.get('MOONCCI_BACKUP_ROOT', '/www/backup'), create=True)
    pointer = backups / ('frontend-current-' + hashlib.sha256(os.fsencode(str(web))).hexdigest())
    lock_path = backups / 'mooncci-deploy.lock'
    fd = os.open(str(lock_path), os.O_CREAT | os.O_WRONLY | os.O_NOFOLLOW | os.O_NONBLOCK, 0o600)
    with os.fdopen(fd, 'w') as lock:
        require(stat.S_ISREG(os.fstat(lock.fileno()).st_mode), 'Invalid deployment lock')
        deadline = time.monotonic() + 120
        while True:
            try:
                fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
                break
            except BlockingIOError:
                require(time.monotonic() < deadline, 'Deployment lock timed out')
                time.sleep(0.25)
        if len(sys.argv) == 2:
            deploy(sys.argv[1], web, runtime, backups, pointer)
        else:
            backup = checked_backup(sys.argv[3], backups)
            require(current(pointer) == str(backup), 'Only the active release may be rolled back')
            state = json.loads((backup / 'JOURNAL.json').read_text(encoding='utf-8'))
            require(state['version'] == 1 and state['phase'] in ('applying', 'deployed', 'restoring'),
                    'Invalid rollback journal')
            restore(backup, state, web, checked_dir(runtime) if state['runtime'] else None, pointer)


def interrupted(_number, _frame):
    raise KeyboardInterrupt('Deployment interrupted')


# Private journal and saved files live under the mkdtemp directory. Keep published
# additions readable even when the operator's login shell has a restrictive umask.
os.umask(0o022)
signal.signal(signal.SIGTERM, interrupted)
try:
    main()
except (Exception, KeyboardInterrupt) as error:
    print('Deployment stopped: ' + str(error), file=sys.stderr)
    sys.exit(1)
PY
