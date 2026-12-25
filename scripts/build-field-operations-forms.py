"""Generate offline, editable customer forms from the existing field-operations samples.
Run from any cwd: python3 scripts/build-field-operations-forms.py.
Requires Pillow for embedding the repository's existing logo at document resolution.
"""
import base64,csv,html,io,json,re
from pathlib import Path
from PIL import Image

ROOT=Path(__file__).resolve().parents[1]
OUT=ROOT/'public/templates/field-operations'
e=html.escape
img=Image.open(ROOT/'public/logo.png').convert('RGB');img.thumbnail((256,256))
buf=io.BytesIO();img.save(buf,'JPEG',quality=91,optimize=True)
LOGO='data:image/jpeg;base64,'+base64.b64encode(buf.getvalue()).decode()

# Labels intentionally distinguish raw import format (cents) from the human-readable USD.
FIELD={
'ticket_number':('Work order / ticket ID','text'),'source':('Lead / intake source','text'),'date_received':('Date received','date'),
'customer_name':('Contact name','text'),'company':('Customer company','text'),'email':('Contact email','email'),'phone':('Contact phone','tel'),
'service_type':('Service category','text'),'scope':('Authorized scope of work','textarea'),'site_address':('Site street address','text'),
'site_city':('City','text'),'site_state':('State / region','text'),'site_zip':('Postal code','text'),'requested_date':('Requested date','date'),
'requested_window':('Requested time window','text'),'priority':('Priority','select:Not set|Routine|High|Urgent'),'estimated_value_cents':('Estimated value (USD)','money'),
'required_skills':('Required skills','textarea'),'required_certifications':('Required credentials','textarea'),'required_tools':('Required equipment and tools','textarea'),
'status':('Status','text'),'assigned_technician':('Assigned technician','text'),'notes':('Additional notes / exceptions','textarea'),
'full_name':('Technician legal / professional name','text'),'city':('Base city','text'),'state':('State / region','text'),'zip':('Postal code','text'),
'worker_path':('Engagement type','select:Not set|Independent contractor|Company employee|Partner company|Other'),
'primary_skills':('Primary skills','textarea'),'secondary_skills':('Additional skills','textarea'),'certifications':('Certification names / expiry dates','textarea'),
'tools_owned':('Tools and test equipment','textarea'),'vehicle':('Vehicle / transport availability','text'),'travel_radius_miles':('Travel radius (miles)','number'),
'same_day_available':('Same-day availability','select:Not set|Yes|No|Conditional'),'weekend_available':('Weekend availability','select:Not set|Yes|No|Conditional'),
'overnight_available':('Overnight availability','select:Not set|Yes|No|Conditional'),'preferred_rate_cents':('Preferred hourly rate (USD)','money'),'min_rate_cents':('Minimum hourly rate (USD)','money'),
'asset_id':('Asset ID','text'),'name':('Asset name','text'),'category':('Category','text'),'make':('Manufacturer','text'),'model':('Model','text'),
'serial_number':('Serial number','text'),'qr_tag':('Asset tag / QR identifier','text'),'location':('Current location','text'),'assigned_to':('Custodian / assigned to','text'),
'purchase_date':('Purchase date','date'),'purchase_cost_cents':('Acquisition cost (USD)','money'),'inspection_due':('Inspection due','date'),
'maintenance_due':('Maintenance due','date'),'calibration_due':('Calibration due','date')
}
GROUPS={
 'work-order-template': [('Job and customer',['ticket_number','source','date_received','customer_name','company','email','phone']),('Location and schedule',['site_address','site_city','site_state','site_zip','requested_date','requested_window','priority']),('Scope and dispatch',['service_type','scope','required_skills','required_certifications','required_tools','estimated_value_cents','assigned_technician','status','notes'])],
 'technician-intake-template':[('Technician profile',['full_name','email','phone','city','state','zip','worker_path','source']),('Capabilities and equipment',['primary_skills','secondary_skills','certifications','tools_owned','vehicle']),('Availability and rates',['travel_radius_miles','same_day_available','weekend_available','overnight_available','preferred_rate_cents','min_rate_cents','notes'])],
 'asset-register-template':[('Asset identification',['asset_id','name','category','make','model','serial_number','qr_tag']),('Ownership and location',['location','assigned_to','purchase_date','purchase_cost_cents','status']),('Inspection and maintenance',['inspection_due','maintenance_due','calibration_due','notes'])]
}
META={
'work-order-template':('Field Service Work Order','FO-01','Record scope, customer authorization, schedule and assignment before dispatch.'),
'technician-intake-template':('Technician Intake & Qualification','FO-02','Capture availability, relevant credentials and equipment; verify independently before assignment.'),
'asset-register-template':('Equipment & Asset Record','FO-03','Create one record per asset. Duplicate the blank form for each additional asset.'),
'closeout-checklist':('Field Service Closeout','FO-04','Document completion, QA, evidence and billing before the job is marked closed.'),
'quote-to-cash-checklist':('Contractor Quote-to-Cash Checklist','FO-05','Follow the four stages from incoming opportunity to collected payment.')
}
CSS="""
:root{font-family:system-ui,-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;color:#142c41;background:#edf3f7;font-synthesis:none;line-height:1.5;--brand:#102e4a;--on-brand:#ffffff;--accent:#087977;--navy:#102e4a;--teal:#087977;--border:#cddce5;--subtle:#edf5f6}
*{box-sizing:border-box}body{margin:0}.shell{max-width:1030px;margin:auto;padding:24px 20px 55px}.topbar{display:flex;align-items:center;justify-content:space-between;gap:10px;margin:0 0 16px;flex-wrap:wrap}.badge{font-size:13px;font-weight:700;letter-spacing:.04em;color:var(--teal)}.toolbar{display:flex;flex-wrap:wrap;gap:8px}.toolbar button,.small-btn{font:inherit;font-size:14px;font-weight:700;padding:10px 14px;border:1px solid var(--border);border-radius:8px;background:white;color:var(--navy);cursor:pointer;min-height:44px}.toolbar button.primary{background:var(--brand);border-color:var(--brand);color:var(--on-brand)}.sheet{background:white;box-shadow:0 10px 36px #173b5420;border:1px solid var(--border);border-radius:15px;overflow:hidden}.masthead{display:flex;gap:18px;align-items:center;padding:24px 30px;background:var(--brand);color:var(--on-brand);border-bottom:6px solid var(--accent)}.logo{width:94px;height:94px;object-fit:contain;background:white;border-radius:9px;padding:4px;flex:none}.logo[hidden]{display:none}.brand{min-width:0}.brand strong{display:block;font-size:26px;line-height:1.18;overflow-wrap:anywhere}.brand small{display:block;overflow-wrap:anywhere;color:var(--on-brand);font-size:13px;margin-top:5px}.intro{padding:26px 30px 18px;border-bottom:1px solid var(--border)}.eyebrow{margin:0;color:var(--teal);font-weight:800;font-size:12px;text-transform:uppercase;letter-spacing:.11em}.intro h1{margin:8px 0 4px;font-size:clamp(25px,3.2vw,36px);line-height:1.18;letter-spacing:-.025em}.intro p:last-child{margin:10px 0 0;color:#486074}.identity{margin:20px 30px;border:1px solid var(--border);border-radius:10px;background:#f5f9fb;padding:12px 16px}.identity summary{cursor:pointer;font-weight:750;min-height:40px;padding:7px 0}.identity .hint{font-size:13px;margin:0 0 10px;color:#486074}.brand-edit{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px}.theme-tools{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:12px;margin-top:14px;border-top:1px solid var(--border);padding-top:12px}.theme-tools input[type=color]{padding:4px;cursor:pointer}.logo-tools{margin-top:12px;display:flex;align-items:center;flex-wrap:wrap;gap:12px}.logo-tools label{font-weight:700}.logo-tools input{font-size:14px;max-width:100%}.status-note{min-height:1.5em;margin:0;font-size:13px;color:#486074}.section{padding:20px 30px;border-bottom:1px solid var(--border)}.section h2{margin:0 0 14px;color:var(--navy);font-size:19px;display:flex;gap:12px;align-items:center;letter-spacing:-.015em}.section h2 span{display:inline-grid;place-items:center;background:var(--subtle);color:var(--teal);width:32px;height:32px;border-radius:7px;font-size:13px}.grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));column-gap:16px;row-gap:12px}label.field{display:flex;flex-direction:column;gap:6px;font-size:12px;font-weight:750;color:#29465b;min-width:0}label.wide{grid-column:1/-1}input:not([type=checkbox]):not([type=file]),select,textarea{font:inherit;font-size:14px;font-weight:450;width:100%;min-width:0;border:1px solid #b9cbd7;background:white;border-radius:7px;color:#102e4a;padding:10px;min-height:44px}textarea{min-height:76px;resize:vertical}input:focus,textarea:focus,select:focus,button:focus-visible,summary:focus-visible{outline:3px solid #43aeb1;outline-offset:2px}.row{display:flex;align-items:flex-start;gap:12px;padding:12px 0;border-bottom:1px solid #e5edf1;font-weight:550;font-size:15px;cursor:pointer;min-height:44px}.row:last-child{border:0}.checklist-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr))}.checklist-grid .section:nth-child(odd){border-right:1px solid var(--border)}.row input{width:23px;height:23px;margin:0;accent-color:var(--teal);flex:none}.note{padding:14px 30px;background:#edf5f6;color:#344f60;font-size:13px}.footer{display:flex;justify-content:space-between;gap:10px;padding:18px 30px;color:#486074;font-size:12px;flex-wrap:wrap}.progress{font-size:13px;display:flex;align-items:center;gap:10px;font-weight:700;color:var(--teal)}progress{height:10px;width:120px;accent-color:var(--teal)}.print-value{display:none;white-space:pre-wrap;overflow-wrap:anywhere}.check-print{display:none}
@media(max-width:660px){.shell{padding:12px 10px 40px}.masthead{padding:18px;gap:12px}.logo{width:70px;height:70px}.brand strong{font-size:19px}.brand small{font-size:11px}.intro,.section,.note,.footer{padding-left:18px;padding-right:18px}.identity{margin:16px 18px}.grid,.brand-edit,.checklist-grid,.theme-tools{grid-template-columns:minmax(0,1fr)}.checklist-grid .section:nth-child(odd){border-right:0}.topbar .toolbar{width:100%}.toolbar button{flex:1}.section h2{font-size:17px}.topbar{gap:6px}}
@media print{@page{size:letter;margin:.45in}:root,body{background:white!important;color:#111}.shell{max-width:none;padding:0}.topbar,.identity,.note{display:none!important}.sheet{border:0;border-radius:0;box-shadow:none;overflow:visible}.masthead{padding:8px 13px;background:white;color:var(--navy);border-bottom:3px solid var(--accent);-webkit-print-color-adjust:exact;print-color-adjust:exact}.brand strong{font-size:19px}.brand small{color:var(--navy);font-size:10px;opacity:1}.logo{width:47px;height:47px;border:1px solid #ddd}.intro{padding:9px 0}.intro h1{font-size:23px}.intro p:last-child{font-size:11px;margin:5px 0 0}.section{padding:5px 0;break-inside:avoid}.checklist-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:0 18px;break-inside:avoid}.checklist-grid .section:nth-child(odd){border-right:0}.section h2{font-size:14px;margin:0 0 5px;break-after:avoid}.section h2 span{width:21px;height:21px;font-size:10px}.grid{grid-template-columns:repeat(2,minmax(0,1fr));gap:4px 12px}label.field{font-size:10px;gap:2px}label.field input,label.field textarea,label.field select,.row input{display:none}.print-value{display:block;border-bottom:1px solid #999;font-size:11px;font-weight:400;min-height:17px;padding:2px 0;color:#111}label.row{padding:3px 0;font-size:11px;min-height:0;gap:8px;break-inside:avoid}.check-print{display:inline-block;flex:none;width:12px;height:12px;line-height:10px;border:1px solid #333;text-align:center;font-size:10px}.footer{padding:5px 0;font-size:10px}.progress{font-size:10px}progress{display:none}}
"""
JS=r"""
'use strict';
const byId=id=>document.getElementById(id);
const brandIds=['brand_name','brand_email','brand_phone','brand_web','brand_city'];
const themes={ocean:['#102e4a','#087977'],indigo:['#343268','#5546b7'],forest:['#173f37','#227451'],graphite:['#252b33','#b46d16']};
const validHex=v=>/^#[0-9a-f]{6}$/i.test(v);
const channels=hex=>[1,3,5].map(i=>parseInt(hex.slice(i,i+2),16));
const hexColor=rgb=>'#'+rgb.map(x=>Math.max(0,Math.min(255,Math.round(x))).toString(16).padStart(2,'0')).join('');
const lum=hex=>channels(hex).map(v=>{v/=255;return v<=.04045?v/12.92:Math.pow((v+.055)/1.055,2.4);}).reduce((s,v,i)=>s+v*[.2126,.7152,.0722][i],0);
const contrast=(a,b)=>(Math.max(lum(a),lum(b))+.05)/(Math.min(lum(a),lum(b))+.05);
const textOnWhite=color=>{const rgb=channels(color);for(let i=0;i<=20;i++){const dark=hexColor(rgb.map(v=>v*(1-i/20)));if(contrast(dark,'#ffffff')>=5.5)return dark;}return '#000000';};
const applyTheme=()=>{
  const brand=validHex(byId('brand_color').value)?byId('brand_color').value:themes.ocean[0];
  const accent=validHex(byId('accent_color').value)?byId('accent_color').value:themes.ocean[1];
  const foreground=contrast(brand,'#ffffff')>=contrast(brand,'#000000')?'#ffffff':'#000000';
  const st=document.documentElement.style;
  st.setProperty('--brand',brand);st.setProperty('--on-brand',foreground);
  st.setProperty('--accent',accent);st.setProperty('--navy',textOnWhite(brand));st.setProperty('--teal',textOnWhite(accent));
  st.setProperty('--subtle',hexColor(channels(accent).map(v=>.09*v+.91*255)));
};
byId('theme').addEventListener('change',()=>{const c=themes[byId('theme').value];if(c){byId('brand_color').value=c[0];byId('accent_color').value=c[1];}applyTheme();});
for(const id of ['brand_color','accent_color'])byId(id).addEventListener('input',()=>{byId('theme').value='custom';applyTheme();});
const sync=()=>{
  applyTheme();
  byId('brand-title').textContent=byId('brand_name').value.trim()||'Your company';
  byId('brand-contact').textContent=brandIds.slice(1).map(id=>byId(id).value.trim()).filter(Boolean).join('  •  ');
  const boxes=[...document.querySelectorAll('input[type=checkbox]')];
  if(boxes.length){const count=boxes.filter(x=>x.checked).length;byId('progress-label').textContent=count+' of '+boxes.length+' checked';byId('progress-bar').value=count;}
};
for(const id of brandIds)byId(id).addEventListener('input',sync);
for(const c of document.querySelectorAll('input[type=checkbox]'))c.addEventListener('change',sync);
const file=byId('logo-file');const notice=byId('logo-status');let seq=0;
file.addEventListener('change',async()=>{
  const n=++seq;const f=file.files?.[0];if(!f)return;
  if(!['image/png','image/jpeg','image/webp'].includes(f.type)||f.size>5*1024*1024){notice.textContent='Use a PNG, JPG or WebP image under 5 MB.';file.value='';return;}
  const reader=new FileReader();
  reader.onload=()=>{const probe=new Image();probe.onload=()=>{if(n!==seq)return;byId('brand-logo').src=reader.result;byId('brand-logo').hidden=false;notice.textContent='Logo updated locally.';file.value='';};probe.onerror=()=>{if(n!==seq)return;notice.textContent='Image could not be decoded.';file.value='';};probe.src=reader.result;};
  reader.onerror=()=>{if(n!==seq)return;notice.textContent='Unable to read image.';file.value='';};reader.readAsDataURL(f);
});
byId('remove-logo').addEventListener('click',()=>{seq++;file.value='';byId('brand-logo').removeAttribute('src');byId('brand-logo').hidden=true;notice.textContent='Logo removed. Choose a replacement whenever ready.';});
const printValues=()=>{
  sync();
  for(const f of document.querySelectorAll('label.field')){const el=f.querySelector('input,textarea,select');if(!el)continue;const v=f.querySelector('.print-value');v.textContent=el.tagName==='SELECT'?(el.value||''):(el.value||'');}
  for(const row of document.querySelectorAll('label.row'))row.querySelector('.check-print').textContent=row.querySelector('input').checked?'✓':'';
};
window.addEventListener('beforeprint',printValues);
window.addEventListener('afterprint',()=>{for(const node of document.querySelectorAll('.print-value,.check-print'))node.textContent='';});
byId('print').addEventListener('click',()=>{printValues();window.print();});
byId('save').addEventListener('click',()=>{
  sync();
  const copy=document.documentElement.cloneNode(true);
  for(const el of document.querySelectorAll('input:not([type=file]),select,textarea')){
    const target=copy.querySelector('[id="'+el.id+'"]');if(!target)continue;
    if(el.type==='checkbox'){target.toggleAttribute('checked',el.checked);}
    else if(el.tagName==='TEXTAREA'){target.textContent=el.value;}
    else if(el.tagName==='SELECT'){[...target.options].forEach((o,i)=>o.toggleAttribute('selected',i===el.selectedIndex));}
    else {target.setAttribute('value',el.value);}
  }
  // Never serialize stale hidden print text after editing/redacting a record.
  for(const node of copy.querySelectorAll('.print-value,.check-print'))node.textContent='';
  copy.querySelector('#logo-status').textContent='';
  const blob=new Blob(['<!doctype html>\n'+copy.outerHTML],{type:'text/html;charset=utf-8'});
  const url=URL.createObjectURL(blob);const a=document.createElement('a');
  a.href=url;a.download=document.body.dataset.form+'-editable.html';document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),3000);
});
sync();
"""
def field(key,label,typ='text',value='',prefix='record'):
    fid=f'{prefix}_{key}'
    wide=' wide' if typ=='textarea' else ''
    if typ.startswith('select:'):
        options=typ.split(':',1)[1].split('|')
        control=f'<select id="{fid}" name="{fid}">'+''.join(f'<option value="{e(opt,quote=True)}">{e(opt)}</option>' for opt in options)+'</select>'
    elif typ=='textarea':control=f'<textarea id="{fid}" name="{fid}" rows="3">{e(value)}</textarea>'
    else:
        props='';t=typ
        if typ=='money':t='number';props=' min="0" step="0.01" inputmode="decimal"'
        elif typ=='number':props=' min="0" step="1" inputmode="numeric"'
        control=f'<input id="{fid}" name="{fid}" type="{t}" value="{e(value,quote=True)}"{props}>'
    return f'<label class="field{wide}" for="{fid}">{e(label)}{control}<span class="print-value" aria-hidden="true"></span></label>'
def section(i,title,body,grid=True):
    return f'<section class="section"><h2><span>{i:02}</span>{e(title)}</h2>'+('<div class="grid">'+body+'</div>' if grid else body)+'</section>'
def checklist(slug):
    raw=(OUT/(slug+'.md')).read_text(); out=[];sections=[]
    for line in raw.splitlines():
        if line.startswith('## '):sections.append([line[3:],[]])
        elif line.startswith('- [ ] '):sections[-1][1].append(line[6:])
    metadata=[('record_id','Reference / ticket ID','text'),('customer','Customer / organization','text'),('owner','Responsible owner','text'),('date','Review date','date')]
    out.append(section(1,'Job / opportunity details',''.join(field(*r) for r in metadata)))
    if slug=='quote-to-cash-checklist':
        out.append(section(2,'Commercial details',''.join(field(*r) for r in [('quoted_value','Quoted amount (USD)','money'),('quote_expiry','Quote expiration','date'),('quote_approval','Approval reference','text'),('work_order','Work order ID','text'),('invoice','Invoice ID','text'),('invoice_value','Invoice total (USD)','money'),('payment_collected','Payment collected (USD)','money'),('due_date','Payment due date','date'),('payment_reference','Payment / terms reference','text'),('next_followup','Next follow-up date','date')])))
    else:
        out.append(section(2,'Delivery record',''.join(field(*r) for r in [('technician','Technician name','text'),('site','Site / location','text'),('arrival','Arrival time','text'),('departure','Departure time','text'),('testing','Test method / result','textarea'),('evidence','Photo / evidence references','textarea'),('qa','QA result','select:Not reviewed|Pass|Needs review|Fail'),('approval','Customer acceptance / approval reference','text')])))
    count=0; out.append('<div class="checklist-grid">')
    for i,(title,items) in enumerate(sections,3):
        b=''
        for item in items:
            count+=1; fid=f'check_{count:02}';label=item.replace('canonical graph','company revenue record')
            b+=f'<label class="row" for="{fid}"><input id="{fid}" type="checkbox"><span class="check-print" aria-hidden="true"></span><span>{e(label)}</span></label>'
        out.append(section(i,title,b,False))
    out.append('</div>')
    out.append(section(len(sections)+3,'Notes and exceptions',field('notes','Open actions / exceptions / evidence','textarea')))
    return ''.join(out),count
for slug,(title,code,desc) in META.items():
    if slug in GROUPS:
        with (OUT/(slug+'.csv')).open(newline='') as f:cols=next(csv.reader(f))
        assert sorted(cols)==sorted(k for _,keys in GROUPS[slug] for k in keys)
        content=''.join(section(i,name,''.join(field(k,*FIELD[k]) for k in keys)) for i,(name,keys) in enumerate(GROUPS[slug],1));count=0
    else:content,count=checklist(slug)
    ident=''.join(field(k,l,t,v,'brand') for k,l,t,v in [('name','Company / organization','text','Already Here LLC'),('email','Business email','email','dispatch@alreadyherellc.com'),('phone','Business phone','tel','(602) 882-2920'),('web','Website','text','www.alreadyherellc.com'),('city','Business location','text','Phoenix, Arizona')])
    theme_controls='''<div class="theme-tools"><label class="field" for="theme">Color theme<select id="theme" name="theme"><option value="ocean">Ocean navy & teal</option><option value="indigo">Indigo</option><option value="forest">Forest green</option><option value="graphite">Graphite & gold</option><option value="custom">Custom colors</option></select><span class="print-value" aria-hidden="true"></span></label><label class="field" for="brand_color">Primary brand color<input id="brand_color" type="color" value="#102e4a"><span class="print-value" aria-hidden="true"></span></label><label class="field" for="accent_color">Accent color<input id="accent_color" type="color" value="#087977"><span class="print-value" aria-hidden="true"></span></label></div>'''
    progress=(f'<div class="progress"><span id="progress-label">0 of {count} checked</span><progress id="progress-bar" value="0" max="{count}" aria-label="Checklist progress"></progress></div>' if count else '')
    doc=f'''<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'none'; form-action 'none'; object-src 'none'; base-uri 'none'"><title>{e(title)} | Already Here LLC</title><style>{CSS}</style></head>
<body data-form="{slug}"><main class="shell"><div class="topbar"><span class="badge">EDITABLE FIELD OPERATIONS FORM  /  {code}</span><div class="toolbar"><button id="save" type="button" class="primary">Save editable copy</button><button id="print" type="button">Print / Save PDF</button></div></div>
<article class="sheet"><header class="masthead"><img class="logo" id="brand-logo" src="{LOGO}" alt="Company logo"><div class="brand"><strong id="brand-title">Already Here LLC</strong><small id="brand-contact">dispatch@alreadyherellc.com • (602) 882-2920 • www.alreadyherellc.com • Phoenix, Arizona</small></div></header>
<div class="intro"><p class="eyebrow">{code} · FIELD OPERATIONS TEMPLATE LIBRARY</p><h1>{e(title)}</h1><p>{e(desc)}</p>{progress}</div>
<details class="identity"><summary>Customize logo, company information &amp; theme</summary><p class="hint">Replace the example branding with your own business. Choose a preset theme or customize its two colors. All changes remain in this browser until you save an editable copy.</p><div class="brand-edit">{ident}</div>{theme_controls}<div class="logo-tools"><label for="logo-file">Upload your logo</label><input id="logo-file" type="file" accept="image/png,image/jpeg,image/webp"><button id="remove-logo" class="small-btn" type="button">Remove logo</button></div><p id="logo-status" class="status-note" role="status"></p></details>
{content}<aside class="note">Your entries are not submitted or stored remotely. Save an editable copy to preserve changes; reopening that copy works offline. Print / Save PDF creates a finished document. Use only appropriate records and obtain approval before marking work complete.</aside>
<footer class="footer"><span>Editable form · {code} · Rev 2.0</span><span>Template by Already Here LLC</span></footer></article></main><script>{JS}</script></body></html>'''
    (OUT/(slug+'.html')).write_text(doc)
    print(slug, len(doc), 'bytes')
