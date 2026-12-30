'use client';
import {useRef,useState} from 'react';
import {useRouter} from 'next/navigation';

type Decision='approved'|'blocked';

export function EnterpriseApprovalControls({itemId}:{itemId:string}) {
  const router=useRouter();
  const inFlight=useRef(false);
  const [choice,setChoice]=useState<Decision|null>(null);
  const [busy,setBusy]=useState(false);
  const [note,setNote]=useState('');
  const [resolved,setResolved]=useState(false);
  async function submit(){
    if(!choice||inFlight.current||resolved)return;
    inFlight.current=true;setBusy(true);setNote('');
    try{
      const result=await fetch('/api/enterprise/approvals',{method:'POST',headers:{'Content-Type':'application/json'},credentials:'same-origin',redirect:'error',body:JSON.stringify({itemId,status:choice})});
      const data=await result.json().catch(()=>null);
      if(!result.ok||data?.ok!==true||data?.item?.itemId!==itemId||data?.item?.status!==choice){
        setResolved(true);setNote('Decision not confirmed. Refresh the page and reconcile before deciding again.');return;
      }
      setResolved(true);setNote(`Recorded as ${choice}. No external action executed.`);
    }catch{
      setResolved(true);setNote('Decision may have been recorded; refresh before retrying. No action is automatically retried.');
    }finally{setBusy(false);setChoice(null);}
  }
  const button='rounded border border-borderBrand px-3 py-2 min-h-11 text-sm';
  return <div className="mt-3" aria-label="Record an enterprise decision">
    {!resolved&&(!choice?<div className="flex flex-wrap gap-2">
      <button type="button" className={button} onClick={()=>setChoice('approved')}>Approve record</button>
      <button type="button" className={button} onClick={()=>setChoice('blocked')}>Block record</button>
    </div>:<div className="space-y-2">
      <p>Record this item as {choice}? This does not execute any external action.</p>
      <div className="flex flex-wrap gap-2">
        <button type="button" className={button} disabled={busy} onClick={submit}>{busy?'Recording…':`Confirm ${choice==='approved'?'approval':'block'}`}</button>
        <button type="button" className={button} disabled={busy} onClick={()=>setChoice(null)}>Cancel</button>
      </div>
    </div>)}
    <p role="status" aria-live="polite" className="mt-2 text-sm">{note}</p>
    {resolved&&<button type="button" className={button} onClick={()=>router.refresh()}>Refresh approval queue</button>}
  </div>;
}
