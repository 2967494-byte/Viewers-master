import subprocess, json
from pathlib import Path
code = '''import os,sys,json,io,contextlib,logging
os.chdir('/root/patient_accounting_system');sys.path.insert(0,os.getcwd());logging.disable(logging.CRITICAL)
with contextlib.redirect_stdout(io.StringIO()),contextlib.redirect_stderr(io.StringIO()):
 from app import create_app
 from app.models import User,Appointment
 from app.models.viewer_telemetry import ViewerOpenSession
 from datetime import datetime
 app=create_app()
 result=[]
 with app.app_context():
  rows=ViewerOpenSession.query.join(User,ViewerOpenSession.user_id==User.id).join(Appointment,ViewerOpenSession.appointment_id==Appointment.id).filter(User.username.ilike('delkam'),Appointment.patient_name.ilike('%Абрамов%'),ViewerOpenSession.created_at>=datetime(2026,11,25,9,30),ViewerOpenSession.created_at<=datetime(2026,11,25,10,0)).order_by(ViewerOpenSession.created_at).all()
  for r in rows:
   result.append(dict(id=r.id,createdUTC=r.created_at.isoformat(),updatedUTC=r.updated_at.isoformat(),status=r.status,error=r.error_code,browser=r.browser,renderer=r.gpu_renderer,details=r.details))
print(json.dumps(result,ensure_ascii=False))
'''
r = subprocess.run(['ssh','-o','BatchMode=yes','-o','ConnectTimeout=15','root@158.160.140.203','/root/patient_accounting_system/venv/bin/python','-'],input=code,text=True,encoding='utf-8',capture_output=True,timeout=75)
if r.returncode:
    print(r.stderr[-1500:]);raise SystemExit(r.returncode)
data=json.loads(r.stdout)
out=Path(__file__).resolve().parent.parent/'tmp/viewer-delkam-20261125.json'
out.write_text(json.dumps(data,ensure_ascii=False,indent=2),encoding='utf-8')
print(json.dumps(data,ensure_ascii=False,indent=2))
