// TaxAI V2 – Legal Core UI. Dùng các hàm có sẵn của trang: $, app, api, esc, fmt, ME.
(function(){
const BASE=(document.currentScript&&document.currentScript.src?new URL(document.currentScript.src).pathname:'/static/legal-v2.js').replace(/\/static\/legal-v2\.js.*$/,'');   // '/taxai' khi nhúng trong TaxFlow
const A=(u,o)=>api(BASE+u,o);
const SEV={critical:['Nghiêm trọng','b-bad'],error:['Lỗi','b-bad'],warning:['Cảnh báo','b-unv'],info:['Thông tin','']};
const STATE_CLS=s=>s==='CON_HIEU_LUC'?'b-ok':s==='KHONG_XAC_DINH'?'b-unv':s==='CHUA_CO_HIEU_LUC'?'':'b-bad';
const today=()=>new Date().toISOString().slice(0,10);
const isAdmin=()=>ME&&ME.role!=='user';
let TAB='asof';
const badge=(t,c)=>`<span class="badge ${c||''}">${esc(t)}</span>`;

window.legalPageImpl=async function(prm){
  TAB=prm.get('tab')||TAB;
  if(!isAdmin()&&TAB!=='asof')TAB='asof';
  const tabs=[['asof','Hiệu lực theo thời điểm']].concat(isAdmin()?[['quality','Chất lượng dữ liệu'],['rels','Quan hệ chờ xác nhận'],['recon','Đối chiếu bản chính thức'],['dates','Ngày hiệu lực']]:[]);
  app.innerHTML=`<h1>Pháp lý – hiệu lực & chất lượng dữ liệu</h1>
  <div class="warn">Dữ liệu chỉ được coi là <b>đã xác minh</b> khi người có thẩm quyền đối chiếu nguồn chính thức (vbpl.vn, *.gov.vn, chinhphu.vn, quochoi.vn) và ghi nhận. Mọi kết quả chưa xác minh chỉ để tham khảo.</div>
  <div class="tabs">${tabs.map(t=>`<button class="${t[0]===TAB?'on':''}" onclick="location.hash='#/legal?tab=${t[0]}'">${t[1]}</button>`).join('')}</div><div id="lg"></div>`;
  await ({asof:asOf,quality:quality,rels:rels,recon:recon,dates:dates}[TAB]||asOf)();
};

async function asOf(){
  const box=$('#lg');
  box.innerHTML=`<div class="card"><div class="filters"><label>Ngày tra cứu <input type="date" id="lgd" value="${today()}"></label>
   <input id="lgq" placeholder="Số hiệu hoặc từ khóa tên văn bản" style="min-width:240px">
   <select id="lgs"><option value="">Mọi trạng thái</option><option value="CON_HIEU_LUC">Còn hiệu lực</option><option value="CHUA_CO_HIEU_LUC">Chưa có hiệu lực</option><option value="HET_HIEU_LUC">Hết hiệu lực</option><option value="DA_BI_THAY_THE">Đã bị thay thế</option><option value="DA_BI_BAI_BO">Đã bị bãi bỏ</option><option value="KHONG_XAC_DINH">Không xác định được</option></select>
   <button id="lgb">Tra cứu</button></div><p class="small mut">Chọn một ngày trong quá khứ hoặc tương lai để xem văn bản nào có hiệu lực vào thời điểm đó. Văn bản thiếu ngày hiệu lực được hiển thị là "Không xác định được" – hệ thống không đoán.</p></div>
   <div id="lgr" class="card tw" style="margin-top:10px"></div><div id="lgd2"></div>`;
  const go=async()=>{
    const q=new URLSearchParams({date:$('#lgd').value,q:$('#lgq').value,state:$('#lgs').value});
    $('#lgr').innerHTML='Đang tra cứu…';
    try{const r=await A('/api/legal/as-of?'+q);
      $('#lgr').innerHTML=`<div class="small mut">${r.count} văn bản tại ngày ${fmt(r.date)}</div><table><tr><th>Số hiệu</th><th>Tên</th><th>Hiệu lực tại ngày này</th><th></th></tr>`+
      r.items.map(i=>`<tr><td><a href="#/doc/${i.id}">${esc(i.so_hieu)}</a></td><td>${esc(i.title.replace(/^.*? — /,'').slice(0,110))}</td><td>${badge(i.label,STATE_CLS(i.state))}</td><td><button class="sm sec" data-id="${i.id}">Chi tiết</button></td></tr>`).join('')+'</table>';
      $('#lgr').querySelectorAll('button[data-id]').forEach(b=>b.onclick=()=>detail(+b.dataset.id));
    }catch(e){$('#lgr').innerHTML=`<span style="color:var(--bad)">${esc(e.message)}</span>`}
  };
  $('#lgb').onclick=go;$('#lgq').onkeydown=e=>{if(e.key==='Enter')go()};await go();
}

async function detail(id){
  const d=$('#lgd').value,box=$('#lgd2');
  box.innerHTML='<div class="card">Đang tải…</div>';box.scrollIntoView({behavior:'smooth'});
  const [e,tl]=await Promise.all([A(`/api/legal/effect?doc=${id}&as_of=${d}`),A(`/api/legal/timeline/${id}`)]);
  const rel=(arr,t)=>arr.length?`<h3>${t}</h3><ul>${arr.map(x=>`<li>${esc(x.rel_type)}: <a href="#/doc/${x.doc_id}">${esc(x.so_hieu)}</a>${x.article_ref?' ('+esc(x.article_ref)+')':''}${x.verified?'':' '+badge('chưa xác nhận','b-unv')}${x.evidence?`<div class="small mut">Bằng chứng (tiêu đề): …${esc(x.evidence)}…</div>`:''}</li>`).join('')}</ul>`:'';
  box.innerHTML=`<div class="card" style="margin-top:10px"><h2>${esc(e.so_hieu)} tại ngày ${fmt(e.as_of)}</h2><p>${badge(e.label,STATE_CLS(e.state))} ${e.verified?badge('đã xác minh','b-ok'):badge('chưa xác minh','b-unv')} <span class="small mut">cơ sở: ${({period:'giai đoạn hiệu lực đã khai báo',metadata:'ngày hiệu lực ghi trong dữ liệu',relationship:'quan hệ thay thế/bãi bỏ đã xác nhận'})[e.basis]||e.basis}</span></p>
   ${e.warnings.map(w=>`<div class="warn">${esc(w)}</div>`).join('')}
   <p class="small">Có hiệu lực: ${fmt(e.effective_date)} · Hết hiệu lực: ${fmt(e.expiry_date)}</p>
   ${rel(e.replaced_by,'Bị thay thế/bãi bỏ bởi (đã xác nhận)')}${rel(e.amended_by,'Được sửa đổi/bổ sung bởi (đã xác nhận)')}${rel(e.unconfirmed_relations,'Gợi ý từ tiêu đề – CHƯA tính vào kết quả')}
   <h3>Dòng thời gian</h3><ul>${tl.map(t=>`<li>${fmt(t.date)} — ${esc(t.text)} ${t.verified?'':badge('chưa xác minh','b-unv')}${t.superseded?badge('đã ngừng áp dụng',''):''}</li>`).join('')||'<li class="mut">Chưa có sự kiện</li>'}</ul>
   ${isAdmin()?verifyForm(id,e):''}</div>`;
  if(isAdmin()){const b=$('#lgvb');if(b)b.onclick=async()=>{
    try{await A('/api/admin/legal/verify/'+id,{body:{status:$('#lgvs').value,official_source_url:$('#lgvu').value,official_source_name:$('#lgvn').value,note:$('#lgvt').value,confirm_compared:$('#lgvc').checked}});alert('Đã ghi nhận xác minh');detail(id)}catch(x){alert(x.message)}}}
}
function verifyForm(id,e){
  const st=['Còn hiệu lực','Có hiệu lực một phần','Chưa có hiệu lực','Hết hiệu lực toàn bộ','Hết hiệu lực một phần','Đã được thay thế','Đã bị bãi bỏ','Tạm ngưng hiệu lực'];
  return `<h3>Xác minh văn bản (người có thẩm quyền)</h3><p class="small mut">Hệ thống không tự đối chiếu được với nguồn chính thức. Bạn xác nhận đã tự đối chiếu và dán đường dẫn nguồn; việc này được ghi vào nhật ký.</p>
  <div class="filters"><select id="lgvs">${st.map(s=>`<option>${s}</option>`).join('')}</select><input id="lgvu" placeholder="https://vbpl.vn/… hoặc *.gov.vn" style="min-width:280px"><input id="lgvn" placeholder="Tên nguồn (tuỳ chọn)"><input id="lgvt" placeholder="Ghi chú (tuỳ chọn)"></div>
  <label><input type="checkbox" id="lgvc"> Tôi xác nhận đã đối chiếu văn bản này với nguồn chính thức nêu trên</label> <button id="lgvb" class="sm">Ghi nhận xác minh</button>`;
}

async function quality(){
  const box=$('#lg');box.innerHTML='Đang tải…';
  const f=new URLSearchParams(location.hash.split('?')[1]||'');
  const q=await A('/api/admin/legal/quality?'+new URLSearchParams({severity:f.get('severity')||'',code:f.get('code')||'',state:f.get('state')||'open',limit:300}));
  const s=q.summary,sev=s.open_by_severity;
  box.innerHTML=`<div class="stats">${Object.keys(SEV).map(k=>`<div class="stat"><b>${sev[k]}</b><span>${SEV[k][0]}</span></div>`).join('')}<div class="stat"><b>${s.docs_verified}/${s.docs_total}</b><span>đã xác minh nguồn chính thức</span></div><div class="stat"><b>${s.waived}</b><span>chấp nhận có lý do</span></div></div>
  <div class="row" style="margin:10px 0"><button id="lgrun">Chạy kiểm tra ngay</button><a class="btn sec" href="${BASE}/api/admin/legal/quality/report.md">Tải báo cáo (.md)</a></div>
  <div class="card tw"><table><tr><th>Mã</th><th>Mô tả</th><th>Mức</th><th>Số lượng</th></tr>${Object.entries(s.open_by_code).map(([k,v])=>`<tr><td><a href="#/legal?tab=quality&code=${k}">${k}</a></td><td>${esc(v.title)}</td><td>${badge(SEV[v.severity][0],SEV[v.severity][1])}</td><td>${v.count}</td></tr>`).join('')||'<tr><td colspan="4">Không có lỗi đang mở</td></tr>'}</table></div>
  <h2>Danh sách lỗi ${f.get('code')?'– '+esc(f.get('code'))+' <a class="small" href="#/legal?tab=quality">(bỏ lọc)</a>':''}</h2>
  <div class="card tw"><table><tr><th>Mức</th><th>Mã</th><th>Văn bản</th><th>Vấn đề</th><th></th></tr>${q.issues.map(i=>`<tr><td>${badge(SEV[i.severity][0],SEV[i.severity][1])}</td><td class="small">${i.code}</td><td>${i.doc_id?`<a href="#/doc/${i.doc_id}">${esc(i.so_hieu)}</a>`:'—'}</td><td class="small">${esc(i.message)}</td><td>${i.severity!=='critical'?`<button class="sm sec" data-w="${i.id}">Chấp nhận…</button>`:''}</td></tr>`).join('')||'<tr><td colspan="5">Trống</td></tr>'}</table></div>
  <p class="small mut">Hiển thị tối đa 300 lỗi, nghiêm trọng nhất trước. "Chấp nhận" bắt buộc ghi lý do và được lưu nhật ký; lỗi nghiêm trọng không được bỏ qua.</p>`;
  $('#lgrun').onclick=async()=>{$('#lgrun').textContent='Đang kiểm tra…';try{await A('/api/admin/legal/quality/run',{body:{}});quality()}catch(e){alert(e.message)}};
  box.querySelectorAll('button[data-w]').forEach(b=>b.onclick=async()=>{const n=prompt('Lý do chấp nhận lỗi này (bắt buộc):');if(!n)return;try{await A('/api/admin/legal/quality/issues/'+b.dataset.w,{body:{state:'waived',note:n}});quality()}catch(e){alert(e.message)}});
}

async function rels(){
  const box=$('#lg');box.innerHTML='Đang tải…';
  const r=await A('/api/admin/legal/relationships?state=unconfirmed');
  box.innerHTML=`<div class="warn">Các quan hệ dưới đây được <b>hệ thống gợi ý từ chính tiêu đề văn bản</b> (vd. "Sửa đổi, bổ sung một số điều của Nghị định số …"). Chúng chưa có giá trị pháp lý cho tới khi bạn đối chiếu và <b>xác nhận</b>; chỉ quan hệ đã xác nhận mới làm thay đổi kết quả hiệu lực. Từ chối sẽ được ghi nhớ, lần gợi ý sau không đề xuất lại.</div>
  <div class="row"><button id="lgd">Gợi ý lại từ tiêu đề</button><span class="small mut" id="lgdm"></span></div>
  <div class="card tw" style="margin-top:10px"><table><tr><th>Văn bản</th><th>Quan hệ</th><th>Văn bản đích</th><th>Bằng chứng trong tiêu đề</th><th></th></tr>${r.map(x=>`<tr><td><a href="#/doc/${x.from_doc}">${esc(x.from_so)}</a></td><td>${esc(x.rel_type)}${x.article_ref?'<br><span class="small">'+esc(x.article_ref)+'</span>':''}</td><td><a href="#/doc/${x.to_doc}">${esc(x.to_so)}</a></td><td class="small">…${esc(x.evidence||'')}…</td><td style="white-space:nowrap"><button class="sm" data-a="${x.id}">Xác nhận</button> <button class="sm sec" data-r="${x.id}">Từ chối</button></td></tr>`).join('')||'<tr><td colspan="5">Không còn quan hệ chờ xác nhận</td></tr>'}</table></div>`;
  const act=(id,decision)=>async()=>{const note=prompt(decision==='accept'?'Ghi chú nguồn đối chiếu (tuỳ chọn):':'Lý do từ chối (tuỳ chọn):')??null;if(note===null)return;try{await A(`/api/admin/legal/relationships/${id}/review`,{body:{decision,note}});rels()}catch(e){alert(e.message)}};
  box.querySelectorAll('button[data-a]').forEach(b=>b.onclick=act(b.dataset.a,'accept'));box.querySelectorAll('button[data-r]').forEach(b=>b.onclick=act(b.dataset.r,'reject'));
  $('#lgd').onclick=async()=>{try{const d=await A('/api/admin/legal/relationships/derive',{body:{}});$('#lgdm').textContent=`Tạo mới ${d.created}; ${d.unresolved.length} số hiệu được viện dẫn chưa có trong CSDL`;if(d.created)rels()}catch(e){alert(e.message)}};
}

const VERDICT={KHOP_HOAN_TOAN:['Khớp hoàn toàn','b-ok'],KHOP_GAN_DUNG:['Khớp gần đúng – cần xem','b-unv'],KHAC_BIET:['Có khác biệt','b-bad']};
const ST={IDENTICAL:'Giống hệt',MINOR:'Khác nhỏ',DIFFERENT:'Khác',MISSING_IN_DB:'Thiếu trong CSDL',MISSING_IN_OFFICIAL:'Không có trong bản chính thức'};
async function recon(){
  const box=$('#lg');box.innerHTML='Đang tải…';
  const [cov,docs]=await Promise.all([A('/api/admin/legal/reconcile/coverage'),A('/api/legal/as-of?date='+today())]);
  box.innerHTML=`<div class="warn">Dán <b>toàn văn bản chính thức</b> (mỗi điều bắt đầu bằng dòng "Điều N. Tiêu đề") lấy từ nguồn chính thức và nhập đường dẫn của nó. Hệ thống <b>chỉ so sánh</b> từng điều và lưu biên bản; <b>không tự đánh dấu "đã xác minh"</b>. Đã có biên bản "khớp hoàn toàn": <b>${cov.reconciled_exact}/${cov.total}</b> văn bản. Lưu ý dữ liệu hiện có: ${cov.articles_with_stray_headings} điều bị dính tiêu đề Chương/Mục ở cuối (đã được bỏ qua khi so sánh).</div>
  <div class="card"><div class="row"><label>Văn bản <select id="rcd">${docs.items.map(d=>`<option value="${d.id}">${esc(d.so_hieu)}</option>`).join('')}</select></label>
  <label style="flex:1">Đường dẫn nguồn chính thức <input id="rcu" style="width:100%" placeholder="https://vbpl.vn/…"></label><label>Tên nguồn <input id="rcn" placeholder="vd. Cổng VBPL"></label></div>
  <label class="small">Toàn văn bản chính thức<br><textarea id="rct" rows="9" style="width:100%"></textarea></label><div class="row"><button id="rcb">So sánh</button><span class="small mut" id="rcm"></span></div></div><div id="rcr"></div>
  <h2>Biên bản gần đây</h2><div class="card tw" id="rch"></div>`;
  const hist=async()=>{const r=await A('/api/admin/legal/reconcile/runs');$('#rch').innerHTML='<table><tr><th>Lúc</th><th>Văn bản</th><th>Kết quả</th><th>Giống/Nhỏ/Khác/Thiếu</th><th>Người</th></tr>'+(r.map(x=>`<tr><td class="small">${esc(x.created_at.slice(0,16).replace('T',' '))}</td><td>${esc(x.so_hieu)}</td><td>${badge(VERDICT[x.verdict][0],VERDICT[x.verdict][1])}</td><td class="small">${x.n_identical}/${x.n_minor}/${x.n_different}/${x.n_missing_db+x.n_missing_official}</td><td class="small">${esc(x.by_user||'')}</td></tr>`).join('')||'<tr><td colspan="5">Chưa có</td></tr>')+'</table>'};hist();
  $('#rcb').onclick=async()=>{$('#rcm').textContent='Đang so sánh…';try{const r=await A('/api/admin/legal/reconcile/'+$('#rcd').value,{body:{official_text:$('#rct').value,source_url:$('#rcu').value,source_name:$('#rcn').value}});$('#rcm').textContent='';
    $('#rcr').innerHTML=`<div class="card"><h3 style="margin-top:0">${badge(VERDICT[r.verdict][0],VERDICT[r.verdict][1])} ${r.n_identical} giống · ${r.n_minor} khác nhỏ · ${r.n_different} khác · ${r.n_missing_db} thiếu trong CSDL · ${r.n_missing_official} không có trong bản chính thức</h3><p class="small mut">${esc(r.note)}</p>
    <div class="tw"><table><tr><th>Điều</th><th>Kết quả</th><th>Độ giống</th><th>Khác biệt đầu tiên (CSDL → chính thức)</th></tr>${r.items.filter(i=>i.status!=='IDENTICAL').map(i=>`<tr><td>${esc(i.art_no)}</td><td>${esc(ST[i.status])}</td><td>${i.similarity==null?'—':(i.similarity*100).toFixed(1)+'%'}</td><td class="small">${i.diff.slice(0,3).map(d=>`<code>${esc(d.db||'∅')}</code> → <code>${esc(d.official||'∅')}</code>`).join('<br>')}</td></tr>`).join('')||'<tr><td colspan="4">Mọi điều giống hệt</td></tr>'}</table></div></div>`;hist()}catch(e){$('#rcm').textContent='';alert(e.message)}};
}
async function dates(){
  const box=$('#lg');box.innerHTML='Đang tải…';
  const r=await A('/api/admin/legal/dates');
  box.innerHTML=`<div class="warn">Ngày hiệu lực dưới đây được <b>trích từ chính nguyên văn</b> ("… này có hiệu lực thi hành từ ngày …") cho các văn bản đang thiếu ngày. Chỉ là gợi ý: chấp nhận sau khi bạn đã đối chiếu nguồn chính thức; văn bản có thể có nhiều mốc hiệu lực cho từng phần.</div>
  <div class="row"><button id="dsb">Quét lại</button><span class="small mut" id="dsm"></span></div>
  <div class="card tw" style="margin-top:10px"><table><tr><th>Văn bản</th><th>Ngày gợi ý</th><th>Điều</th><th>Trích nguyên văn</th><th></th></tr>${r.map(x=>`<tr><td><a href="#/doc/${x.doc_id}">${esc(x.so_hieu)}</a></td><td><b>${fmt(x.date)}</b></td><td>${esc(x.art_no||'')}</td><td class="small">…${esc(x.evidence)}…</td><td style="white-space:nowrap"><button class="sm" data-a="${x.id}">Chấp nhận</button> <button class="sm sec" data-r="${x.id}">Bỏ qua</button></td></tr>`).join('')||'<tr><td colspan="5">Không có gợi ý chờ duyệt</td></tr>'}</table></div>`;
  const act=(id,d)=>async()=>{const note=prompt(d==='accept'?'Ghi chú (đã đối chiếu nguồn nào) – bắt buộc:':'Lý do bỏ qua – bắt buộc:');if(!note)return;try{await A('/api/admin/legal/dates/'+id,{body:{decision:d,note}});dates()}catch(e){alert(e.message)}};
  box.querySelectorAll('button[data-a]').forEach(b=>b.onclick=act(b.dataset.a,'accept'));box.querySelectorAll('button[data-r]').forEach(b=>b.onclick=act(b.dataset.r,'reject'));
  $('#dsb').onclick=async()=>{const d=await A('/api/admin/legal/dates/suggest',{body:{}});$('#dsm').textContent='Gợi ý mới: '+d.new;if(d.new)dates()};
}
})();
