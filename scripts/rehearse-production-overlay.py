"""Exercise the exact scoped artifact with synthetic Linux fixtures."""
import hashlib
import importlib.util
import json
from pathlib import Path
import shutil
import subprocess
import sys
from tempfile import TemporaryDirectory

archive, revision, temporary = sys.argv[1:]
archive = Path(archive).resolve()
repo = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location('audit_overlay', Path(__file__).with_name('audit-production-overlay.py'))
overlay = importlib.util.module_from_spec(spec)
spec.loader.exec_module(overlay)


def need(ok, reason):
    if not ok:
        raise RuntimeError(reason)


def copy(source, target):
    shutil.copytree(repo / source, target, symlinks=True)


def sha(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


with TemporaryDirectory(dir=temporary, prefix='limited-release-') as temp:
    lab = Path(temp)
    current = lab / 'site'
    roots = {'dist': current / 'dist', 'server': current / 'server'}
    copy('dist', roots['dist'])
    roots['server'].mkdir()
    for file in ('package.json', 'package-lock.json'):
        shutil.copy2(repo / 'server' / file, roots['server'] / file)
    copy('server/src', roots['server'] / 'src')
    copy('server/node_modules', roots['server'] / 'node_modules')
    runtime = roots['server'] / 'runtime'
    runtime.mkdir()
    for name in ('document.mjs', 'styles.json', 'home.css'):
        shutil.copy2(repo / 'server/runtime' / name, runtime / name)
    if (repo / 'server/runtime/chunks').is_dir():
        copy('server/runtime/chunks', runtime / 'chunks')
    copy('scripts/document-runtime/node_modules', roots['server'] / 'runtime/node_modules')

    marker_paths = ('dist/assets/previous-asset.js', 'server/runtime/worker.json', 'server/.env',
                    'server/uploads/previous-media.png', 'server/src/lib/mailbox-vendor/retained.txt')
    for name in marker_paths:
        marker = current / name
        marker.parent.mkdir(parents=True, exist_ok=True)
        marker.write_bytes(b'fixture\n' if name != 'server/.env' else b'# synthetic environment\n')
    protected = {name: sha(current / name) for name in marker_paths}
    index = roots['dist'] / 'index.html'
    index.write_bytes(index.read_bytes() + b'\n<!-- previous release -->\n')
    mail_module = roots['server'] / 'node_modules/nodemailer'
    (mail_module / 'previous-module-fixture').write_bytes(b'known old file\n')
    initial = overlay.inspect(archive, revision)
    asset = next(name for name in initial['files'] if name.startswith('dist/assets/'))
    (current / asset).unlink()

    before = overlay.baseline(archive, revision, roots)
    baseline = lab / 'baseline.json'
    baseline.write_text(json.dumps(before), encoding='utf-8')
    backups = lab / 'backups'
    backups.mkdir()
    proof = overlay.prepare(archive, revision, baseline, roots, backups)
    proof.preload()
    need(sha(current / asset) == initial['files'][asset], 'missing new asset after additive step')
    need(b'previous release' in index.read_bytes(), 'preload exposed the new entry early')
    proof.apply()
    for name, expected in initial['files'].items():
        need(sha(current / name) == expected, 'validated files differ from production package at ' + name)
    need(not (mail_module / 'previous-module-fixture').exists(), 'dependency inventory contains a stale file')

    proof = overlay.load(proof.directory, roots)
    proof.rollback()
    need(overlay.baseline(archive, revision, roots) == before, 'rollback changed an original target')
    need({name: sha(current / name) for name in protected} == protected, 'rollback modified protected files')
    print('Limited production package exercised: preload, manifest hashes, module replacement, persisted rollback', flush=True)

    again = overlay.prepare(archive, revision, baseline, roots, backups)
    again.preload()
    again.apply()
    copy_names = []
    for name in ('dist', 'server'):
        copy_names.extend(p for p in (current / name).rglob('*') if p.is_file() and not p.is_symlink())
    (current / 'SHA256SUMS').write_bytes(''.join('{}  {}\n'.format(sha(p),p.relative_to(current))
                                              for p in sorted(copy_names)).encode())
    subprocess.run(['node', 'scripts/rehearse-paired-activation.mjs', str(current), str(lab)], cwd=repo, check=True)
    need({name: sha(current / name) for name in protected} == protected, 'release mutated protected files')
