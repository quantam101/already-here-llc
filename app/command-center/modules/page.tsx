import Link from 'next/link';
import { getFleetSummary, verifyAgentFleet } from '@/lib/agent-fleet';

export const dynamic = 'force-dynamic';

export default function Page() {
  const summary = getFleetSummary();
  const verification = verifyAgentFleet();

  return (
    <main className="shell">
      <Link className="badge" href="/command-center">Command Center</Link>
      <h1>Modules</h1>
      <p className="muted">Registered agent fleet modules and deterministic verification results from the current runtime.</p>
      <section className="grid gap-4 md:grid-cols-4">
        <article className="card p-4"><p className="text-sm text-slate-500">Agents</p><p className="text-2xl font-semibold">{summary.agentCount}</p></article>
        <article className="card p-4"><p className="text-sm text-slate-500">Threads</p><p className="text-2xl font-semibold">{summary.threadCount}</p></article>
        <article className="card p-4"><p className="text-sm text-slate-500">Repos</p><p className="text-2xl font-semibold">{summary.repoCount}</p></article>
        <article className="card p-4"><p className="text-sm text-slate-500">Verification</p><p className="text-2xl font-semibold">{verification.ok ? 'pass' : 'fail'}</p></article>
      </section>
      <section className="card mt-6 p-5">
        <h2 className="text-lg font-semibold">Repository coverage</h2>
        <div className="mt-4 overflow-x-auto">
          <table className="w-full min-w-[720px] text-left text-sm">
            <thead><tr className="border-b border-borderBrand text-slate-500"><th className="py-2 pr-4">Repo</th><th className="py-2 pr-4">Agents</th><th className="py-2 pr-4">Threads</th><th className="py-2 pr-4">Lanes</th><th className="py-2 pr-4">High risk</th></tr></thead>
            <tbody>
              {summary.repos.map((repo) => (
                <tr key={repo.repo} className="border-b border-borderBrand/60">
                  <td className="py-2 pr-4 font-medium text-navy">{repo.repo}</td>
                  <td className="py-2 pr-4">{repo.agentCount}</td>
                  <td className="py-2 pr-4">{repo.threadCount}</td>
                  <td className="py-2 pr-4">{repo.lanes.join(', ')}</td>
                  <td className="py-2 pr-4">{repo.highRiskAgents}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
      <section className="card mt-5 p-5">
        <h2 className="text-lg font-semibold">Verification checks</h2>
        <p className="mt-2 text-sm text-slate-600">{verification.passed} passed · {verification.failed} failed · checked {verification.checkedAt}</p>
        {verification.failures.length > 0 ? (
          <ul className="mt-3 list-disc pl-5 text-sm text-amber-800">
            {verification.failures.map((failure) => <li key={failure}>{failure}</li>)}
          </ul>
        ) : <p className="mt-3 text-sm text-emerald-700">All deterministic fleet checks pass.</p>}
      </section>
    </main>
  );
}
