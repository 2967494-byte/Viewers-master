from pathlib import Path
import json, subprocess, hashlib, shutil, time
root=Path('/root/patient_accounting_system')
assert not subprocess.check_output(['git','status','--porcelain','--untracked-files=no'],cwd=root,text=True).strip()
backup=Path('/root/viewer-cpu-diagnostics-backup-'+str(int(time.time())));backup.mkdir()
files=['app/utils/viewer_diagnostics.py','app/blueprints/viewer_telemetry.py','app/static/js/viewer_open_statistics.js']
for name in files:
 target=backup/name;target.parent.mkdir(parents=True,exist_ok=True);shutil.copy2(root/name,target)
p=root/files[0];s=p.read_text();s=s.replace("set(d) != KEYS", "set(d) not in (KEYS, KEYS | {'cpu'})")
s=s.replace("    if not isinstance(d['level'], str)", "    if 'cpu' in d and not validate_cpu_preparation(d['cpu']):\n        return False\n    if not isinstance(d['level'], str)")
s+="""

CPU_PHASES={'geometry','fetch','decode','copy','transfer','cleanup','ready','error','cancelled','closed'}
CPU_STATES={'preparing','ready','error','cancelled','closed'}
CPU_TIMINGS={'pipelineWaitMs','fetchMs','decoderWaitMs','decodeMs','copyMs','transferMs','cleanupMs','yieldMs'}
CPU_NUMBERS={'elapsedMs','loaded','total','frame','lastCompletedFrame','sourceBytes','temporaryBytes','temporaryPeakBytes','inFlight','peakInFlight','lookahead','budgetMiB','fetchedBytes','decoded','failures'}
CPU_RUNTIME={'requested','calculated','published','renderEvents','inFlight','queued','workerMs','requestAgeMs','heapUsedBytes','heapLimitBytes'}

def validate_cpu_preparation(c):
    keys=CPU_NUMBERS|{'version','state','phase','errorCode','timings','recent','runtime'}
    if not isinstance(c,dict) or set(c)!=keys or type(c['version']) is not int or c['version']!=1:return False
    if not isinstance(c['state'],str) or c['state'] not in CPU_STATES:return False
    if not isinstance(c['phase'],str) or c['phase'] not in CPU_PHASES:return False
    if not isinstance(c['errorCode'],str) or c['errorCode'] not in {'none','abort','memory','fetch','decode','worker','other'}:return False
    if not all(_integer(c[k]) for k in CPU_NUMBERS):return False
    if c['loaded']>c['total'] or not 1<=c['lookahead']<=8 or c['peakInFlight']>8 or c['inFlight']>8:return False
    if c['temporaryBytes']>c['temporaryPeakBytes'] or not _counters(c['timings'],CPU_TIMINGS):return False
    if not isinstance(c['recent'],list) or len(c['recent'])>16:return False
    for e in c['recent']:
        if not isinstance(e,dict) or set(e)!={'atMs','phase','frame','bytes','durationMs'}:return False
        if not isinstance(e['phase'],str) or e['phase'] not in CPU_PHASES:return False
        if not all(_integer(e[k]) for k in ('atMs','frame','bytes','durationMs')):return False
    r=c['runtime']
    if r is not None and (not isinstance(r,dict) or not set(r)<=CPU_RUNTIME or not all(_integer(v) for v in r.values())):return False
    return True
"""
p.write_text(s)
p=root/files[1];s=p.read_text().replace('diagnosticsVersion=1)','diagnosticsVersion=1, cpuDiagnosticsVersion=1)');p.write_text(s)
p=root/files[2];s=p.read_text()
anchor="        if (render.longTasks != null)"
assert anchor in s
s=s.replace(anchor,"""        if(d.cpu){const c=d.cpu,t=c.timings||{};
            rows.push(['Подготовка CPU',`${c.loaded} / ${c.total} · ${c.state} · ${seconds(c.elapsedMs)}`],
                ['Этап / последний подготовленный срез',`${c.phase} / ${c.lastCompletedFrame}`],
                ['Данные CPU / пик временного кадра',`${mib(c.sourceBytes)} / ${mib(c.temporaryPeakBytes)}`],
                ['Кадров в очереди / пик',`${c.inFlight} / ${c.peakInFlight}`],
                ['Получение / очередь декодера / декодирование',`${seconds(t.fetchMs)} / ${seconds(t.decoderWaitMs)} / ${seconds(t.decodeMs)}`],
                ['Копирование / передача / очистка',`${seconds(t.copyMs)} / ${seconds(t.transferMs)} / ${seconds(t.cleanupMs)}`],
                ['Измерение этапов','Суммарные интервалы; параллельные операции могут перекрываться'],
                ['Сбои CPU',`${c.failures} · ${c.errorCode}`]);
        }
"""+anchor)
p.write_text(s)
try:
    result=subprocess.run([str(root/'venv/bin/python'),'-m','unittest','tests.test_viewer_telemetry'],cwd=root,capture_output=True,text=True,timeout=180)
    if result.returncode:raise RuntimeError(result.stdout[-3000:]+result.stderr[-5000:])
    subprocess.run(['git','diff','--check'],cwd=root,check=True,capture_output=True)
    subprocess.run(['git','add','--',*files],cwd=root,check=True,capture_output=True)
    subprocess.run(['git','commit','-m','Add bounded optional CPU preparation diagnostics'],cwd=root,check=True,capture_output=True)
    subprocess.run(['systemctl','restart','patient_accounting'],check=True,capture_output=True,timeout=60)
    print(json.dumps({'backup':str(backup),'files':files,'tests':result.stderr[-1000:],'commit':subprocess.check_output(['git','rev-parse','HEAD'],cwd=root,text=True).strip()}))
except Exception:
    for name in files:shutil.copy2(backup/name,root/name)
    raise

