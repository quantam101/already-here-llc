'use client';

import { useRef,useState } from 'react';

type Booking = {bookingId:string;jobId:string;quoteId:string;receiptId:string;bookingStatus:string;paymentStatus:string;duplicate:boolean};
type TestCheckout = {sessionId:string;url:string;testMode:boolean;duplicate:boolean};

export default function ServiceBookingsPage(){
 const [receipt,setReceipt]=useState('');
 const [quoteReference,setQuoteReference]=useState('');
 const [acceptanceReference,setAcceptanceReference]=useState('');
 const [scope,setScope]=useState('');
 const [scheduledStart,setScheduledStart]=useState('');
 const [amount,setAmount]=useState('');
 const [accepted,setAccepted]=useState(false);
 const [booking,setBooking]=useState<Booking|null>(null);
 const [checkout,setCheckout]=useState<TestCheckout|null>(null);
 const [message,setMessage]=useState('');
 const [eventId,setEventId]=useState('');
 const [testReceipt,setTestReceipt]=useState<{paymentId:string;amountCents:number;verification:string}|null>(null);
 const [busy,setBusy]=useState(false);
 const inFlight=useRef(false);
 async function record(event:React.FormEvent<HTMLFormElement>){
  event.preventDefault();if(inFlight.current||!accepted||booking)return;
  const submissionKey=receipt.trim().replace(/^AH-/,'');
  const normalized=amount.trim();
  if(!/^\d+(?:\.\d{1,2})?$/.test(normalized)){setMessage('Enter an accepted quote in dollars and cents.');return;}
  const parts=normalized.split('.');
  const cents=Number(parts[0])*100+Number((parts[1]??'').padEnd(2,'0'));
  const date=new Date(scheduledStart);if(!Number.isFinite(date.getTime())){setMessage('Choose a valid local scheduled start.');return;}
  inFlight.current=true;setBusy(true);setMessage('');
  try{
   const r=await fetch('/api/enterprise/service-bookings',{method:'POST',credentials:'same-origin',redirect:'error',headers:{'Content-Type':'application/json'},body:JSON.stringify({submissionKey,quoteReference,acceptanceReference,acceptedScope:scope,scheduledStart:date.toISOString().replace(/\.\d{3}Z$/,'Z'),amountCents:cents})});
   const data=await r.json();if(!r.ok||!data.ok||data.bookingStatus!=='booked')throw new Error(data.message||'Booking confirmation unavailable.');
   setBooking(data);setMessage('Booking recorded and linked to the accepted quote. No technician or payment action was sent.');
  }catch(e){setMessage(e instanceof Error?e.message:'Booking unconfirmed; retain the request reference and reconcile.');}
  finally{inFlight.current=false;setBusy(false);}
 }
 async function createTestCheckout(){
  if(!booking||inFlight.current||checkout)return;
  inFlight.current=true;setBusy(true);setMessage('');
  try{
   const r=await fetch('/api/enterprise/service-test-checkout',{method:'POST',credentials:'same-origin',redirect:'error',headers:{'Content-Type':'application/json'},body:JSON.stringify({bookingId:booking.bookingId})});
   const data=await r.json();if(!r.ok||!data.ok||data.testMode!==true)throw new Error(data.message||'Test checkout unavailable.');
   const url=new URL(data.url);if(url.protocol!=='https:'||url.hostname!=='checkout.stripe.com'||!String(data.sessionId).startsWith('cs_test_'))throw new Error('Unverified test checkout response.');
   setCheckout(data);setMessage('Stripe test checkout prepared. Use approved Stripe test card data only; do not enter real payment details.');
  }catch(e){setMessage(e instanceof Error?e.message:'Test checkout unconfirmed.');}
  finally{inFlight.current=false;setBusy(false);}
 }
 async function reconcileTestPayment(){
  if(!booking||!checkout||inFlight.current||!eventId.trim()||testReceipt)return;
  inFlight.current=true;setBusy(true);setMessage('');
  try{
    const response=await fetch('/api/enterprise/service-test-reconcile',{method:'POST',credentials:'same-origin',redirect:'error',headers:{'Content-Type':'application/json'},body:JSON.stringify({bookingId:booking.bookingId,eventId:eventId.trim()})});
    const data=await response.json();
    if(!response.ok||!data.ok||data.testMode!==true||data.bookingId!==booking.bookingId||data.verification!=='actual_stripe_test_api_event'||!data.paymentId)throw new Error(data.message||'No matching paid Stripe test event confirmed.');
    setTestReceipt(data);setMessage('Stripe authenticated test event matched this booking and quote. No real revenue recorded. Webhook delivery is a separate verification.');
  }catch(e){setMessage(e instanceof Error?e.message:'Stripe test payment not confirmed.');}
  finally{inFlight.current=false;setBusy(false);}
 }
 const inputClass='mt-1 w-full rounded border border-slate-300 p-3 text-slate-900';
 return <main className="container-shell py-12"><section className="card mx-auto max-w-3xl p-6 sm:p-8">
  <h1 className="text-2xl font-bold text-navy">Record an accepted service booking</h1>
  <p className="mt-3 text-sm text-slate-600">Only authorized operators may record a customer-approved scope and price. Use original request and customer acceptance references. Nothing here automatically sends email, dispatches a technician, or charges a customer.</p>
  <form onSubmit={record} className="mt-6 grid gap-4">
   <label>Original request receipt<input className={inputClass} value={receipt} onChange={e=>setReceipt(e.target.value)} required maxLength={43} disabled={busy||!!booking}/></label>
   <label>Accepted quote reference<input className={inputClass} value={quoteReference} onChange={e=>setQuoteReference(e.target.value)} required maxLength={160} disabled={busy||!!booking}/></label>
   <label>Customer acceptance evidence reference<input className={inputClass} value={acceptanceReference} onChange={e=>setAcceptanceReference(e.target.value)} required maxLength={160} disabled={busy||!!booking}/></label>
   <label>Accepted scope<textarea className={inputClass} value={scope} onChange={e=>setScope(e.target.value)} required maxLength={2000} disabled={busy||!!booking}/></label>
   <label>Confirmed scheduled start (device local time)<input className={inputClass} type="datetime-local" value={scheduledStart} onChange={e=>setScheduledStart(e.target.value)} required disabled={busy||!!booking}/><span className="block text-xs text-slate-600">Time zone conversion: {scheduledStart && Number.isFinite(new Date(scheduledStart).getTime()) ? new Date(scheduledStart).toISOString()+' (UTC)' : 'select a time'}</span></label>
   <label>Accepted amount (USD)<input className={inputClass} inputMode="decimal" value={amount} onChange={e=>setAmount(e.target.value)} required disabled={busy||!!booking}/></label>
   <label className="flex items-start gap-3"><input className="mt-1" type="checkbox" checked={accepted} onChange={e=>setAccepted(e.target.checked)} required disabled={busy||!!booking}/><span>I confirmed the scope, price, scheduling and customer acceptance using the referenced evidence (synthetic evidence only in isolated test mode).</span></label>
   <button className="rounded bg-navy px-4 py-3 font-semibold text-white disabled:opacity-50" disabled={busy||!accepted||!!booking} type="submit">Record accepted booking</button>
  </form>
  {message&&<p className="mt-4 rounded border p-3 text-sm" role="status">{message}</p>}
  {booking&&<section className="mt-6 rounded border p-4"><h2 className="font-semibold">Verified booking receipt</h2>
   <dl className="mt-3 space-y-2 text-sm break-words"><div><dt>Request</dt><dd>{booking.receiptId}</dd></div><div><dt>Booking</dt><dd>{booking.bookingId}</dd></div><div><dt>Job</dt><dd>{booking.jobId}</dd></div><div><dt>Quote</dt><dd>{booking.quoteId}</dd></div><div><dt>Live payment</dt><dd>{booking.paymentStatus}</dd></div></dl>
   <button type="button" className="mt-4 rounded border border-navy px-4 py-3 disabled:opacity-50" disabled={busy||!!checkout} onClick={createTestCheckout}>Prepare isolated Stripe TEST checkout</button>
   {checkout&&<div className="mt-4 space-y-3 break-words"><p><a className="font-semibold underline" href={checkout.url} target="_blank" rel="noreferrer">Open Stripe test checkout (no real payment)</a><br/><span className="text-xs">{checkout.sessionId}</span></p><label>Actual Stripe test checkout event ID<input className={inputClass} placeholder="evt_…" value={eventId} onChange={e=>setEventId(e.target.value)} disabled={busy||!!testReceipt}/></label><button type="button" className="rounded border border-navy px-4 py-3 disabled:opacity-50" disabled={busy||!eventId.trim()||!!testReceipt} onClick={reconcileTestPayment}>Verify Stripe sandbox payment</button></div>}
   {testReceipt&&<div className="mt-4 rounded border p-3" role="status"><strong>TEST payment verified: ${(testReceipt.amountCents/100).toFixed(2)}</strong><p className="text-sm break-words">{testReceipt.paymentId}</p><p className="text-sm">Actual Stripe API event; not live revenue or proof of webhook delivery.</p></div>}
  </section>}
 </section></main>;
}
