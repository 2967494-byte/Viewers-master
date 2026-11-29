"""Deploy only reviewed static web viewer assets. CRM/config/services are retained.
Actions: probe, stage, activate, rollback. Each activation verifies HTTPS and has
an automatic rollback. The ordinary Windows application builds are untouched.
"""
import hashlib, json, re, subprocess, sys, tarfile
from pathlib import Path
from datetime import datetime, timezone

ROOT = Path(__file__).resolve().parent.parent
W = ROOT/'tmp/web-dual-release-20261122'
HOST = 'root@158.160.140.203'
SSH = ['ssh','-o','BatchMode=yes','-o','StrictHostKeyChecking=yes','-o','ConnectTimeout=15','-o','ServerAliveInterval=10','-o','ServerAliveCountMax=3',HOST,'python3','-']
COMMON = r'''
import fcntl,hashlib,json,os,re,subprocess,tarfile,urllib.request
from pathlib import Path
BASE=Path('/var/www/orbital3d-viewer');PUBLIC=BASE/'3dviewer';CRM=Path('/root/patient_accounting_system')
def sha(p):
 with open(p,'rb') as f:return hashlib.file_digest(f,'sha256').hexdigest()
def run(args,cwd=None):
 r=subprocess.run(args,cwd=cwd,capture_output=True,text=True,timeout=60)
 if r.returncode:raise RuntimeError('Command failed: '+args[0])
 return r.stdout.strip()
def services():
 return {n:run(['systemctl','show',n,'--property=ActiveState,MainPID,ActiveEnterTimestampMonotonic']) for n in ['nginx','patient_accounting','viewer-compression-worker']}
def probe():
 return {'target':str(PUBLIC.resolve()),'main':re.search(r'app\.bundle\.[a-f0-9]+\.js',(PUBLIC/'index.html').read_text()).group(0),
 'configSha256':sha(PUBLIC/'app-config.js'),'nginxSha256':sha(Path('/etc/nginx/sites-enabled/admin.orbital3d.ru').resolve()),
 'services':services(),'crmCommit':run(['git','rev-parse','HEAD'],CRM),'crmTrackedDirty':run(['git','status','--porcelain','--untracked-files=no'],CRM)}
'''

def remote(code):
    r=subprocess.run(SSH,input=COMMON+'\n'+code,text=True,capture_output=True,timeout=300)
    if r.returncode:
        (W/'remote-error.log').write_text(r.stdout+'\n'+r.stderr,encoding='utf-8')
        raise RuntimeError('Remote deployment stopped: '+r.stderr[-800:])
    return json.loads(r.stdout)

def save(name,value):
    (W/name).write_text(json.dumps(value,indent=2),encoding='utf-8')

action=sys.argv[1]
if action=='probe':
    result=remote('print(json.dumps(probe()))');save('before.json',result)
elif action=='stage':
    dist=W/'dist';index_sha=hashlib.sha256((dist/'index.html').read_bytes()).hexdigest()
    cloud=json.loads((W/'cloud-smoke.json').read_text());assert cloud['pass'] and cloud['indexSHA256']==index_sha
    assert {r['scenario'] for r in cloud['results']}=={'error','allocation','policy','network','canvas'}
    features=json.loads((W/'features.json').read_text());assert features['pass'] and features['cleanup'] and features['indexSHA256']==index_sha
    smoke=json.loads((W/'smoke.json').read_text());assert smoke['pass'] and smoke['indexSHA256']==index_sha
    movement=json.loads((W/'input-camera-fixed.json').read_text());assert movement['pass'] and movement['indexSHA256']==index_sha
    assert {r['scenario'] for r in movement['results']}=={'error','canvas'}
    meta=json.loads((dist/'dual-build.json').read_text())
    kernel=json.loads((ROOT/'tmp/web-cpu-hybrid-test/kernel-comparison.json').read_text())
    assert kernel['pass'] and kernel['workerSHA256']==hashlib.sha256((dist/meta['worker']).read_bytes()).hexdigest()
    before=json.loads((W/'before.json').read_text());files=[]
    for p in sorted(dist.rglob('*')):
        if not p.is_file() or p.is_symlink() or p.name=='app-config.js' or p.suffix=='.map':continue
        rel=p.relative_to(dist).as_posix()
        assert p.suffix.lower() not in ['.dcm','.dicom','.txt-private']
        files.append({'path':rel,'sha256':hashlib.sha256(p.read_bytes()).hexdigest()})
    release=datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%SZ')+'-web-dual-gpu-cpu'
    manifest={'releaseId':release,'main':meta['main'],'worker':meta['worker'],'files':files,'indexSHA256':index_sha}
    save('release.json',manifest)
    archive=W/(release+'.tar.gz')
    with tarfile.open(archive,'w:gz') as tar:
        for item in files:tar.add(dist/item['path'],arcname='public/'+item['path'],recursive=False)
        tar.add(W/'release.json',arcname='release.json',recursive=False)
    archive_sha=hashlib.sha256(archive.read_bytes()).hexdigest()
    upload='/var/www/orbital3d-viewer/'+archive.name
    subprocess.run(['scp','-o','BatchMode=yes','-o','StrictHostKeyChecking=yes','-o','ConnectTimeout=15','-o','ServerAliveInterval=10','-o','ServerAliveCountMax=3',str(archive),HOST+':'+upload],stdin=subprocess.DEVNULL,check=True,timeout=300)
    C={'before':before,'archive':upload,'archiveSha256':archive_sha,'release':release}
    result=remote('C='+repr(C)+'\n'+r'''
lock=open(BASE/'.viewer-deployment.lock','a');fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
assert probe()==C['before'],'Production changed since probe'
archive=Path(C['archive']);assert archive.parent==BASE and sha(archive)==C['archiveSha256']
release=BASE/'releases'/C['release'];assert not release.exists();release.mkdir(mode=0o755)
with tarfile.open(archive) as tar:
 for m in tar.getmembers():
  assert m.isfile() and not m.issym() and not m.islnk() and (release/m.name).resolve().is_relative_to(release.resolve())
 tar.extractall(release)
target=release/'public';manifest=json.loads((release/'release.json').read_text())
assert manifest['releaseId']==C['release']
for item in manifest['files']:
 p=target/item['path'];assert p.resolve().is_relative_to(target.resolve()) and p.is_file() and sha(p)==item['sha256']
old=PUBLIC.resolve();assert not (target/'app-config.js').exists();(target/'app-config.js').symlink_to((old/'app-config.js').resolve())
preserved=0
for p in old.rglob('*'):
 if p.is_file() and re.search(r'\.[a-f0-9]{8,}\.',p.name):
  dest=target/p.relative_to(old)
  if not dest.exists():
   assert p.resolve().is_relative_to((BASE/'releases').resolve())
   dest.parent.mkdir(parents=True,exist_ok=True);dest.symlink_to(p.resolve());preserved+=1
assert sha(target/'app-config.js')==C['before']['configSha256']
D={'releaseId':C['release'],'target':str(target),'before':C['before'],'status':'staged','main':manifest['main'],'worker':manifest['worker'],'indexSHA256':manifest['indexSHA256'],'filesVerified':len(manifest['files']),'preservedAssets':preserved}
(release/'deployment.json').write_text(json.dumps(D,indent=2));archive.unlink()
print(json.dumps(D))
''')
    save('deployment.json',result)
elif action=='activate':
    C=json.loads((W/'deployment.json').read_text())
    result=remote('C='+repr(C)+'\n'+r'''
lock=open(BASE/'.viewer-deployment.lock','a');fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
assert C['status']=='staged' and probe()==C['before']
target=Path(C['target']);assert target.resolve().is_relative_to((BASE/'releases').resolve())
temp=BASE/('.viewer-next-'+C['releaseId']);temp.symlink_to(target,target_is_directory=True);os.replace(temp,PUBLIC)
try:
 checks={}
 for name in ['index.html','app-config.js','dual-build.json',C['main'],C['worker'],C['before']['main']]:
  with urllib.request.urlopen('https://admin.orbital3d.ru/3dviewer/'+name,timeout=40) as r:
   assert r.status==200 and hashlib.sha256(r.read()).hexdigest()==sha(target/name)
   if name=='index.html':
    assert r.headers.get('Cross-Origin-Opener-Policy')=='same-origin' and r.headers.get('Cross-Origin-Embedder-Policy')=='require-corp'
    assert 'no-cache' in r.headers.get('Cache-Control','') or 'no-store' in r.headers.get('Cache-Control','')
   checks[name]=200
 assert services()==C['before']['services']
 assert sha(PUBLIC/'app-config.js')==C['before']['configSha256']
 assert sha(Path('/etc/nginx/sites-enabled/admin.orbital3d.ru').resolve())==C['before']['nginxSha256']
 assert run(['git','rev-parse','HEAD'],CRM)==C['before']['crmCommit']
 assert run(['git','status','--porcelain','--untracked-files=no'],CRM)==C['before']['crmTrackedDirty']
 C.update(status='active',http=checks,servicesUnchanged=True)
except Exception:
 temp=BASE/('.viewer-rollback-'+C['releaseId']);temp.symlink_to(C['before']['target'],target_is_directory=True);os.replace(temp,PUBLIC)
 C['status']='rolled-back';raise
finally:(target.parent/'deployment.json').write_text(json.dumps(C,indent=2))
print(json.dumps(C))
''')
    save('deployment.json',result)
elif action=='rollback':
    C=json.loads((W/'deployment.json').read_text())
    result=remote('C='+repr(C)+'\n'+r'''
lock=open(BASE/'.viewer-deployment.lock','a');fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
assert str(PUBLIC.resolve())==C['target']
old=Path(C['before']['target']);assert old.is_dir() and old.resolve().is_relative_to((BASE/'releases').resolve())
temp=BASE/('.viewer-rollback-'+C['releaseId']);temp.symlink_to(old,target_is_directory=True);os.replace(temp,PUBLIC)
print(json.dumps({'status':'rolled-back','target':str(PUBLIC.resolve())}))
''');save('rollback.json',result)
else:raise ValueError(action)
print(json.dumps(result,indent=2))
