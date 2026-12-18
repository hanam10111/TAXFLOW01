// TaxAI V2 – Đợt 3: Lập biểu mẫu (tự điền từ kết quả tính, xuất Excel/PDF/XML), danh mục, thiết kế mẫu.
// Dùng các hàm có sẵn của trang: $, app, api, esc, fmt, ME.
(function(){
const BASE=(document.currentScript&&document.currentScript.src?new URL(document.currentScript.src).pathname:'/static/forms-v2.js').replace(/\/static\/forms-v2\.js.*$/,'');
const A=(u,o)=>api(BASE+u,o);
const isRev=()=>ME&&ME.role!=='user';
let TAB='filing';
const badge=(t,c)=>`<span class="badge ${c||''}">${esc(t)}</span>`;
const money=v=>v===''||v==null?'':String(v).replace(/\B(?=(\d{3})+(?!\d))/g,'.');
const STAT={draft:['Nháp','b-unv'],final:['Đã chốt','b-ok'],approved:['Đã duyệt','b-ok'],retired:['Đã gỡ','b-bad']};
const err=e=>`<div class="warn" style="color:var(--bad)">${esc(e.message||e)}</div>`;

window.formsPageImpl=async function(prm){
  TAB=prm.get('tab')||TAB;
  if(!isRev()&&TAB==='design')TAB='filing';
  if(!ME){app.innerHTML='<div class="card">Hãy đăng nhập để lập biểu mẫu.</div>';return}
  const tabs=[['filing','Lập hồ sơ'],['catalog','Danh mục mẫu (từ văn bản)']].concat(isRev()?[['design','Thiết kế & duyệt mẫu']]:[]);
  app.innerHTML=`<h1>Lập biểu mẫu & bảng tính</h1>
  <div class="warn">Hệ thống <b>không tự đặt ra</b> cấu trúc mẫu chính thức của cơ quan thuế. Các mẫu có sẵn là <b>bảng tính nội bộ</b>; mẫu chính thức chỉ được dùng sau khi người có thẩm quyền đối chiếu với bản gốc và phê duyệt. Số liệu lấy từ kết quả tính ở mức "tham khảo" sẽ được ghi rõ trên tệp xuất.</div>
  <div class="tabs">${tabs.map(t=>`<button class="${t[0]===TAB?'on':''}" onclick="location.hash='#/filing?tab=${t[0]}'">${t[1]}</button>`).join('')}</div><div id="fm"></div>`;
  const fid=prm.get('id');
  if(TAB==='filing'&&fid)return editor(+fid);
  await ({filing:filingList,catalog:catalog,design:design}[TAB]||filingList)();
};

/* ---------- Danh sách hồ sơ + tạo mới ---------- */
async function filingList(){
  const box=$('#fm');
  try{
    const [t,f]=await Promise.all([A('/api/forms2/templates'),A('/api/forms2/filings')]);
    box.innerHTML=`<div class="card"><h2>Tạo hồ sơ mới</h2><div class="filters"><select id="fmt">${t.items.map(x=>`<option value="${x.id}">${esc(x.name)} (${esc(x.code)} v${x.version})${x.kind==='internal'?' – nội bộ':''}</option>`).join('')}</select>
      <input id="fmti" placeholder="Tiêu đề (vd: Lương tháng 1 – Nguyễn Văn A)" style="min-width:280px"><input id="fmpe" placeholder="Kỳ (vd: 2026-01)" style="width:130px"><button id="fmgo">Tạo</button></div><div id="fmerr"></div></div>
      <div class="card tw" style="margin-top:10px"><h2>Hồ sơ của tôi</h2>${f.items.length?`<table><tr><th>#</th><th>Tiêu đề</th><th>Mẫu</th><th>Kỳ</th><th>Trạng thái</th><th>Cập nhật</th></tr>`+
      f.items.map(x=>`<tr><td><a href="#/filing?id=${x.id}">${x.id}</a></td><td>${esc(x.title||'(không tiêu đề)')}</td><td>${esc(x.code)} v${x.version}</td><td>${esc(x.period||'')}</td><td>${badge(...(STAT[x.status]||[x.status,'']))}</td><td>${esc((x.updated_at||'').slice(0,16).replace('T',' '))}</td></tr>`).join('')+'</table>':'<p class="mut">Chưa có hồ sơ nào.</p>'}</div>`;
    $('#fmgo').onclick=async()=>{try{const r=await A('/api/forms2/filings',{body:{template_id:+$('#fmt').value,title:$('#fmti').value,period:$('#fmpe').value,values:{},calc_run_ids:[]}});location.hash='#/filing?id='+r.filing.id}catch(e){$('#fmerr').innerHTML=err(e)}};
  }catch(e){box.innerHTML=err(e)}
}

/* ---------- Soạn hồ sơ ---------- */
async function editor(id){
  const box=$('#fm');
  box.innerHTML='<div class="card">Đang tải…</div>';
  let f,runs;
  try{[f,runs]=await Promise.all([A('/api/forms2/filings/'+id),A('/api/calc/runs?limit=100')])}catch(e){box.innerHTML=err(e);return}
  const spec=f.template.spec,final=f.status==='final';
  const fields=spec.fields,formulas=[...new Set(fields.filter(x=>x.source.kind==='calc').map(x=>x.source.formula_id))];
  const linked={};Object.values(f.links||{}).forEach(l=>linked[l.formula_id]=l.run_id);
  const errBy={};f.errors.forEach(e=>{if(e.key)(errBy[e.key]=errBy[e.key]||[]).push(e.message)});
  const inp=x=>{
    const v=f.values[x.key]??'',ro=final||x.source.kind!=='manual',req=x.required?' *':'';
    let ctl;
    if(x.type==='enum')ctl=`<select data-k="${esc(x.key)}" ${ro?'disabled':''}><option value=""></option>${(x.options||[]).map(o=>`<option ${o===v?'selected':''}>${esc(o)}</option>`).join('')}</select>`;
    else ctl=`<input data-k="${esc(x.key)}" type="${x.type==='date'?'date':'text'}" value="${esc(x.type==='money'||x.type==='integer'?v:v)}" ${ro?'readonly':''} ${x.type==='money'||x.type==='integer'?'inputmode="numeric"':''} style="min-width:220px;${ro?'background:var(--bg2,#f3f4f6)':''}">`;
    const src=x.source.kind==='calc'?`<span class="small mut"> ← kết quả tính ${esc(x.source.formula_id)}${f.links[x.key]?` (lượt #${f.links[x.key].run_id}${f.links[x.key].reference?', THAM KHẢO':''})`:' – chưa chọn lượt tính'}</span>`:x.source.kind==='computed'?'<span class="small mut"> ← tự tính</span>':'';
    const money_hint=(x.type==='money'&&v!=='')?`<span class="small mut"> ${money(v)} đ</span>`:'';
    return `<tr><td style="width:40%">${esc(x.label)}${req}${x.hint?`<div class="small mut">${esc(x.hint)}</div>`:''}</td><td>${ctl}${money_hint}${src}${(errBy[x.key]||[]).map(m=>`<div class="small" style="color:var(--bad)">${esc(m)}</div>`).join('')}</td></tr>`;
  };
  const runSel=fm=>{
    const mine=runs.items.filter(r=>r.formula_id===fm);
    return `<label>${esc(fm)}: <select data-run="${esc(fm)}" ${final?'disabled':''}><option value="">— không dùng —</option>${mine.map(r=>`<option value="${r.id}" ${linked[fm]===r.id?'selected':''}>#${r.id} · ${esc((r.created_at||'').slice(0,16).replace('T',' '))} · ${esc(r.ref_period||'')} ${r.flags.formula_approved&&r.flags.legal_docs_verified?'':'(tham khảo)'}</option>`).join('')}</select></label>`;
  };
  box.innerHTML=`<p><a href="#/filing">← Danh sách hồ sơ</a></p>
  <div class="card"><h2>${esc(f.title||'(không tiêu đề)')} <span class="small mut">#${f.id} · ${esc(f.template.name)} (${esc(f.template.code)} v${f.template.version}) · kỳ ${esc(f.period||'—')}</span></h2>
   <p>${badge(f.label,f.template.kind==='internal'?'b-unv':'b-ok')} ${badge(...(STAT[f.status]||[f.status,'']))}</p>
   ${f.label_notes.map(n=>`<div class="warn">${esc(n)}</div>`).join('')}
   ${f.errors.length?`<div class="warn" style="color:var(--bad)"><b>Còn ${f.errors.length} lỗi cần sửa:</b><ul>${f.errors.map(e=>`<li>${esc(e.label?e.label+': ':'')}${esc(e.message)}</li>`).join('')}</ul></div>`:'<div class="warn" style="border-color:var(--ok,#16a34a)">Không còn lỗi kiểm tra.</div>'}
   ${f.warnings.length?`<div class="warn">${f.warnings.map(w=>esc(w.message||w)).join('<br>')}</div>`:''}
   ${formulas.length?`<h3>Tự điền từ kết quả tính của tôi</h3><div class="filters">${formulas.map(runSel).join('')}</div><p class="small mut">Chưa có lượt tính? Vào <a href="#/tools">Tiện ích</a>, tính xong rồi quay lại chọn. Trường tự điền không sửa tay được.</p>`:''}
   <h3>Nội dung</h3><table>${fields.map(inp).join('')}</table>
   ${final?`<p class="small mut">Đã chốt bởi ${esc(f.finalized_by||'')} lúc ${esc((f.finalized_at||'').slice(0,16).replace('T',' '))} · mã băm ${esc((f.values_hash||'').slice(0,16))}…  Hồ sơ đã chốt không sửa được; hãy tạo bản sao.</p>`:''}
   <div class="filters" style="margin-top:10px">${final?'':'<button id="fmsave">Lưu nháp & kiểm tra</button><button id="fmfin" class="sec">Chốt hồ sơ</button>'}<button id="fmclone" class="sec">Tạo bản sao</button>
     <a class="btn" href="${BASE}/api/forms2/filings/${f.id}/export.xlsx">Tải Excel</a><a class="btn" href="${BASE}/api/forms2/filings/${f.id}/export.pdf">Tải PDF</a><a class="btn" href="${BASE}/api/forms2/filings/${f.id}/export.xml">Tải XML</a></div>
   <div id="fmmsg"></div>
   <p class="small mut">XML: ${f.template.kind==='internal'?'định dạng nội bộ, <b>chưa kiểm tra theo XSD của cơ quan thuế</b> – không nộp trực tiếp lên hệ thống thuế.':'chỉ xuất khi hợp lệ theo XSD của mẫu (nếu có).'}</p></div>`;
  const collect=()=>{const v={};box.querySelectorAll('[data-k]').forEach(el=>{if(!el.readOnly&&!el.disabled)v[el.dataset.k]=el.value});
    const ids=[];box.querySelectorAll('[data-run]').forEach(el=>{if(el.value)ids.push(+el.value)});return{values:v,calc_run_ids:ids}};
  const msg=(h)=>{$('#fmmsg').innerHTML=h};
  if(!final){
    $('#fmsave').onclick=async()=>{try{await A('/api/forms2/filings/'+id,{method:'PUT',body:collect()});editor(id)}catch(e){msg(err(e))}};
    $('#fmfin').onclick=async()=>{if(!confirm('Chốt hồ sơ? Sau khi chốt sẽ không sửa được (chỉ tạo được bản sao).'))return;
      try{await A('/api/forms2/filings/'+id,{method:'PUT',body:collect()});await A(`/api/forms2/filings/${id}/finalize`,{body:{}});editor(id)}catch(e){msg(err(e))}};
  }
  $('#fmclone').onclick=async()=>{try{const r=await A(`/api/forms2/filings/${id}/clone`,{body:{}});location.hash='#/filing?id='+r.filing.id}catch(e){msg(err(e))}};
}

/* ---------- Danh mục ---------- */
async function catalog(){
  const box=$('#fm');
  box.innerHTML=`<div class="card"><div class="filters"><input id="fcq" placeholder="Tìm mã mẫu (vd: 01/GTGT)" style="min-width:260px"><button id="fcb">Tìm</button>${isRev()?'<button id="fcs" class="sec">Quét lại từ văn bản</button>':''}</div>
   <p class="small mut">Danh mục này được <b>trích từ nguyên văn văn bản pháp luật trong cơ sở dữ liệu</b> (chỗ có ghi "Mẫu số …"). Đây là danh mục viện dẫn: chưa phải cấu trúc chỉ tiêu của mẫu và chưa đối chiếu với mẫu chính thức.</p></div><div id="fcr" class="card tw" style="margin-top:10px"></div><div id="fcd"></div>`;
  const go=async()=>{try{const r=await A('/api/forms2/catalog?q='+encodeURIComponent($('#fcq').value));
    $('#fcr').innerHTML=`<div class="small mut">${r.items.length} mã mẫu</div><table><tr><th>Mã mẫu</th><th>Số văn bản nhắc tới</th><th>Lượt nhắc</th><th>Mẫu trong hệ thống</th><th></th></tr>`+r.items.slice(0,300).map(i=>`<tr><td>${esc(i.code)}</td><td>${i.docs}</td><td>${i.mentions}</td><td>${i.templates?'Có ('+i.templates+')':'—'}</td><td><button class="sm sec" data-c="${esc(i.code)}">Chi tiết</button></td></tr>`).join('')+'</table>'+(r.items.length>300?'<p class="small mut">Chỉ hiện 300 dòng đầu; hãy lọc thêm.</p>':'');
    $('#fcr').querySelectorAll('button[data-c]').forEach(b=>b.onclick=async()=>{const d=await A('/api/forms2/catalog/'+encodeURIComponent(b.dataset.c));
      $('#fcd').innerHTML=`<div class="card" style="margin-top:10px"><h3>${esc(b.dataset.c)}</h3><ul>`+d.slice(0,40).map(x=>`<li><a href="#/doc/${x.doc_id}">${esc(x.so_hieu||'')}</a> – Điều ${esc(x.art_no)}<div class="small mut">…${esc(x.evidence)}…</div></li>`).join('')+'</ul></div>';$('#fcd').scrollIntoView({behavior:'smooth'})});
  }catch(e){$('#fcr').innerHTML=err(e)}};
  $('#fcb').onclick=go;$('#fcq').onkeydown=e=>{if(e.key==='Enter')go()};
  if($('#fcs'))$('#fcs').onclick=async()=>{try{const r=await A('/api/admin/forms2/catalog/scan',{body:{}});alert('Đã quét: '+r.rows+' dòng');go()}catch(e){alert(e.message)}};
  await go();
}

/* ---------- Thiết kế & duyệt mẫu (người có thẩm quyền) ---------- */
const SAMPLE={fields:[{key:"doanh_thu",label:"Doanh thu",type:"money",required:true},{key:"chi_phi",label:"Chi phí",type:"money"},{key:"loi_nhuan",label:"Lợi nhuận",type:"money",source:{kind:"computed",expr:"doanh_thu - chi_phi"}}],rules:[{expr:"doanh_thu >= 0",message:"Doanh thu không được âm"}],xml:{root:"PhieuNoiBo"}};
async function design(){
  const box=$('#fm');
  let t;try{t=await A('/api/forms2/templates?all=1')}catch(e){box.innerHTML=err(e);return}
  box.innerHTML=`<div class="card tw"><h2>Các mẫu</h2><table><tr><th>Mã</th><th>Tên</th><th>Loại</th><th>Phiên bản</th><th>Trạng thái</th><th></th></tr>`+
   t.items.map(x=>`<tr><td>${esc(x.code)}</td><td>${esc(x.name)}</td><td>${x.kind==='official'?'Chính thức':'Nội bộ'}${x.builtin?' (có sẵn)':''}</td><td>v${x.version}</td><td>${badge(...(STAT[x.status]||[x.status,'']))}</td>
   <td>${x.status==='draft'?`<button class="sm" data-ap="${x.id}">Duyệt</button> `:''}${x.status==='approved'&&!x.builtin?`<button class="sm sec" data-nv="${x.id}">Tạo phiên bản mới</button> <button class="sm sec" data-rt="${x.id}">Gỡ</button>`:''}</td></tr>`).join('')+`</table></div>
   <div class="card" style="margin-top:10px"><h2>Tạo mẫu mới</h2>
   <div class="filters"><input id="dc" placeholder="Mã mẫu (vd: NB-LOI-NHUAN)"><input id="dn" placeholder="Tên mẫu" style="min-width:260px"><select id="dk"><option value="internal">Nội bộ (bảng tính)</option><option value="official">Chính thức (cần căn cứ + nguồn)</option></select></div>
   <div id="dof" style="display:none" class="filters"><input id="dlb" placeholder='Căn cứ: số hiệu, cách nhau dấu phẩy (vd: 109/2025/QH15)' style="min-width:320px"><input id="dsu" placeholder="Nguồn chính thức (https://vbpl.vn/… hoặc *.gov.vn)" style="min-width:320px"></div>
   <label class="small">Đặc tả (JSON) – trường: text, integer, money, decimal, percent, date, enum; nguồn: manual | calc | computed</label>
   <textarea id="ds" rows="14" style="width:100%;font-family:monospace">${esc(JSON.stringify(SAMPLE,null,2))}</textarea>
   <label class="small">XSD (tuỳ chọn, chỉ khi có tệp XSD chính thức)</label><textarea id="dx" rows="3" style="width:100%;font-family:monospace"></textarea>
   <div class="filters" style="margin-top:8px"><button id="dgo">Lưu nháp</button></div><div id="dmsg"></div></div>`;
  $('#dk').onchange=()=>$('#dof').style.display=$('#dk').value==='official'?'flex':'none';
  $('#dgo').onclick=async()=>{try{let spec;try{spec=JSON.parse($('#ds').value)}catch(e){throw new Error('JSON đặc tả sai cú pháp: '+e.message)}
    const body={code:$('#dc').value,name:$('#dn').value,kind:$('#dk').value,spec,xsd_text:$('#dx').value||null};
    if(body.kind==='official'){body.legal_basis=$('#dlb').value.split(',').map(s=>s.trim()).filter(Boolean).map(s=>({so_hieu:s}));body.official_source_url=$('#dsu').value}
    await A('/api/admin/forms2/templates',{body});design()}catch(e){$('#dmsg').innerHTML=err(e)}};
  box.querySelectorAll('[data-ap]').forEach(b=>b.onclick=async()=>{const tp=t.items.find(x=>x.id==b.dataset.ap);const note=prompt('Ghi chú duyệt (bắt buộc): đã kiểm tra mẫu như thế nào?');if(!note)return;
    const body={note};if(tp.kind==='official')body.confirm_compared=confirm('Mẫu chính thức: bạn xác nhận ĐÃ đối chiếu từng chỉ tiêu với bản gốc của cơ quan có thẩm quyền?');
    try{await A(`/api/admin/forms2/templates/${tp.id}/approve`,{body});design()}catch(e){alert(e.message)}});
  box.querySelectorAll('[data-nv]').forEach(b=>b.onclick=async()=>{try{await A(`/api/admin/forms2/templates/${b.dataset.nv}/new-version`,{body:{}});design()}catch(e){alert(e.message)}});
  box.querySelectorAll('[data-rt]').forEach(b=>b.onclick=async()=>{const note=prompt('Lý do gỡ mẫu:');if(!note)return;try{await A(`/api/admin/forms2/templates/${b.dataset.rt}/retire`,{body:{note}});design()}catch(e){alert(e.message)}});
}
})();
