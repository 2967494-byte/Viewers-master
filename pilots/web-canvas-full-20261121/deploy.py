"""Publish only the isolated /test build, using a separate Git repository."""
import base64
import inspect
from retainedAssets import retain_assets
import gzip
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import re
from datetime import datetime, timezone

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent.parent
STAMP = datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%SZ')
if os.environ.get('ORBITAL_DEPLOY_RESUME'):
    STAMP=os.environ['ORBITAL_DEPLOY_RESUME']
    assert re.fullmatch(r'\d{8}T\d{6}Z',STAMP)
STAGE = ROOT / 'tmp' / 'web-cpu-enikey-deploy' / STAMP
HOST = 'root@95.163.229.153'
BARE = '/var/www/orbital-cpu-test.git'

def run(args, cwd=None, timeout=180):
    ssh=shutil.which('ssh').replace('\\','/')
    result = subprocess.run(args, cwd=cwd, stdin=subprocess.DEVNULL, text=True, capture_output=True, timeout=timeout,
                            env={**os.environ, 'GIT_SSH_COMMAND': '"'+ssh+'" -o BatchMode=yes -o StrictHostKeyChecking=yes -o ConnectTimeout=15 -o ServerAliveInterval=10 -o ServerAliveCountMax=3'})
    if result.stdout.strip(): print(result.stdout.strip(), flush=True)
    if result.stderr.strip(): print(result.stderr.strip(), flush=True)
    result.check_returncode()
    return result.stdout.strip()

def remote(code):
    encoded = base64.b64encode(code.encode()).decode()
    return run(['ssh', '-n', '-o', 'BatchMode=yes', '-o', 'StrictHostKeyChecking=yes', '-o', 'ConnectTimeout=15',
                '-o', 'ServerAliveInterval=10', '-o', 'ServerAliveCountMax=3', HOST,
                'python3 -c "exec(__import__(\'base64\').b64decode(\'' + encoded + '\'))"'])

assert (HERE/'dist/cpu-worker.js').is_file()
assert (HERE/'dist/test-build.json').is_file()
assert (ROOT/'tmp/web-cpu-full-test/features.json').is_file(), 'Run smoke checks first'
checks = json.loads((ROOT/'tmp/web-cpu-full-test/features.json').read_text(encoding='utf-8'))
assert checks.get('pass') and checks.get('cleanup') and not checks['errors'] and checks['animation']['updates'] >= 3
assert checks['indexSHA256']==hashlib.sha256((HERE/'dist/index.html').read_bytes()).hexdigest(), 'Final build has not passed smoke checks'
isolation=json.loads((ROOT/'tmp/cpu-v9-isolation-smoke.json').read_text(encoding='utf-8'))
assert isolation.get('pass') and not isolation['errors'] and isolation['run']['complete']
assert isolation['indexSHA256']==hashlib.sha256((HERE/'dist/index.html').read_bytes()).hexdigest(), 'Isolation test must match final build'
kernel=json.loads((ROOT/'tmp/web-cpu-hybrid-test/kernel-comparison.json').read_text(encoding='utf-8'))
assert any(c.get('cpu',{}).get('cpuPath')=='direct-orthogonal' for c in kernel['results']), 'Direct CPU must be tested'
assert kernel.get('pass') and kernel['workerSHA256']==hashlib.sha256((HERE/'dist/cpu-worker.js').read_bytes()).hexdigest(), 'Final worker must pass CPU/GPU comparison'
assert kernel['cacheChecks']['repeated']['uploadedBytes']==0 and kernel['cacheChecks']['neighbor']['uploadedBytes']==0
assert kernel['rotationChecks']['turning']['stages']['cacheAllocMs']==0, 'Rotation must avoid cache population overhead'
timing=json.loads((ROOT/'tmp/web-cpu-full-test/timing-diagnostics.json').read_text(encoding='utf-8'))
assert timing.get('version')==9 and timing['performance']['counts']['published']>0
assert any(c.get('stages') for c in timing['performance']['recentCalculations']), 'Timing diagnostics must be tested'
packing=json.loads((ROOT/'tmp/web-cpu-hybrid-test/copy-benchmark.json').read_text(encoding='utf-8'))
assert packing.get('pass') and all(c['identical'] for c in packing['results']), 'Packing must preserve voxel values'
if not (STAGE/'.git').is_dir():
    STAGE.mkdir(parents=True)
    shutil.copytree(HERE/'dist', STAGE/'public')
    files = {}
    for file in (STAGE/'public').rglob('*'):
        if not file.is_file(): continue
        assert file.suffix.lower() not in ('.dcm', '.dicom', '.raw', '.env', '.sqlite', '.db')
        content = file.read_bytes()
        files[str(file.relative_to(STAGE/'public')).replace('\\','/')] = hashlib.sha256(content).hexdigest()
        if file.suffix in ('.js', '.css', '.wasm', '.json', '.svg', '.html') and len(content)>1024:
            Path(str(file)+'.gz').write_bytes(gzip.compress(content, compresslevel=6, mtime=0))
    (STAGE/'public/release.json').write_text(json.dumps({'release':STAMP,'variant':'full-interface-cpu-isolation-v9','files':files}, indent=2),encoding='utf-8')
    run(['git','init','-b','main'],STAGE)
    run(['git','-c','user.name=Orbital test deployment','-c','user.email=deployment@localhost','add','public'],STAGE)
    run(['git','-c','user.name=Orbital test deployment','-c','user.email=deployment@localhost','commit','-qm','Publish full-interface CPU test '+STAMP],STAGE)
else:
    assert (STAGE/'public/index.html').read_bytes()==(HERE/'dist/index.html').read_bytes()
commit = run(['git','rev-parse','HEAD'],STAGE)
remote("""
from pathlib import Path
import subprocess
bare=Path('/var/www/orbital-cpu-test.git')
if not bare.exists():
    subprocess.run(['git','init','--bare','--initial-branch=main',str(bare)],check=True)
elif not (bare/'HEAD').is_file(): raise RuntimeError('Unexpected deployment repository')
subprocess.run(['git','--git-dir='+str(bare),'config','receive.denyNonFastForwards','true'],check=True)
print('Dedicated test repository ready')
""")
run(['git','push',HOST+':'+BARE,'HEAD:refs/heads/release-'+STAMP],STAGE)
retention_source=inspect.getsource(retain_assets)
result = remote("""
RETAIN_ASSETS_FUNCTION
from pathlib import Path
import subprocess,hashlib,json,os
stamp=STAMP_VALUE
commit=COMMIT_VALUE
site=Path('/etc/nginx/sites-available/enikey')
original=site.read_text()
index=Path('/var/www/enikey/index.html')
index_before=hashlib.sha256(index.read_bytes()).hexdigest()
target=Path('/var/www/orbital-cpu-test-releases')/stamp
target.parent.mkdir(exist_ok=True)
subprocess.run(['git','--git-dir=/var/www/orbital-cpu-test.git','worktree','add','--detach',str(target),commit],check=True)
link=Path('/var/www/enikey/test')
if link.exists() or link.is_symlink():
    if not link.is_symlink() or not str(link.resolve()).startswith('/var/www/orbital-cpu-test-releases/'):
        raise RuntimeError('Refusing to replace an unrelated /test path')
old_link=os.readlink(link) if link.is_symlink() else None
if old_link:
    carried=retain_assets(link.resolve(),target/'public',target.parent)
    print('Retained previous hashed test assets:',len(carried))
block='''
    # BEGIN orbital isolated CPU test
    location = /test { return 302 /test/; }
    location ^~ /test/ {
        try_files $uri $uri/ /test/index.html;
        add_header Cache-Control "no-store" always;
        add_header Cross-Origin-Opener-Policy "same-origin" always;
        add_header Cross-Origin-Embedder-Policy "require-corp" always;
        add_header Cross-Origin-Resource-Policy "same-origin" always;
        gzip_static on;
        gzip_types application/javascript text/css application/wasm application/json image/svg+xml;
        location ~* \\.(js|css|wasm|json|png|svg|woff2|gz)$ { try_files $uri =404; }
    }
    # END orbital isolated CPU test
'''
changed=original
if '# BEGIN orbital isolated CPU test' not in original:
    start=original.index('listen 127.0.0.1:8443 ssl http2;')
    at=original.index('    location / {',start)
    changed=original[:at]+block+original[at:]
    assert changed.replace(block,'')==original
    backup=Path('/var/backups/enikey-before-cpu-test-'+stamp+'.conf')
    backup.write_text(original)
    site.write_text(changed)
temporary=Path('/var/www/enikey/.orbital-cpu-test-next')
if temporary.exists() or temporary.is_symlink(): raise RuntimeError('Temporary link already exists')
temporary.symlink_to(target/'public')
try:
    subprocess.run(['nginx','-t'],check=True,capture_output=True)
    os.replace(temporary,link)
    subprocess.run(['systemctl','reload','nginx'],check=True)
except Exception:
    site.write_text(original)
    if temporary.is_symlink():temporary.unlink()
    if old_link:
        restore=Path('/var/www/enikey/.orbital-cpu-test-restore');restore.symlink_to(old_link);os.replace(restore,link)
    elif link.is_symlink() and link.resolve()==target/'public':link.unlink()
    subprocess.run(['nginx','-t'],check=True,capture_output=True)
    subprocess.run(['systemctl','reload','nginx'],check=True)
    raise
assert hashlib.sha256(index.read_bytes()).hexdigest()==index_before
for url in ['/','/test/','/test/cpu-worker.js','/test/segmentation/dicomlocal','/test/test-build.json']:
    response=subprocess.run(['curl','--fail','-sS','-o','/dev/null','-w','%{http_code}','--resolve','enikey.tech:8443:127.0.0.1','https://enikey.tech:8443'+url],check=True,text=True,capture_output=True)
    assert response.stdout=='200', (url,response.stdout)
print(json.dumps({'release':stamp,'commit':commit,'url':'https://enikey.tech/test/','path':str(link.resolve()),'mainSiteIndexUnchanged':True}))
""".replace('RETAIN_ASSETS_FUNCTION',retention_source).replace('STAMP_VALUE',repr(STAMP)).replace('COMMIT_VALUE',repr(commit)))
(STAGE/'deployment-result.txt').write_text(result,encoding='utf-8')
print('DEPLOYED',STAMP,commit)
