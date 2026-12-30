# Optional real-browser gate. Run npm run build first; install Python Playwright and its supported Chromium.
# CHROMIUM_EXECUTABLE may specify an already available compatible binary.
# All credentials and SQLite files are freshly generated locally; no external calls.
import json, os, subprocess, time, urllib.request, urllib.error, tempfile, secrets, socket, sqlite3
from pathlib import Path
from playwright.sync_api import sync_playwright
root=Path(__file__).resolve().parents[1]
os.chdir(root)
work=tempfile.TemporaryDirectory(prefix='ah-approval-mobile-')
here=Path(work.name)
with socket.socket() as sock:
 sock.bind(('127.0.0.1',0)); port=sock.getsockname()[1]
base=f'http://127.0.0.1:{port}'
password=secrets.token_urlsafe(30)
url=base+'/command-center/approvals'
environ={'PATH':os.environ['PATH'],'HOME':'/tmp','NODE_ENV':'production','PORT':str(port),'HOSTNAME':'127.0.0.1','ENTERPRISE_STORE_TYPE':'sqlite','ENTERPRISE_SQLITE_PATH':str(here/'enterprise.sqlite'),'CANONICAL_STORE_TYPE':'sqlite','CANONICAL_SQLITE_PATH':str(here/'canonical.sqlite'),'OPS_PORTAL_USER':'mobile-fixture','OPS_PORTAL_PASSWORD':password,'AHFOS_INTERNAL_API_KEY':secrets.token_urlsafe(30),'NEXT_TELEMETRY_DISABLED':'1'}
subprocess.run(['node','--experimental-strip-types','--import','./tests/register-next-alias.mjs','tests/approval-mobile-fixture.mjs'],env=environ,check=True)
log=open(here/'server-mobile.log','w')
server=subprocess.Popen(['node','node_modules/next/dist/bin/next','start','-H','127.0.0.1','-p',str(port)],env=environ,stdout=log,stderr=subprocess.STDOUT)
result={'scope':'local production build / synthetic SQLite / mobile Chromium emulation','checks':[]}
try:
 for i in range(60):
  try: urllib.request.urlopen(url,timeout=1)
  except urllib.error.HTTPError as e:
   if e.code==401: break
  except Exception: time.sleep(.25)
 else: raise RuntimeError('local server unavailable')
 result['checks'].append('unauthenticated 401')
 with sync_playwright() as p:
  browser=p.chromium.launch(executable_path=os.getenv('CHROMIUM_EXECUTABLE') or None,headless=True,args=['--no-sandbox','--disable-setuid-sandbox'])
  result['chromium']=browser.version
  def context(width):
   c=browser.new_context(viewport={'width':width,'height':800},is_mobile=True,has_touch=True,device_scale_factor=2,http_credentials={'username':'mobile-fixture','password':password},service_workers='block')
   c.route('**/*',lambda r: r.continue_() if r.request.url.startswith(base+'/') else r.abort())
   return c
  c1,c2=context(390),context(360)
  a,b=c1.new_page(),c2.new_page()
  for pg,width in [(a,390),(b,360)]:
   resp=pg.goto(url,wait_until='networkidle'); assert resp.status==200,resp.status
   assert pg.get_by_role('heading',name='Approvals',exact=True).is_visible()
   assert pg.get_by_text('Mobile approval fixture',exact=True).is_visible()
   assert pg.get_by_text('Mobile block fixture',exact=True).is_visible()
   size=pg.evaluate('({inner:innerWidth,scroll:document.documentElement.scrollWidth})')
   assert size['scroll']<=size['inner']+1,size
   targets=pg.get_by_role('button',name='Approve record').all()
   assert len(targets)==2
   assert all(q.bounding_box()['height']>=44 for q in targets)
   result['checks'].append(f'{width}px protected approval page no horizontal overflow; 44px actions')
   if os.getenv('MOBILE_PROOF_DIR'):
    Path(os.environ['MOBILE_PROOF_DIR']).mkdir(parents=True,exist_ok=True)
    pg.screenshot(path=str(Path(os.environ['MOBILE_PROOF_DIR'])/f'approval-{width}.png'),full_page=True)
  stale=b.get_by_text('Mobile approval fixture',exact=True).locator('..').locator('..')
  approve=a.get_by_text('Mobile approval fixture',exact=True).locator('..').locator('..')
  calls=[]
  a.on('request',lambda r: calls.append(r.method) if '/api/enterprise/approvals' in r.url else None)
  approve.get_by_role('button',name='Approve record').click()
  assert approve.get_by_role('button',name='Confirm approval').is_visible()
  assert calls==[]
  approve.get_by_role('button',name='Cancel').click()
  assert calls==[]
  approve.get_by_role('button',name='Approve record').click()
  with a.expect_response(lambda r:'/api/enterprise/approvals' in r.url and r.request.method=='POST' and r.status!=401,timeout=12000) as rr:
   approve.get_by_role('button',name='Confirm approval').click()
  assert rr.value.status==200,rr.value.status
  approve.get_by_text('Recorded as approved. No external action executed.').wait_for()
  assert 1<=calls.count('POST')<=2,calls
  result['checks'].append('390px two taps / cancel no write / exactly one approved POST and truthful receipt')
  stale.get_by_role('button',name='Block record').click()
  with b.expect_response(lambda r:'/api/enterprise/approvals' in r.url and r.request.method=='POST' and r.status!=401,timeout=12000) as rr2:
   stale.get_by_role('button',name='Confirm block').click()
  assert rr2.value.status==409,rr2.value.status
  stale.get_by_text('Decision not confirmed.',exact=False).wait_for()
  result['checks'].append('360px second session stale conflicting decision rejected 409')
  b.reload(wait_until='networkidle')
  assert not b.get_by_text('Mobile approval fixture',exact=True).is_visible()
  block=b.get_by_text('Mobile block fixture',exact=True).locator('..').locator('..')
  block.get_by_role('button',name='Block record').click()
  with b.expect_response(lambda r:'/api/enterprise/approvals' in r.url and r.request.method=='POST' and r.status!=401,timeout=12000) as rr3:
   block.get_by_role('button',name='Confirm block').click()
  assert rr3.value.status==200,rr3.value.status
  block.get_by_text('Recorded as blocked. No external action executed.').wait_for()
  result['checks'].append('360px confirmed block recorded')
  a.reload(wait_until='networkidle')
  assert not a.get_by_text('Mobile approval fixture',exact=True).is_visible()
  assert not a.get_by_text('Mobile block fixture',exact=True).is_visible()
  a.get_by_role('link',name='Older records').click()
  a.get_by_text('Uncertain service fixture',exact=True).wait_for()
  assert a.get_by_text('Review ID: m330-review · No technician dispatched',exact=True).is_visible()
  assert a.get_by_role('button',name='Approve record').count()==0
  assert a.get_by_role('button',name='Block record').count()==0
  if os.getenv('MOBILE_PROOF_DIR'):
   a.screenshot(path=str(Path(os.environ['MOBILE_PROOF_DIR'])/'service-review-390.png'),full_page=True)
  result['checks'].append('two-session refresh converged; old uncertain service review accessible, no approval or dispatch button')
  browser.close()
 with sqlite3.connect(f'file:{here}/enterprise.sqlite?mode=ro',uri=True) as db:
  assert db.execute('pragma integrity_check').fetchone()[0]=='ok'
  assert db.execute('select itemId,status from enterprise_queue order by itemId').fetchall()==[('m330-approve','approved'),('m330-block','blocked')]
  events=db.execute('select agentId,operation,payload from enterprise_events').fetchall()
  assert len(events)==2 and all(row[0]=='ops_portal_operator:mobile-fixture' and row[1]=='approval_decision' and json.loads(row[2])['actor']==row[0] for row in events)
 result['checks'].append('durable sqlite integrity and exactly two truthful terminal audit events')
 result['passed']=True
finally:
 server.terminate(); server.wait(timeout=10); log.close()
 if os.getenv('MOBILE_PROOF_DIR'):
  (Path(os.environ['MOBILE_PROOF_DIR'])/'mobile-result.json').write_text(json.dumps(result,indent=2))
 work.cleanup()
 print(json.dumps(result,indent=2))
