import Link from 'next/link';
import { listConnectors } from '@/lib/enterprise-connectors';

export const dynamic = 'force-dynamic';

const connectorFacts: Record<string, { mode: string; writePolicy: string; configuration: string }> = {
  local_files: {
    mode: 'Local draft/search connector rooted at data/connectors/local-files.',
    writePolicy: 'Draft writes are confined to the connector root; path escape attempts are rejected.',
    configuration: 'No external credential required.'
  },
  github_read: {
    mode: 'Public GitHub repository search/read connector.',
    writePolicy: 'Read-only; writeDraft always returns an error.',
    configuration: 'Uses the public GitHub API without a token.'
  },
  public_web_search: {
    mode: 'Declared search connector with no live provider in this runtime.',
    writePolicy: 'Read-only; writeDraft always returns an error.',
    configuration: 'Requires SERP_API_KEY, BRAVE_API_KEY, or a search proxy before live results can exist.'
  }
};

export default function Page() {
  const connectors = listConnectors();
  const searchProviderConfigured = Boolean(process.env.SERP_API_KEY || process.env.BRAVE_API_KEY || process.env.SEARCH_PROXY_URL);

  return (
    <main className="shell">
      <Link className="badge" href="/command-center">Command Center</Link>
      <h1>Connectors</h1>
      <p className="muted">Registered enterprise connectors and their actual access policy. No connector is presented as live unless configured.</p>
      <section className="card mt-5 p-5">
        <h2 className="text-lg font-semibold">Registry</h2>
        <ul className="mt-4 space-y-4">
          {connectors.map((id) => {
            const facts = connectorFacts[id];
            return (
              <li key={id} className="rounded-xl border border-borderBrand p-4">
                <div className="flex flex-wrap items-center gap-3">
                  <h3 className="font-semibold text-navy">{id}</h3>
                  <span className="rounded-full border px-3 py-1 text-xs font-semibold" style={{ backgroundColor: '#101f34', borderColor: '#31527a', color: '#f8fafc' }}>registered</span>
                </div>
                <p className="mt-2 text-sm text-slate-600">{facts?.mode ?? 'Registered connector.'}</p>
                <p className="mt-1 text-sm text-slate-600">{facts?.writePolicy ?? 'Write policy is enforced by the connector implementation.'}</p>
                <p className="mt-1 text-xs text-slate-500">{facts?.configuration ?? 'Configuration depends on the connector.'}</p>
              </li>
            );
          })}
        </ul>
      </section>
      <section className="card mt-5 p-5">
        <h2 className="text-lg font-semibold">Provider configuration</h2>
        <p className="mt-2 text-sm text-slate-600">Search provider configured: <strong>{searchProviderConfigured ? 'yes' : 'no'}</strong></p>
        <p className="mt-1 text-sm text-slate-600">When no provider is configured, public_web_search returns an explicit unavailable message rather than fabricated results.</p>
      </section>
    </main>
  );
}
