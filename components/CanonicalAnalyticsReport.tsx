'use client';
import {useState,useEffect} from 'react';
import type {buildCanonicalAnalytics} from '@/lib/canonical-analytics';
type Report=Awaited<ReturnType<typeof buildCanonicalAnalytics>>;
const count=(v:number|null)=>v===null?'Unknown':String(v);
const money=(v:number|null,currency:string)=>v===null?'Unknown':new Intl.NumberFormat('en-US',{style:'currency',currency:currency.toUpperCase()}).format(v/100);
export default function CanonicalAnalyticsReport(){
  const [report,setReport]=useState<Report|null>(null);
  const [error,setError]=useState('');
  const [refresh,setRefresh]=useState(0);
  useEffect(()=>{const controller=new AbortController();
    fetch('/api/enterprise/analytics',{method:'GET',credentials:'same-origin',cache:'no-store',signal:controller.signal}).then(async response=>{const data=await response.json();if(!response.ok||!data.ok)throw new Error('Analytics unavailable. Verify the authenticated durable source.');if(!controller.signal.aborted)setReport(data.report);}).catch(e=>{if(!controller.signal.aborted)setError(e.message||'Analytics unavailable');});return ()=>controller.abort();
  },[refresh]);
  return <main className="container-shell py-10" aria-label="Canonical analytics evidence">
    <h1 className="section-title">Conversion and revenue evidence</h1>
    <p className="mt-3 text-slate-700">Read-only aggregate report. Unobserved and unreconciled values remain unknown. This is not a full campaign or cash ledger.</p>
    <button className="mt-4 rounded border px-4 py-2" onClick={()=>{setError('');setReport(null);setRefresh(n=>n+1);}}>Refresh evidence</button>
    {error?<p role="alert" className="mt-6 rounded border border-red-300 p-4">{error}</p>:!report?<p role="status" className="mt-6">Reading bounded canonical evidence…</p>:<>
      <section className="mt-6 card p-4" aria-label="Report limitations">
        <h2 className="text-lg font-semibold">Incomplete evidence — do not scale campaigns yet</h2>
        <p>Mode: <strong>{report.scope==='isolated_preview'?'Isolated test preview — NOT live revenue':report.scope}</strong>. Read: {report.finishedAt}. No point-in-time snapshot.</p>
        <ul className="list-disc pl-5">{report.limitations.map(x=><li key={x}>{x}</li>)}</ul>
      </section>
      <section className="mt-6 card p-4"><h2 className="text-lg font-semibold">Funnel evidence</h2><dl className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">{Object.entries(report.funnel).map(([key,m])=><div key={key} className="rounded border p-3"><dt className="font-semibold">{key.replace(/([A-Z])/g,' $1')}</dt><dd className="text-xl">{count(m.observed)}</dd><dd className="text-sm">{m.reason}. Full total: unknown.</dd></div>)}</dl></section>
      <section className="mt-6 card p-4"><h2 className="text-lg font-semibold">Campaign hints, not verified attribution</h2>
        <div className="overflow-x-auto"><table className="w-full text-left text-sm"><caption className="sr-only">Bounded recorded activity by allowlisted placement hint</caption><thead><tr><th>Placement</th><th>Requests</th><th>Provider receipts</th><th>Validated routing</th><th>Accepted quotes</th><th>Bookings</th><th>Corroborated receipt hints</th><th>Paid</th></tr></thead><tbody>{report.campaignHints.map(b=><tr key={b.placement}><th scope="row" className="p-2 break-words">{b.placement}</th><td>{count(b.recordedRequests)}</td><td>{count(b.confirmedProviderReceipts)}</td><td>{count(b.validatedSelections)}</td><td>{count(b.operatorAcceptedQuotes)}</td><td>{count(b.chainConfirmedBookings)}</td><td>{count(b.corroboratedReceipts)}</td><td>Unknown</td></tr>)}</tbody></table></div>
      </section>
      <section className="mt-6 card p-4"><h2 className="text-lg font-semibold">Opt-in website event observations</h2>
        <p>{report.telemetry.reason}</p><p>Corroborated canonical receipts: {count(report.telemetry.corroboratedReceipts)}. Ambiguous joins: {count(report.telemetry.ambiguousReceiptSessionLinks)}. Telemetry-only hints on unmarked receipts: {count(report.telemetry.unmarkedReceiptHintJoins)}. Start sessions without an observed confirmation: {count(report.telemetry.startSessionsWithoutObservedConfirmation)}.</p>
        <div className="overflow-x-auto"><table className="w-full text-left text-sm"><caption className="sr-only">Event observations by placement and device</caption><thead><tr><th>Placement</th><th>Device</th><th>Page-view sessions</th><th>Form-start sessions</th><th>Submit events</th><th>Validation events</th><th>Queued events</th><th>Confirmation events</th><th>Corroborated receipts</th></tr></thead><tbody>{report.telemetry.dimensions.map(d=><tr key={d.placement+d.device}><th scope="row">{d.placement}</th><td>{d.device}</td><td>{count(d.stages.page_view.distinctSessions)}</td><td>{count(d.stages.form_start.distinctSessions)}</td><td>{count(d.stages.form_submit.events)}</td><td>{count(d.stages.form_invalid.events)}</td><td>{count(d.stages.form_queued.events)}</td><td>{count(d.stages.form_confirmed.events)}</td><td>{count(d.corroboratedReceipts)}</td></tr>)}</tbody></table></div>
      </section>
      <section className="mt-6 card p-4"><h2 className="text-lg font-semibold">Financial evidence</h2><p>{report.money.evidence}</p>
        <dl className="mt-2"><dt>Verified collected revenue</dt><dd>Unknown</dd><dt>Verified refunds, fees, direct costs and contribution profit</dt><dd>Unknown</dd></dl>
        {report.money.candidateGroups.length?<div className="overflow-x-auto"><table className="w-full text-left text-sm"><caption className="font-semibold">Recorded candidate groups — do not sum</caption><thead><tr><th>Source</th><th>Mode evidence</th><th>Currency</th><th>Objects</th><th>Recorded amount</th><th>Signed object joins</th></tr></thead><tbody>{report.money.candidateGroups.map(g=><tr key={g.source+g.currency+g.modeEvidence}><th scope="row">{g.source}</th><td>{g.modeEvidence}</td><td>{g.currency}</td><td>{g.distinctObjects}</td><td>{money(g.recordedCents,g.currency)}</td><td>{g.eventBoundObjects}</td></tr>)}</tbody></table></div>:<p>No candidate groups in this bounded read; this is not proof of zero collections.</p>}
        <p>Excluded non-collected rows: {report.money.failedOrNonCollectedRows}; excluded test/nonproduction rows: {report.money.excludedTestRows}; unbound provider/event objects: {report.money.eventUnboundRows}.</p>
      </section>
      <section className="mt-6 card p-4"><h2 className="text-lg font-semibold">Coverage and freshness</h2><p>Last record timestamp is not a provider synchronization watermark. All reads are bounded to {report.maxRowsPerTable} records per table.</p><div className="overflow-x-auto"><table className="w-full text-left text-sm"><thead><tr><th>Source</th><th>Read status</th><th>Observed rows</th><th>Last record</th><th>Repeat/invalid rows</th></tr></thead><tbody>{report.coverage.map(c=><tr key={c.table}><th scope="row">{c.table}</th><td>{c.status}</td><td>{count(c.distinctRows)}</td><td>{c.lastRecordAt??'Unknown'}</td><td>{c.invalidOrRepeatedRows}</td></tr>)}</tbody></table></div><dl className="mt-4">{Object.entries(report.exceptions).map(([k,v])=><div key={k}><dt>{k.replace(/([A-Z])/g,' $1')}</dt><dd>{v}</dd></div>)}</dl></section>
    </>}
  </main>
}
