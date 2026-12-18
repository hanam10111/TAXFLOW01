// TaxAI V2 – Đợt 5: Tổng quan (dashboard), duyệt công thức, sao lưu, sức khỏe hệ thống, phân quyền.
// Dùng các hàm có sẵn của trang: $, app, api, esc, fmt, ME. Mọi số liệu lấy từ API thật.
(function(){
const BASE=(document.currentScript&&document.currentScript.src?new URL(document.currentScript.src).pathname:'/static/platform-v2.js').replace(/\/static\/platform-v2\.js.*$/,'');
const A=(u,o)=>api(BASE+u,o);
const RANK={user:0,legal_reviewer:1,data_admin:2,super_admin:3};
const rk=()=>ME?RANK[ME.role]||0:-1;
let TAB='dash';
const err=e=>`<div class="warn" style="color:var(--bad)">${esc(e.message||e)}</div>`;
const nf=v=>v==null?'—':String(v).replace(/\B(?=(\d{3})+(?!\d))/g,'.');
const dt=s=>s?esc(String(s).replace('T',' ').replace('Z','')):'—';
const LV={bad:['#fdecea','#b3261e','⛔'],warn:['#fff4e0','#8a5a00','⚠️'],info:['#e8f0fe','#1a4aa8','ℹ️'],ok:['#e6f4ea','#1e6b34','✅']};
const kpi=(label,val,sub,href)=>`<div class="card" style="padding:12px;${href?'cursor:pointer':''}" ${href?`onclick="location.hash='${href}'"`:''}><div class="small mut">${esc(label)}</div><div style="font-size:26px;font-weight:700;color:var(--navy)">${val}</div><div class="small mut">${sub||''}</div></div>`;
const alertRow=a=>{const c=LV[a.level]||LV.info;return `<div style="background:${c[0]};color:${c[1]};padding:8px 12px;border-radius:8px;margin:6px 0">${c[2]} ${esc(a.text)} ${a.link?`<a href="${esc(a.link)}">xem →</a>`:''}</div>`};

window.platformPageImpl=async function(prm){
  if(!ME){app.innerHTML='<div class="card">Hãy đăng nhập để xem tổng quan.</div>';return}
  TAB=prm.get('tab')||TAB;
  const tabs=[['dash','Tổng quan'],['formulas','Công thức']];
  if(rk()>=2)tabs.push(['system','Hệ thống']);
  if(rk()>=3)tabs.push(['backup','Sao lưu']);
  tabs.push(['rbac','Phân quyền']);
  if(!tabs.some(t=>t[0]===TAB))TAB='dash';
  app.innerHTML=`<h1>Tổng quan & vận hành</h1><div class="tabs">${tabs.map(t=>`<button class="${t[0]===TAB?'on':''}" onclick="location.hash='#/platform?tab=${t[0]}'">${t[1]}</button>`).join('')}</div><div id="pf"><div class="card">Đang tải…</div></div>`;
  try{await({dash,formulas,system,backup,rbac}[TAB])()}catch(e){$('#pf').innerHTML=err(e)}
};

async function dash(){
  const d=await A('/api/platform/dashboard'),L=d.legal,F=d.formulas,O=d.forms,I=d.ai;
  const st=Object.entries(L.by_status).map(([k,v])=>`<tr><td>${esc(k)}</td><td style="text-align:right">${nf(v)}</td></tr>`).join('');
  const md=Object.entries(I.by_mode).map(([k,v])=>`<tr><td>${esc(k)}</td><td style="text-align:right">${nf(v)}</td></tr>`).join('')||'<tr><td class="mut" colspan=2>Chưa có câu hỏi nào</td></tr>';
  $('#pf').innerHTML=`
  <p class="small mut">Số liệu tính trực tiếp từ cơ sở dữ liệu, tại ngày ${esc(d.as_of)}.</p>
  <h3>Cảnh báo</h3>${d.alerts.length?d.alerts.map(alertRow).join(''):'<div style="background:#e6f4ea;color:#1e6b34;padding:8px 12px;border-radius:8px">✅ Không có cảnh báo.</div>'}
  <h3>Pháp luật</h3><div class="grid">
   ${kpi('Tổng số văn bản',nf(L.total),`${nf(L.articles)} điều · ${nf(L.relationships)} quan hệ`,'#/docs')}
   ${kpi('Đã xác minh',nf(L.verified),'do người xác minh','#/legal')}
   ${kpi('Chưa xác minh',nf(L.unverified),'cần quản trị viên pháp lý','#/legal')}
   ${kpi('Thiếu ngày hiệu lực',nf(L.without_effective_date),'không xác định được hiệu lực','#/legal')}
   ${kpi('Mới nhập 30 ngày',nf(L.recently_added_30d),'văn bản','#/updates')}</div>
  <h3>Biểu mẫu & công thức</h3><div class="grid">
   ${kpi('Mã biểu mẫu trong danh mục',nf(O.catalog_codes),'quét từ văn bản','#/filing?tab=catalog')}
   ${kpi('Mẫu có cấu trúc',nf(O.templates),`${nf(O.templates_approved)} đã duyệt · ${nf(O.templates_draft)} nháp`,'#/filing?tab=design')}
   ${kpi('Hồ sơ đã lập',nf(O.filings),`${nf(O.filings_final)} đã chốt`,'#/filing')}
   ${kpi('Công thức đang áp dụng',nf(F.in_force_today),`trên ${nf(F.versions)} phiên bản`,'#/platform?tab=formulas')}
   ${kpi('Công thức đã duyệt',nf(F.approved),`${nf(F.unapproved)} chưa duyệt`,'#/platform?tab=formulas')}
   ${kpi('Lượt tính đã lưu',nf(F.runs),'',null)}</div>
  <h3>Trợ lý AI</h3><div class="grid">
   ${kpi('Câu hỏi',nf(I.questions),`${nf(I.questions_7d)} trong 7 ngày`,'#/ai')}
   ${kpi('Không có căn cứ',nf(I.no_basis),'hệ thống từ chối trả lời',null)}
   ${kpi('Bước agent đã ghi',nf(I.agent_tasks),`${nf(I.agent_failed)} không thành công`,null)}</div>
  <div style="display:grid;gap:12px;grid-template-columns:repeat(auto-fit,minmax(280px,1fr));margin-top:12px">
   <div class="card tw"><b>Văn bản theo trạng thái</b><table>${st}</table></div>
   <div class="card tw"><b>Câu trả lời theo cách xử lý</b><table>${md}</table></div></div>
  ${d.users?`<div class="card tw" style="margin-top:12px"><b>Người dùng</b>: ${nf(d.users.total)} · ${Object.entries(d.users.by_role).map(([k,v])=>`${esc(k)} ${v}`).join(' · ')}</div>`:''}
  <h3>${d.users?'Hoạt động gần đây (toàn hệ thống)':'Hoạt động của bạn'}</h3><div class="card tw"><table><tr><th>Thời gian</th>${d.users?'<th>Người dùng</th>':''}<th>Thao tác</th><th>Đối tượng</th></tr>${d.activity.map(a=>`<tr><td>${dt(a.at)}</td>${d.users?`<td>${esc(a.email||'hệ thống')}</td>`:''}<td>${esc(a.action)}</td><td>${esc(a.target||'')}</td></tr>`).join('')||'<tr><td colspan=4 class="mut">Chưa có hoạt động</td></tr>'}</table></div>`;
}

async function formulas(){
  const r=await A('/api/calc/registry');const can=rk()>=1;
  $('#pf').innerHTML=`<div class="warn">Công thức chỉ được coi là <b>đã duyệt</b> khi người có thẩm quyền đã đối chiếu với văn bản căn cứ và với một phép tính độc lập. Chưa duyệt → mọi kết quả mang nhãn <b>THAM KHẢO</b>. ${can?'':'Bạn chỉ có quyền xem.'}</div>
  <div class="card tw"><table><tr><th>Công thức</th><th>Phiên bản</th><th>Hiệu lực</th><th>Căn cứ</th><th>Trạng thái</th><th></th></tr>${r.items.map((f,i)=>`<tr><td><b>${esc(f.title)}</b><div class="small mut">${esc(f.formula_id)}</div></td><td>v${f.version}</td><td>${esc(f.valid_from||'—')} → ${esc(f.valid_to||'nay')}</td>
   <td class="small">${f.citations.map(c=>esc(c.so_hieu)+(c.art_no?' Đ.'+esc(c.art_no):'')).join('<br>')||'—'}</td>
   <td>${f.drift?'<span class="badge b-bad">Bị sửa lặng lẽ – chặn</span>':f.approved_by?`<span class="badge b-ok">Đã duyệt</span><div class="small mut">${esc(f.approved_by)}<br>${dt(f.approved_at)}</div>`:'<span class="badge b-unv">Chưa duyệt</span>'}</td>
   <td>${can&&!f.drift?(f.approved_by?`<button onclick="platRevoke(${i})">Thu hồi</button>`:`<button onclick="platApprove(${i})">Duyệt…</button>`):''} <button onclick="platHist(${i})">Chi tiết</button></td></tr><tr id="fh${i}" style="display:none"><td colspan=6></td></tr>`).join('')}</table></div>
  ${r.legacy_float&&r.legacy_float.length?`<div class="warn">Còn ${r.legacy_float.length} công thức cũ chưa chuyển sang bộ tính Decimal có phiên bản (chỉ tham khảo): ${r.legacy_float.map(esc).join(', ')}.</div>`:''}`;
  window._plf=r.items;
}
window.platHist=i=>{const f=window._plf[i],tr=$('#fh'+i);tr.style.display=tr.style.display==='none'?'':'none';
  tr.firstElementChild.innerHTML=`<div class="small"><b>Công thức:</b> <code>${esc(f.formula_text||'')}</code><br><b>Điều kiện:</b> ${esc(JSON.stringify(f.conditions||''))}<br><b>Giả định:</b> ${(f.assumptions||[]).map(esc).join('; ')||'—'}<br><b>Ngoại lệ:</b> ${(f.exceptions||[]).map(esc).join('; ')||'—'}<br><b>Lịch sử duyệt:</b> ${f.history.map(h=>`${dt(h.at)} · ${esc(h.event)} · ${esc(h.by_user)} · ${esc(h.note||'')}`).join('<br>')||'chưa có'}</div>`};
window.platApprove=async i=>{const f=window._plf[i];
  const note=prompt(`Duyệt "${f.title}" v${f.version}.\nGhi rõ: đã đối chiếu với văn bản nào (điều/khoản) và bằng phép tính độc lập nào?`);if(!note||!note.trim())return;
  if(!confirm('Xác nhận: bạn ĐÃ đối chiếu kết quả của công thức này với một phép tính độc lập (không phải do chính công thức tạo ra)?'))return;
  try{await A('/api/admin/calc/approve',{body:{formula_id:f.formula_id,version:f.version,note,confirm_tested:true}});await formulas()}catch(e){alert(e.message)}};
window.platRevoke=async i=>{const f=window._plf[i];const note=prompt(`Thu hồi duyệt "${f.title}" v${f.version}. Lý do (bắt buộc):`);if(!note||!note.trim())return;
  try{await A('/api/admin/calc/revoke',{body:{formula_id:f.formula_id,version:f.version,note}});await formulas()}catch(e){alert(e.message)}};

async function system(){
  const [h,e]=await Promise.all([A('/api/platform/health'),A('/api/platform/events?limit=30')]);
  const c={ok:'ok',warn:'warn',bad:'bad',info:'info'};
  $('#pf').innerHTML=`<p>Phiên bản <b>${esc(h.version)}</b> · CSDL ${nf(Math.round(h.db_size/1024))} KB · cấu trúc v${h.migrations}</p>
  <div class="card tw"><table><tr><th>Hạng mục</th><th>Kết quả</th><th>Chi tiết</th></tr>${h.checks.map(x=>`<tr><td>${esc(x.check)}</td><td>${(LV[c[x.level]]||LV.info)[2]}</td><td>${esc(x.detail)}</td></tr>`).join('')}</table></div>
  <h3>Lỗi & sự kiện hệ thống gần đây</h3><div class="card tw"><table><tr><th>Thời gian</th><th>Mức</th><th>Nội dung</th><th></th></tr>${e.events.map(v=>`<tr><td>${dt(v.at)}</td><td>${esc(v.level)}</td><td>${esc(v.message)}</td><td>${rk()>=3?`<button onclick="platEv(${v.id})">Chi tiết</button>`:''}</td></tr>`).join('')||'<tr><td colspan=4 class="mut">Chưa có lỗi nào được ghi nhận 🎉</td></tr>'}</table></div><pre id="evd" class="tpre" style="display:none;white-space:pre-wrap"></pre>`;
}
window.platEv=async i=>{try{const v=await A('/api/platform/events/'+i);const p=$('#evd');p.style.display='';p.textContent=v.message+'\n\n'+(v.detail||'')}catch(e){alert(e.message)}};

async function backup(){
  const b=await A('/api/admin/backups');
  $('#pf').innerHTML=`<div class="warn">Sao lưu tự động: <b>${b.auto.running?'đang chạy':'đã tắt'}</b> (mỗi ${esc(b.auto.hours)} giờ, giữ ${esc(b.auto.keep)} bản tự động; bản thủ công và bản trước nâng cấp cấu trúc không bao giờ bị xóa tự động).${b.auto.last_error?` <b style="color:var(--bad)">Lỗi lần gần nhất: ${esc(b.auto.last_error)}</b>`:''}<br>
  Bản sao lưu chứa cả tài khoản và hội thoại: hãy cất giữ cẩn thận. <b>Khôi phục thật</b> làm bằng dòng lệnh khi dịch vụ đã dừng (xem HUONG-DAN-SAO-LUU-KHOI-PHUC.md); ở đây chỉ <b>khôi phục thử</b> để chứng minh bản sao lưu dùng được.</div>
  <button onclick="platBk()">Tạo bản sao lưu ngay</button> <span id="bkm" class="small mut"></span>
  <div class="card tw" style="margin-top:8px"><table><tr><th>Tên</th><th>Loại</th><th>Dung lượng</th><th>Thời điểm</th><th></th></tr>${b.backups.map(x=>`<tr><td class="small">${esc(x.name)}</td><td>${esc(x.kind)}</td><td>${nf(Math.round(x.size/1024))} KB</td><td>${dt(x.mtime)}</td><td><button onclick="platVer('${x.name}',0)">Kiểm tra</button> <button onclick="platVer('${x.name}',1)">Khôi phục thử</button> <a href="${BASE}/api/admin/backups/download?name=${encodeURIComponent(x.name)}">Tải về</a></td></tr>`).join('')||'<tr><td colspan=5 class="mut">Chưa có bản sao lưu</td></tr>'}</table></div><div id="bkr"></div>`;
}
window.platBk=async()=>{$('#bkm').textContent='Đang sao lưu…';try{const r=await A('/api/admin/backups',{body:{}});await backup();$('#bkm').textContent='Đã tạo '+r.name}catch(e){$('#bkm').textContent='';alert(e.message)}};
window.platVer=async(n,t)=>{$('#bkr').innerHTML='<div class="card">Đang kiểm tra…</div>';try{const r=await A('/api/admin/backups/'+(t?'restore-test':'verify'),{body:{name:n}});
  $('#bkr').innerHTML=`<div class="card tw"><b>${t?'Khôi phục thử':'Kiểm tra'}: ${esc(n)} → ${r.ok?'<span class="badge b-ok">ĐẠT</span>':'<span class="badge b-bad">KHÔNG ĐẠT</span>'}</b><table>${r.checks.map(c=>`<tr><td>${c.ok?'✅':'❌'} ${esc(c.check)}</td><td class="small">${esc(c.detail||'')}</td></tr>`).join('')}</table>${r.note?`<p class="small">${esc(r.note)}</p>`:''}${r.tables&&Object.keys(r.tables).length?`<table><tr><th>Bảng</th><th>Bản sao lưu</th><th>Hiện tại</th></tr>${Object.entries(r.tables).map(([k,v])=>`<tr><td>${esc(k)}</td><td>${nf(v.backup)}</td><td>${nf(v.live)}</td></tr>`).join('')}</table>`:''}</div>`}catch(e){$('#bkr').innerHTML=err(e)}};

async function rbac(){
  const r=await A('/api/platform/rbac');
  const own=r.endpoints;
  $('#pf').innerHTML=`<p>Bạn đang là <b>${esc(r.me.role)}</b> (${esc(r.me.email)}). Danh sách dưới đây được đọc trực tiếp từ các đường dẫn API đang chạy, không phải bảng viết tay.</p>
  ${r.roles.map(k=>`<div class="card tw" style="margin:8px 0"><b>${esc(k)}</b> — ${esc(r.meaning[k]||'')}<div class="small mut">${k==='user'?'Mọi người dùng đăng nhập; các chức năng cá nhân không cần quyền đặc biệt.':'Các API yêu cầu tối thiểu vai trò này:'}</div>${(own[k]||[]).length?`<div class="small" style="columns:2;margin-top:4px">${own[k].map(esc).join('<br>')}</div>`:''}</div>`).join('')}
  <p class="small mut">Vai trò <i>user</i> và <i>data_admin</i> do TaxFlow cấp (người dùng thường / quản trị). Hai vai trò <i>legal_reviewer</i> và <i>super_admin</i> được gán trong TaxAI bởi super_admin.</p>`;
}
})();
