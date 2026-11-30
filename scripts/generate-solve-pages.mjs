// Programmatic SEO page generator.
//
// Reads seo/keyword-seeds.json and regenerates the static solution pages under
// app/solve/<slug>/page.tsx. Generated files are committed so deploys never
// depend on generation. Run `npm run seo:solve` after editing seeds, template,
// or this script; CI runs `--verify` and fails if committed output drifts.
//
// Only seeds with plannerStatus "planner-verified" generate pages. Queries
// must be validated in Google Keyword Planner (free, no ads required) before
// a seed is promoted. See docs/programmatic-seo.md.

import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const repoRoot = process.cwd();
const verify = process.argv.includes('--verify');
const seeds = JSON.parse(readFileSync(join(repoRoot, 'seo/keyword-seeds.json'), 'utf8'));

const KEBAB = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const STATUSES = new Set(['candidate', 'planner-verified']);
const SITE_BASE = 'https://www.alreadyherellc.com';

function validateSeed(seed, index) {
  const errors = [];
  const label = seed.slug || `seed[${index}]`;
  if (!seed.slug || !KEBAB.test(seed.slug)) errors.push(`${label}: slug must be kebab-case`);
  if (typeof seed.query !== 'string' || seed.query.trim().length < 8) errors.push(`${label}: query missing or too short`);
  if (typeof seed.headline !== 'string' || seed.headline.length < 20) errors.push(`${label}: headline missing or too short`);
  if (typeof seed.summary !== 'string' || seed.summary.length < 80 || seed.summary.length > 200) {
    errors.push(`${label}: summary must be 80-200 chars (it becomes the meta description)`);
  }
  if (typeof seed.audience !== 'string' || seed.audience.length < 10) errors.push(`${label}: audience missing`);
  if (!Array.isArray(seed.pains) || seed.pains.length < 4) errors.push(`${label}: needs at least 4 pain points`);
  if (!Array.isArray(seed.steps) || seed.steps.length < 3) errors.push(`${label}: needs at least 3 steps`);
  for (const list of ['pains', 'steps']) {
    for (const [i, item] of (seed[list] || []).entries()) {
      if (!item.title || !item.body || item.body.length < 60) {
        errors.push(`${label}: ${list}[${i}] needs a title and a body of 60+ chars`);
      }
    }
  }
  const svc = seed.service || {};
  if (!svc.name || !svc.href?.startsWith('/') || !svc.cta || !svc.ctaHref?.startsWith('/')) {
    errors.push(`${label}: service needs name, href, cta, ctaHref (site-relative)`);
  }
  if (!STATUSES.has(seed.plannerStatus)) errors.push(`${label}: plannerStatus must be one of ${[...STATUSES].join(', ')}`);
  if (seed.plannerStatus === 'planner-verified') {
    if (!seed.plannerVerifiedBy || !/^\d{4}-\d{2}-\d{2}$/.test(seed.plannerVerifiedOn || '')) {
      errors.push(`${label}: planner-verified seeds must record plannerVerifiedBy and plannerVerifiedOn (YYYY-MM-DD)`);
    }
  }
  return errors;
}

function validateAll(list) {
  const errors = [];
  const slugs = new Set();
  list.forEach((seed, i) => {
    if (slugs.has(seed.slug)) errors.push(`${seed.slug}: duplicate slug`);
    slugs.add(seed.slug);
    errors.push(...validateSeed(seed, i));
  });
  return errors;
}

// JSX text child escaping: JSON.stringify strips the quotes, then characters
// react/no-unescaped-entities rejects become their entity form.
const esc = (s) => JSON.stringify(s).slice(1, -1)
  .replace(/\u0026/g, '&').replace(/&(?!(?:amp|apos|quot|lt|gt|#\d+);)/g, '&amp;')
  .replace(/'/g, '&apos;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
// Attribute/prop values keep full JSON string quoting.
const attr = (s) => JSON.stringify(s);
const ind = (n) => '  '.repeat(n);

function renderPainCards(seed) {
  return seed.pains.map((pain) => [
    `${ind(10)}<article className="rounded-xl border border-slate-800 bg-slate-900/70 p-5">`,
    `${ind(11)}<h2 className="text-base font-bold text-white">${esc(pain.title)}</h2>`,
    `${ind(11)}<p className="mt-2 text-sm leading-6 text-slate-300">${esc(pain.body)}</p>`,
    `${ind(10)}</article>`,
  ].join('\n')).join('\n');
}

function renderSteps(seed) {
  return seed.steps.map((step, i) => [
    `${ind(9)}<li className="flex gap-4">`,
    `${ind(10)}<span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-amber-400/30 bg-amber-400/10 text-sm font-bold text-amber-300">${i + 1}</span>`,
    `${ind(10)}<div>`,
    `${ind(11)}<h2 className="text-base font-bold text-white">${esc(step.title)}</h2>`,
    `${ind(11)}<p className="mt-1 text-sm leading-6 text-slate-300">${esc(step.body)}</p>`,
    `${ind(10)}</div>`,
    `${ind(9)}</li>`,
  ].join('\n')).join('\n');
}

function renderPage(seed) {
  const canonical = `${SITE_BASE}/solve/${seed.slug}`;
  const title = `${seed.headline.replace(/[?|.]+$/, '')} | Already Here LLC`;
  const jsonLd = {
    '@context': 'https://schema.org',
    '@type': 'WebPage',
    name: seed.headline,
    description: seed.summary,
    url: canonical,
    inLanguage: 'en-US',
    isPartOf: { '@type': 'WebSite', name: 'Already Here LLC', url: SITE_BASE },
    about: { '@type': 'Service', name: seed.service.name, provider: { '@type': 'Organization', name: 'Already Here LLC', url: SITE_BASE } },
  };
  return `// GENERATED by scripts/generate-solve-pages.mjs from seo/keyword-seeds.json (seed: ${seed.slug}).
// Do not edit by hand; edit the seed or the generator and run \`npm run seo:solve\`.
import type { Metadata } from 'next';
import Link from 'next/link';
import { defaultOgImage } from '@/lib/og';

const PAGE_URL = ${attr(canonical)};

export const metadata: Metadata = {
  title: ${attr(title)},
  description: ${attr(seed.summary)},
  alternates: { canonical: PAGE_URL },
  openGraph: {
    images: [defaultOgImage],
    title: ${attr(title)},
    description: ${attr(seed.summary)},
    url: PAGE_URL,
    siteName: 'Already Here LLC',
    type: 'website'
  }
};

const jsonLd = ${JSON.stringify(jsonLd, null, 2)};

export default function SolvePage() {
  return (
    <div className="bg-slate-950 text-slate-100">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }}
      />
      <section className="container-shell mx-auto grid max-w-6xl gap-10 py-14 lg:grid-cols-[1.1fr_0.9fr] lg:items-start lg:py-20">
        <div>
          <span className="inline-block rounded-full border border-amber-400/30 bg-amber-400/10 px-3 py-2 text-xs font-bold uppercase tracking-widest text-amber-300">
            Phoenix Valley business guide
          </span>
          <h1 className="mt-6 text-4xl font-extrabold leading-tight tracking-tight text-white sm:text-5xl">
            ${esc(seed.headline)}
          </h1>
          <p className="mt-6 max-w-2xl text-lg leading-8 text-slate-300">
            ${esc(seed.summary)}
          </p>
          <p className="mt-5 text-sm font-semibold text-amber-300">
            For ${esc(seed.audience)}.
          </p>
          <div className="mt-10 grid gap-4 sm:grid-cols-2">
${renderPainCards(seed)}
          </div>
          <h2 className="mt-12 text-2xl font-bold text-white">How to do it right</h2>
          <ol className="mt-6 space-y-6">
${renderSteps(seed)}
          </ol>
          <p className="mt-7 max-w-2xl text-sm leading-6 text-slate-400">
            This guide is educational. Requirements depend on the specific site, scope, and municipality. Review licensing and permitting with the appropriate authorities.
          </p>
        </div>
        <div className="lg:sticky lg:top-8">
          <div className="rounded-2xl border border-amber-400/30 bg-slate-900 p-6 sm:p-8">
            <h2 className="text-2xl font-bold text-white">${esc(seed.service.name)}</h2>
            <p className="mt-3 text-sm leading-6 text-slate-300">
              Already Here LLC delivers this work from Phoenix for Arizona businesses and qualified project sites.
            </p>
            <Link
              href=${attr(seed.service.ctaHref)}
              className="mt-6 inline-flex w-full items-center justify-center rounded-lg bg-amber-400 px-5 py-3 text-sm font-bold text-slate-950 transition hover:bg-amber-300"
            >
              ${esc(seed.service.cta)}
            </Link>
            <Link href=${attr(seed.service.href)} className="mt-3 block text-center text-sm font-semibold text-amber-300 underline">
              See all services
            </Link>
          </div>
          <div className="mt-5 rounded-xl border border-slate-800 bg-slate-900/60 p-5 text-sm leading-6 text-slate-300">
            <p className="font-bold text-white">Already Here LLC</p>
            <p>Phoenix-based managed IT, network infrastructure, and onsite field operations.</p>
            <p className="mt-2">Phoenix • Tempe • Mesa • Chandler • Scottsdale • Gilbert • Glendale • Peoria and surrounding Valley cities</p>
            <a className="mt-2 block text-amber-300 underline" href="tel:+16028822920">Call (602) 882-2920</a>
          </div>
        </div>
      </section>
    </div>
  );
}
`;
}

function run() {
  const errors = validateAll(seeds);
  const candidates = seeds.filter((s) => s.plannerStatus === 'candidate');
  const verified = seeds.filter((s) => plannerVerified(s));
  const solveRoot = join(repoRoot, 'app/solve');

  if (!verify) {
    if (errors.length) {
      for (const e of errors) console.error(`error: ${e}`);
      process.exit(1);
    }
    mkdirSync(solveRoot, { recursive: true });
    const expected = new Set(verified.map((s) => s.slug));
    if (existsSync(solveRoot)) {
      for (const entry of readdirSync(solveRoot, { withFileTypes: true })) {
        if (entry.isDirectory() && !expected.has(entry.name)) {
          rmSync(join(solveRoot, entry.name), { recursive: true, force: true });
          console.log(`removed stale app/solve/${entry.name}`);
        }
      }
    }
    for (const seed of verified) {
      const dir = join(solveRoot, seed.slug);
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, 'page.tsx'), renderPage(seed));
      console.log(`generated app/solve/${seed.slug}/page.tsx`);
    }
    if (candidates.length) {
      console.log(`note: ${candidates.length} candidate seed(s) skipped until verified in Keyword Planner: ${candidates.map((s) => s.slug).join(', ')}`);
    }
    return;
  }

  const failures = [...errors.map((e) => `error: ${e}`)];
  for (const seed of verified) {
    const file = join(solveRoot, seed.slug, 'page.tsx');
    if (!existsSync(file)) {
      failures.push(`app/solve/${seed.slug}/page.tsx missing; run npm run seo:solve`);
    } else if (readFileSync(file, 'utf8') !== renderPage(seed)) {
      failures.push(`app/solve/${seed.slug}/page.tsx out of sync with seed/generator; run npm run seo:solve`);
    }
  }
  if (existsSync(solveRoot)) {
    const expected = new Set(verified.map((s) => s.slug));
    for (const entry of readdirSync(solveRoot, { withFileTypes: true })) {
      if (entry.isDirectory() && !expected.has(entry.name)) {
        failures.push(`app/solve/${entry.name} has no verified seed; delete it or verify its seed`);
      }
    }
  }
  if (failures.length) {
    for (const f of failures) console.error(f);
    process.exit(1);
  }
  console.log(`solve-pages ok: ${verified.length} verified page(s) in sync, ${candidates.length} candidate(s) awaiting Keyword Planner validation`);
}

function plannerVerified(seed) {
  return seed.plannerStatus === 'planner-verified';
}

run();
