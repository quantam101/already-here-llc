from playwright.sync_api import sync_playwright
from pathlib import Path
import json,os
repo=Path(__file__).resolve().parents[1]
root=repo/'public/templates/field-operations'
import tempfile
out=Path(tempfile.mkdtemp(prefix='ah-field-ops-qc-'))
names=['work-order-template','technician-intake-template','asset-register-template','closeout-checklist','quote-to-cash-checklist']
with sync_playwright() as p:
 b=p.chromium.launch(executable_path=os.environ.get('CHROMIUM_BIN') or None,args=['--no-sandbox'])
 for width in (360,390,1366):
  for n in names:
   ctx=b.new_context(viewport={'width':width,'height':900},accept_downloads=True)
   page=ctx.new_page();errs=[];reqs=[]
   page.on('pageerror',lambda x:errs.append(str(x)))
   page.on('request',lambda r:reqs.append(r.url))
   page.goto((root/(n+'.html')).as_uri());assert page.locator('h1').is_visible()
   assert page.locator('#brand-title').inner_text()=='Already Here LLC'
   assert page.evaluate('document.documentElement.scrollWidth <= innerWidth'),(n,width)
   assert page.locator('#brand-logo').evaluate('el=>el.complete && el.naturalWidth>0')
   page.get_by_text('Customize logo, company information & theme',exact=True).click()
   page.locator('#brand_name').fill('Example Client Systems')
   page.locator('#brand_email').fill('dispatch@example.test')
   assert page.locator('#brand-title').inner_text()=='Example Client Systems'
   assert 'dispatch@example.test' in page.locator('#brand-contact').inner_text()
   assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
   # Preset plus custom light primary and accent must survive and remain legible.
   page.locator('#theme').select_option('forest')
   assert page.locator('#brand_color').input_value()=='#173f37'
   page.locator('#brand_color').fill('#eff0f3')
   page.locator('#accent_color').fill('#ffe999')
   assert page.locator('#theme').input_value()=='custom'
   assert page.locator('.masthead').evaluate('el=>getComputedStyle(el).backgroundColor')=='rgb(239, 240, 243)'
   assert page.locator('.masthead').evaluate('el=>getComputedStyle(el).color')=='rgb(0, 0, 0)'
   # Replace raster logo from real existing image; preserve data URL offline.
   page.locator('#logo-file').set_input_files(str(repo/'public/logo.png'))
   page.get_by_text("Logo updated locally.",exact=True).wait_for()
   data=page.locator('#brand-logo').get_attribute('src'); assert data.startswith('data:image/png;base64,')
   text_fields=page.locator('.section input[type=text]')
   if text_fields.count(): text_fields.first.fill('REF-TEST-123 <script>window.bad=1</script>')
   ta=page.locator('.section textarea');ta.first.fill('Notes with <html> & newline\nSecond line')
   checks=page.locator('input[type=checkbox]');
   if checks.count():
    checks.first.check();assert '1 of ' in page.locator('#progress-label').inner_text()
   if width==390 and n=='quote-to-cash-checklist':
    page.locator('summary').click();page.screenshot(path=str(out/'quote-mobile.png'),full_page=True)
    page.emulate_media(media='print');page.evaluate("window.dispatchEvent(new Event('beforeprint'))")
    page.pdf(path=str(out/'quote-print.pdf'),format='Letter',print_background=True);page.emulate_media(media='screen')
   # A printed value that is subsequently redacted must not survive as hidden HTML.
   ta.first.fill('PRIVATE_PRINT_SENTINEL_7436')
   page.evaluate("window.dispatchEvent(new Event('beforeprint'))")
   ta.first.fill('Notes with <html> & newline\nSecond line')
   with page.expect_download() as ev:page.locator('#save').click()
   download=ev.value;dest=out/f'{n}-{width}.html';download.save_as(str(dest))
   assert 'PRIVATE_PRINT_SENTINEL_7436' not in dest.read_text()
   offline=ctx.new_page();offline.on('pageerror',lambda x:errs.append(str(x)));offline.goto(dest.as_uri())
   assert offline.locator('#brand-title').inner_text()=='Example Client Systems'
   assert offline.locator('#brand-logo').get_attribute('src')==data
   assert offline.locator('#brand_color').input_value()=='#eff0f3'
   assert offline.locator('#accent_color').input_value()=='#ffe999'
   assert offline.locator('#theme').input_value()=='custom'
   assert offline.locator('.masthead').evaluate('el=>getComputedStyle(el).backgroundColor')=='rgb(239, 240, 243)'
   assert offline.locator('.section textarea').first.input_value()=='Notes with <html> & newline\nSecond line'
   if text_fields.count():assert 'REF-TEST-123 <script>' in offline.locator('.section input[type=text]').first.input_value()
   if checks.count():assert offline.locator('input[type=checkbox]').first.is_checked()
   assert offline.evaluate("typeof window.bad==='undefined'")
   assert not errs,(n,width,errs)
   assert all(x.startswith('file:') or x.startswith('data:') or x.startswith('blob:') for x in reqs),reqs
   ctx.close()
   print('PASS',n,width)
 b.close()
print('All browser outputs:',out)
