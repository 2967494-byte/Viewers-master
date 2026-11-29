import json,subprocess,pathlib
p=pathlib.Path('tmp/web-dual-release-20261122')
fixture=json.loads((p/'cloud-smoke.json').read_text())['results'][0]['stats']['preparation']
code="""import importlib.util,json,copy
spec=importlib.util.spec_from_file_location('diagnostics','/root/patient_accounting_system/app/utils/viewer_diagnostics.py');m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m)
c=json.loads(%r)
assert m.validate_cpu_preparation(c)
checks=1
c6=copy.deepcopy(c);c6['lookahead']=6;c6['peakInFlight']=6;c6['inFlight']=6;assert m.validate_cpu_preparation(c6);checks+=1
for field,value in [('lookahead',9),('peakInFlight',9),('inFlight',9),('errorCode','https://secret'),('recent',[{}]*17),('loaded',c['total']+1),('runtime',{'url':'secret'})]:
 d=copy.deepcopy(c);d[field]=value;assert not m.validate_cpu_preparation(d),field;checks+=1
print(json.dumps({'pass':True,'checks':checks}))
""" % json.dumps(fixture)
r=subprocess.run(['ssh','-o','BatchMode=yes','root@158.160.140.203','python3','-'],input=code,text=True,capture_output=True,timeout=60)
(p/'server-cpu-contract.json').write_text(r.stdout,encoding='utf-8');print(r.stdout);print(r.stderr);raise SystemExit(r.returncode)
