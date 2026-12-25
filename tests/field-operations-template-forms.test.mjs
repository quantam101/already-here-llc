import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const root = 'public/templates/field-operations/';
const slugs = {
  'work-order-template': 'csv',
  'technician-intake-template': 'csv',
  'asset-register-template': 'csv',
  'closeout-checklist': 'md',
  'quote-to-cash-checklist': 'md',
};
const landing = fs.readFileSync('app/field-operations-template-library/page.tsx', 'utf8');
const download = fs.readFileSync('app/thank-you/page.tsx', 'utf8');
for (const [slug, sourceType] of Object.entries(slugs)) {
  const raw = fs.readFileSync(root + slug + '.' + sourceType, 'utf8');
  const markup = fs.readFileSync(root + slug + '.html', 'utf8');
  assert.ok(landing.includes(`slug: '${slug}'`));
  assert.ok(download.includes(`slug: '${slug}'`));
  assert.ok(markup.includes('Customize logo, company information &amp; theme'));
  for (const id of ['brand_name', 'brand_email', 'brand_phone', 'brand_web', 'brand_city', 'logo-file', 'theme', 'brand_color', 'accent_color', 'save', 'print']) {
    assert.ok(markup.includes(`id="${id}"`), slug + ' missing ' + id);
  }
  assert.match(markup, /connect-src 'none'; form-action 'none'/);
  assert.match(markup, /src="data:image\/jpeg;base64,/);
  assert.ok(!markup.includes('<script src='));
  assert.ok(!markup.includes('<form action='));
  // The generator emits a known single inline script. Inspect its exact boundaries, not an HTML sanitizer.
  const start = markup.indexOf('<script>');
  const end = markup.lastIndexOf('</script>');
  assert.ok(start >= 0 && end > start);
  new vm.Script(markup.slice(start + '<script>'.length, end));
  assert.ok(markup.includes("copy.querySelectorAll('.print-value,.check-print')"));
  if (sourceType === 'csv') {
    for (const field of raw.split('\n')[0].split(',')) {
      assert.ok(markup.includes(`id="record_${field}"`), slug + ' missing original column ' + field);
    }
  } else {
    const rawCount = raw.split('\n').filter((line) => line.startsWith('- [ ] ')).length;
    assert.equal((markup.match(/id="check_\d+" type="checkbox"/g) || []).length, rawCount);
  }
}
assert.match(landing, /Open editable form/);
assert.match(download, /Open editable form/);
assert.match(download, /Stripe receipt, not this download link/);
console.log('5 branded templates, raw-source field coverage, isolation, page links and embedded script verified');

// The private operations entry points must lead to the same five public blank assets.
const workspacePage = fs.readFileSync('app/dashboard/field-operations/page.tsx', 'utf8');
for (const filename of ['work-order-template.html', 'technician-intake-template.html', 'asset-register-template.html', 'closeout-checklist.html', 'quote-to-cash-checklist.html']) {
  assert.ok(workspacePage.includes(filename), filename);
}
assert.ok(workspacePage.includes('rel="noopener noreferrer"'));
assert.ok(workspacePage.includes('referrerPolicy="no-referrer"'));
for (const route of ['app/dashboard/page.tsx', 'app/command-center/page.tsx']) {
  assert.ok(fs.readFileSync(route, 'utf8').includes('/dashboard/field-operations'));
}
