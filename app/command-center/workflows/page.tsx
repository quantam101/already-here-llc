import Link from 'next/link';
import { getRevenueCommandAgents, validateRevenueAgentCoverage } from '@/lib/revenue-command-agents';
import { getFleetSummary } from '@/lib/agent-fleet';

export const dynamic = 'force-dynamic';

export default function Page() {
  const agents = getRevenueCommandAgents();
  const coverage = validateRevenueAgentCoverage();
  const fleet = getFleetSummary();

  return (
    <main className="shell">
      <Link className="badge" href="/command-center">Command Center</Link>
      <h1>Workflows</h1>
      <p className="muted">Revenue Command workflow coverage and agent execution policy. External actions are blocked unless separately approved.</p>
      <section className="grid gap-4 md:grid-cols-4">
        <article className="card p-4"><p className="text-sm text-slate-500">Revenue records</p><p className="text-2xl font-semibold">{coverage.recordCount}</p></article>
        <article className="card p-4"><p className="text-sm text-slate-500">Revenue agents</p><p className="text-2xl font-semibold">{coverage.agentCount}</p></article>
        <article className="card p-4"><p className="text-sm text-slate-500">One agent/task</p><p className="text-2xl font-semibold">{coverage.oneAgentPerTask ? 'yes' : 'no'}</p></article>
        <article className="card p-4"><p className="text-sm text-slate-500">Fleet threads</p><p className="text-2xl font-semibold">{fleet.threadCount}</p></article>
      </section>
      <section className="card mt-6 p-5">
        <h2 className="text-lg font-semibold">Coverage validation</h2>
        <p className={coverage.ok ? 'mt-2 text-sm font-semibold text-emerald-700' : 'mt-2 text-sm font-semibold text-amber-700'}>{coverage.ok ? 'Coverage passes: every database-ready revenue record has exactly one local-proof agent.' : 'Coverage requires attention.'}</p>
        {coverage.missingAgentRecordIds.length + coverage.duplicateAgentRecordIds.length + coverage.duplicateOperations.length > 0 ? (
          <pre className="mt-4 overflow-x-auto rounded-xl bg-slate-950 p-4 text-xs text-white">{JSON.stringify({ missingAgentRecordIds: coverage.missingAgentRecordIds, duplicateAgentRecordIds: coverage.duplicateAgentRecordIds, duplicateOperations: coverage.duplicateOperations }, null, 2)}</pre>
        ) : null}
      </section>
      <section className="card mt-5 p-5">
        <h2 className="text-lg font-semibold">Current workflow agents</h2>
        <div className="mt-4 overflow-x-auto">
          <table className="w-full min-w-[860px] text-left text-sm">
            <thead><tr className="border-b border-borderBrand text-slate-500"><th className="py-2 pr-4">Agent</th><th className="py-2 pr-4">Lane</th><th className="py-2 pr-4">Priority</th><th className="py-2 pr-4">Scope</th><th className="py-2 pr-4">Next action</th><th className="py-2 pr-4">Handoff</th></tr></thead>
            <tbody>
              {agents.slice(0, 20).map((agent) => (
                <tr key={agent.id} className="border-b border-borderBrand/60 align-top">
                  <td className="py-2 pr-4 font-medium text-navy">{agent.name}</td>
                  <td className="py-2 pr-4">{agent.lane}</td>
                  <td className="py-2 pr-4">{agent.priority}</td>
                  <td className="py-2 pr-4">{agent.executionScope}</td>
                  <td className="py-2 pr-4">{agent.nextAction}</td>
                  <td className="py-2 pr-4">{agent.handoffTo}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </main>
  );
}
