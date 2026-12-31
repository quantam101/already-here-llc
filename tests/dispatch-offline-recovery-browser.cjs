// Isolated production build; all dispatch POSTs mocked, all external requests blocked.
// Run with NODE_PATH pointing at Playwright and AH_TEST_ORIGIN=http://127.0.0.1:port.
// eslint-disable-next-line @typescript-eslint/no-require-imports -- standalone CommonJS browser harness
const assert = require('node:assert/strict');
// eslint-disable-next-line @typescript-eslint/no-require-imports -- resolve externally installed Playwright via NODE_PATH
const { chromium } = require('playwright');
const origin=process.env.AH_TEST_ORIGIN||'http://127.0.0.1:3298';
assert.match(origin,/^http:\/\/127\.0\.0\.1:[0-9]+$/);
const QUEUE='already_here_dispatch_offline_queue_v1';
const posted=[];
let failNext=true;
let rateTest=null;
function bodyField(s,name){return new RegExp('name="'+name+'"\\r\\n\\r\\n([^\\r\\n]*)').exec(s)?.[1]}
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||'/usr/bin/chromium',args:['--no-sandbox']});
 try{
  const context=await browser.newContext({viewport:{width:390,height:844},serviceWorkers:'block'});
  await context.route('**/*',async route=>{
   const req=route.request(),url=new URL(req.url());
   if(url.origin!==origin)return route.abort();
   if(url.pathname==='/api/dispatch'&&req.method()==='POST'){
    const data=req.postDataBuffer()?.toString()||'',key=bodyField(data,'idempotencyKey');
    assert.ok(key,'idempotency key present');
    const at=Date.now();
    let rateLimited=false;
    if(rateTest){
      if(rateTest.resetAt<=at){rateTest.resetAt=at+2000;rateTest.count=0;}
      rateTest.count+=1;rateLimited=rateTest.count>5;
    }
    posted.push({key,data,at,status:rateLimited?429:200});
    if(rateLimited)return route.fulfill({status:429,headers:{'Retry-After':'2'},contentType:'application/json',body:'{"message":"Too many submissions"}'});
    if(failNext){failNext=false;return route.fulfill({status:503,contentType:'application/json',body:'{"ok":false}'});}
    return route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({ok:true,dispatchId:'AH-'+key,delivery:'resend'})});
   }
   if(url.pathname.startsWith('/api/')&&req.method()!=='GET')return route.abort();
   return route.continue();
  });
  const p=await context.newPage();await p.goto(origin+'/dispatch');await p.getByRole('button',{name:'Send request'}).waitFor();
  await p.locator('[name=fullName]').fill('Test Applicant');
  await p.locator('[name=company]').fill('Synthetic Co');
  await p.locator('[name=email]').fill('test@example.invalid');
  await p.locator('[name=siteCity]').fill('Phoenix');
  await p.locator('[name=serviceType]').selectOption({index:1});
  await p.locator('[name=message]').fill('Synthetic scope only.');
  await p.getByText('Add optional scheduling, ticket reference or attachment').click();
  await p.locator('[name=attachment]').setInputFiles({name:'scope.pdf',mimeType:'application/pdf',buffer:Buffer.from('%PDF-1.4 synthetic original')});
  await context.setOffline(true);
  await p.getByRole('button',{name:'Send request'}).click();
  await p.getByText('This request includes an attachment and was NOT saved', {exact:false}).waitFor();
  assert.equal(posted.length,0);
  assert.equal(await p.locator('[name=attachment]').evaluate(e=>e.files[0].name),'scope.pdf');
  assert.deepEqual(await p.evaluate(key=>JSON.parse(localStorage.getItem(key)||'[]'),QUEUE),[]);
  await context.setOffline(false);
  // Explicit send only; reconnect must not trigger a text-only replay.
  await p.getByRole('button',{name:'Send request'}).click();
  await p.getByText('This request includes an attachment and was NOT saved',{exact:false}).waitFor();
  assert.equal(posted.length,1);
  assert.match(posted[0].data,/scope\.pdf/);assert.match(posted[0].data,/%PDF-1\.4 synthetic original/);
  assert.equal(await p.locator('[name=attachment]').evaluate(e=>e.files[0].name),'scope.pdf');
  await p.getByRole('button',{name:'Send request'}).click();await p.waitForURL('**/thank-you');
  assert.equal(posted.length,2);assert.equal(posted[0].key,posted[1].key);assert.match(posted[1].data,/%PDF-1\.4 synthetic original/);
  // Seed 49 dead text intents plus one unsafe legacy attachment at capacity.
  const keys=Array.from({length:49},(_,i)=>'A'.repeat(24)+String(i).padStart(2,'0'));
  const base={createdAt:'2026-01-01T00:00:00Z',updatedAt:'2026-01-01T00:00:00Z',attempts:6,maxAttempts:6,status:'dead',endpoint:'/api/dispatch',fileNotice:null,nextAttemptAt:null,lastError:'No response'};
  let rows=keys.map((key,i)=>({...base,id:'dead-'+i,fields:{idempotencyKey:key,message:'Test dead '+i}}));
  rows.push({...base,id:'legacy-attachment',status:'queued',fileNotice:'Attachment lost.pdf was not stored offline.',fields:{idempotencyKey:'L'.repeat(26),message:'Legacy attachment'}});
  await p.evaluate(({key,rows})=>localStorage.setItem(key,JSON.stringify(rows)),{key:QUEUE,rows});
  await p.goto(origin+'/dispatch');await p.getByText('49 saved dispatch request(s) exhausted',{exact:false}).waitFor();
  await p.getByText('Earlier browser versions saved these requests without their attachment files.',{exact:false}).waitFor();
  const p2=await context.newPage();await p2.goto(origin+'/dispatch');
  await p2.getByText('49 saved dispatch request(s) exhausted',{exact:false}).waitFor();
  assert.equal(posted.length,2,'automatic replay sent no dead or unsafe records');
  await p.getByRole('button',{name:'Retry exhausted dispatches now'}).click();
  await p.getByRole('button',{name:'Retry exhausted dispatches now'}).waitFor({state:'hidden'});
  await p2.getByRole('button',{name:'Retry exhausted dispatches now'}).waitFor({state:'hidden'});
  await p.waitForFunction(key=>JSON.parse(localStorage.getItem(key)||'[]').length===1,QUEUE,{timeout:30000});
  assert.equal(posted.length,51);assert.deepEqual(posted.slice(2).map(x=>x.key),keys);
  const remaining=await p.evaluate(key=>JSON.parse(localStorage.getItem(key)||'[]'),QUEUE);
  assert.deepEqual(remaining,[rows.at(-1)]);
  assert.equal(await p.getByText('Earlier browser versions saved these requests without their attachment files.',{exact:false}).isVisible(),true);
  // Simulate the real five-per-window limit. Keep one form open throughout,
  // and reload the other tab: persisted cooldown must survive reload and the
  // overdue work must resume without reconnect or another button click.
  rateTest={count:0,resetAt:0};
  const bulkKeys=Array.from({length:8},(_,i)=>'B'.repeat(25)+i);
  const bulkRows=bulkKeys.map((key,i)=>({...base,id:'rate-'+i,fields:{idempotencyKey:key,message:'Test rate limit '+i}}));
  await p.evaluate(({key,rows})=>localStorage.setItem(key,JSON.stringify(rows)),{key:QUEUE,rows:bulkRows});
  await p.goto(origin+'/dispatch');
  await p.getByText('8 saved dispatch request(s) exhausted',{exact:false}).waitFor();
  const rateStart=posted.length;
  await p.getByRole('button',{name:'Retry exhausted dispatches now'}).click();
  await p.waitForFunction(key=>JSON.parse(localStorage.getItem(key)||'[]').length===3 && Number(localStorage.getItem(key+'-rate-limit-until'))>Date.now(),QUEUE);
  const firstWindow=posted.slice(rateStart);
  assert.deepEqual(firstWindow.map(x=>x.status),[200,200,200,200,200,429]);
  const paused=await p.evaluate(key=>JSON.parse(localStorage.getItem(key)||'[]'),QUEUE);
  assert.deepEqual(paused.map(r=>r.fields.idempotencyKey),bulkKeys.slice(5));
  assert.ok(paused.every(r=>r.status==='queued'&&r.attempts===0));
  await p2.reload();
  await p.waitForFunction(key=>JSON.parse(localStorage.getItem(key)||'[]').length===0,QUEUE,{timeout:15000});
  const allRatePosts=posted.slice(rateStart),accepted=allRatePosts.filter(x=>x.status===200);
  assert.deepEqual(accepted.map(x=>x.key),bulkKeys);
  assert.equal(allRatePosts.filter(x=>x.status===429).length,1);
  assert.ok(allRatePosts[6].at-allRatePosts[5].at>=1800,'retry waited for server cooldown');
  console.log(JSON.stringify({attachment:{offlinePosts:0,onlineAttempts:2,sameKey:true,fileBytesPreserved:true},explicitTwoTabRetry:{textRecovered:49,legacyBlocked:1,duplicatePosts:0},rateLimitedRecovery:{uniqueConfirmed:accepted.length,rateLimitedPosts:1,automaticAfterCooldown:true,reloadedSecondTab:true}}));
  await context.close();
 }finally{await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1});
