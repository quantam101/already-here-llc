import Link from 'next/link';
import { queryCatchCorrectEvents, queryCodexEvents } from '@/lib/codex';

export const dynamic = 'force-dynamic';

function text(value: unknown): string {
  return typeof value === 'string' && value.trim() ? value : '—';
}

export default async function Page() {
  const [codexEvents, catchCorrectEvents] = await Promise.all([
    queryCodexEvents(20).catch(() => []),
    queryCatchCorrectEvents(20).catch(() => [])
  ]);

  return (
    <main className="shell">
      <Link className="badge" href="/command-center">Command Center</Link>
      <h1>Changelog</h1>
      <p className="muted">Canonical codex and catch/correct records. Empty states mean the current backing store has no records.</p>
      <section className="grid gap-4 md:grid-cols-2">
        <article className="card p-4"><p className="text-sm text-slate-500">Codex records shown</p><p className="text-2xl font-semibold">{codexEvents.length}</p></article>
        <article className="card p-4"><p className="text-sm text-slate-500">Catch/correct records shown</p><p className="text-2xl font-semibold">{catchCorrectEvents.length}</p></article>
      </section>
      <div className="mt-6 grid gap-5 lg:grid-cols-2">
        <section className="card p-5">
          <h2 className="text-lg font-semibold">Recent codex changes</h2>
          {codexEvents.length === 0 ? <p className="mt-3 text-sm text-slate-600">No codex changelog records are present.</p> : (
            <ul className="mt-4 space-y-3">
              {codexEvents.map((event) => (
                <li key={String(event.id)} className="rounded-xl border border-borderBrand p-3 text-sm">
                  <p className="font-semibold text-navy">{text(event.module)} · {text(event.change_type)}</p>
                  <p className="mt-1 text-slate-600">{text(event.description)}</p>
                  <p className="mt-1 text-xs text-slate-500">{text(event.status)} · {text(event.created_at)}</p>
                </li>
              ))}
            </ul>
          )}
        </section>
        <section className="card p-5">
          <h2 className="text-lg font-semibold">Recent catch/correct events</h2>
          {catchCorrectEvents.length === 0 ? <p className="mt-3 text-sm text-slate-600">No catch/correct records are present.</p> : (
            <ul className="mt-4 space-y-3">
              {catchCorrectEvents.map((event) => (
                <li key={String(event.id)} className="rounded-xl border border-borderBrand p-3 text-sm">
                  <p className="font-semibold text-navy">{text(event.failure_type)}</p>
                  <p className="mt-1 text-slate-600">{text(event.proposed_correction)}</p>
                  <p className="mt-1 text-xs text-slate-500">{text(event.verification_status)} · {text(event.created_at)}</p>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </main>
  );
}
