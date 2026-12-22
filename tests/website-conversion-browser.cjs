// Run against a local production build only; intercept all dispatch/network traffic.
// eslint-disable-next-line @typescript-eslint/no-require-imports -- standalone CommonJS browser harness
const assert = require('node:assert/strict');
// eslint-disable-next-line @typescript-eslint/no-require-imports -- resolve externally installed Playwright via NODE_PATH
const { chromium } = require('playwright');
const origin = process.env.AH_TEST_ORIGIN || 'http://127.0.0.1:3297';
assert.match(origin, /^http:\/\/(127\.0\.0\.1|localhost):[0-9]+$/);
(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium', args: ['--no-sandbox'] });
  try {
    for (const width of [1366, 390, 360]) {
      const context = await browser.newContext({ viewport: { width, height: 900 }, serviceWorkers: 'block' });
      let submissions = [];
      await context.route('**/*', async route => {
        const req = route.request();
        const url = new URL(req.url());
        if (url.origin !== origin) return route.abort();
        if (url.pathname === '/api/dispatch' && req.method() === 'POST') {
          submissions.push(req.postData());
          const key = /name="idempotencyKey"\r\n\r\n([^\r\n]*)/.exec(req.postData()||'')?.[1];
          assert.ok(key, 'matching request idempotency key');
          return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, dispatchId: 'AH-'+key, message: 'Mock accepted' }) });
        }
        if (url.pathname.startsWith('/api/') && req.method() !== 'GET') return route.abort();
        return route.continue();
      });
      const page = await context.newPage();
      await page.goto(origin);
      await page.getByRole('heading', {name:'IT support that keeps your business running.'}).waitFor();
      assert.equal(await page.locator('main').evaluate(e => e.scrollWidth <= innerWidth), true, 'Home viewport overflow');
      assert.equal(await page.locator('a[href="/partner-with-us"]').filter({hasText:'Explore MSP partnerships'}).count(),1);
      assert.equal(await page.locator('a[href="/technician-network"]').filter({hasText:'Join the technician network'}).count(),1);
      const img=page.getByAltText('Representative server infrastructure environment');
      await img.waitFor(); await page.waitForFunction(()=>document.querySelector('img[alt="Representative server infrastructure environment"]').naturalWidth>0);
      if (width < 768) {
        assert.equal(await page.getByTestId('mobile-quick-actions').isVisible(), true);
        await page.getByRole('button',{name:'Menu',exact:true}).click();
        assert.equal(await page.getByRole('link',{name:'MSPs & Integrators',exact:true}).isVisible(),true);
        await page.getByRole('button',{name:'Close menu',exact:true}).click();
      } else {
        assert.equal(await page.getByTestId('mobile-quick-actions').isVisible(),false);
        const menu=page.getByRole('button',{name:'Who We Serve',exact:true});
        await menu.focus(); await menu.press('Enter');
        assert.equal(await page.getByRole('link',{name:'MSPs & Integrators',exact:true}).isVisible(),true);
        await menu.press('Escape');
      }
      await page.locator('main').getByRole('link',{name:'Request a Quote',exact:true}).first().click();
      await page.getByRole('heading',{name:'Request a quote or IT support.'}).waitFor();
      assert.equal(await page.getByTestId('mobile-quick-actions').count(),0);
      assert.equal(await page.locator('main').evaluate(e => e.scrollWidth <= innerWidth), true, 'Intake viewport overflow');
      assert.equal(await page.locator('input[name=siteZip]').isVisible(),false);
      await page.getByRole('button',{name:'Send request',exact:true}).click();
      await page.getByText('Complete all required dispatch fields before submitting.').waitFor();
      assert.equal(submissions.length,0);
      await page.locator('[name=fullName]').fill('Isolated Example Test');
      await page.locator('[name=company]').fill('Isolated Test Company');
      await page.locator('[name=email]').fill('test@example.invalid');
      await page.locator('[name=siteCity]').fill('Phoenix');
      await page.locator('[name=serviceType]').selectOption({label:'Remote support / administration'});
      await page.locator('[name=requestedWindow]').fill('Keep my chosen timing');
      await page.locator('[name=message]').fill('Synthetic test only; do not dispatch.');
      await page.getByText('Add optional scheduling, ticket reference or attachment').click();
      await page.locator('[name=siteZip]').fill('85007');
      await page.locator('[name=ticketNumber]').fill('MOCK-123');
      await page.locator('[name=attachment]').setInputFiles({name:'test.pdf',mimeType:'application/pdf',buffer:Buffer.from('%PDF-1.4 synthetic test')});
      await page.getByText('Add optional scheduling, ticket reference or attachment').click();
      await page.locator('main').getByRole('link',{name:'Same-Day Onsite Support',exact:true}).last().click();
      await page.waitForURL('**/dispatch?intent=same-day#request-form');
      await page.getByText('Same-day onsite request: $175/hr, $350 minimum, subject to availability and written confirmation. Edit timing below.',{exact:true}).waitFor();
      assert.equal(await page.locator('[name=fullName]').inputValue(),'Isolated Example Test');
      assert.equal(await page.locator('[name=serviceType]').inputValue(),'Remote support / administration');
      assert.equal(await page.locator('[name=requestedWindow]').inputValue(),'Keep my chosen timing');
      assert.equal(await page.locator('[name=message]').inputValue(),'Synthetic test only; do not dispatch.');
      assert.equal(await page.locator('[name=attachment]').evaluate(e=>e.files[0]?.name),'test.pdf');
      await page.getByRole('button',{name:'Send request',exact:true}).click();
      await page.waitForURL('**/thank-you');
      assert.equal(submissions.length,1);
      for(const value of ['MOCK-123','85007','test.pdf','Synthetic test only','name="idempotencyKey"']) assert.ok(submissions[0].includes(value),value);
      await page.goto(origin+'/dispatch');
      await page.locator('[name=fullName]').fill('Preserved untouched default test');
      await page.locator('main').getByRole('link',{name:'Same-Day Onsite Support',exact:true}).last().click();
      await page.waitForURL('**/dispatch?intent=same-day#request-form');
      await page.waitForFunction(()=>document.querySelector('[name=requestedWindow]').value==='Same-day onsite requested');
      assert.equal(await page.locator('[name=fullName]').inputValue(),'Preserved untouched default test');
      assert.equal(await page.locator('[name=serviceType]').inputValue(),'Onsite smart hands / break-fix');
      await page.goto(origin);
      await page.getByRole('link',{name:'Need a technician today?',exact:true}).click();
      await page.waitForURL('**/dispatch?intent=same-day#request-form');
      await page.getByLabel('Requested timing / urgency (optional)').waitFor();
      assert.equal(await page.locator('[name=serviceType]').inputValue(),'Onsite smart hands / break-fix');
      assert.equal(await page.locator('[name=requestedWindow]').inputValue(),'Same-day onsite requested');
      await page.waitForFunction(()=>{const y=document.querySelector('#request-form').getBoundingClientRect().top;return y>=80&&y<160;});
      await page.locator('[name=requestedWindow]').fill('Same-day preferred; after 2pm');
      await page.locator('[name=fullName]').fill('Isolated urgent test');
      await page.locator('[name=company]').fill('Isolated Test Company');
      await page.locator('[name=email]').fill('urgent@example.invalid');
      await page.locator('[name=siteCity]').fill('Phoenix');
      await page.locator('[name=message]').fill('Synthetic urgent request; do not dispatch.');
      await page.getByRole('button',{name:'Send request',exact:true}).click();
      await page.waitForURL('**/thank-you');assert.equal(submissions.length,2);
      assert.ok(submissions[1].includes('Same-day preferred; after 2pm'));
      await context.close();
      console.log('PASS isolated homepage, menu and dispatch journey',width);
    }
  } finally { await browser.close(); }
})().catch(e=>{console.error(e);process.exit(1)});
