// TaxAI Academy – bài học, luyện tập, kiểm tra, tiến độ, và (cho chuyên viên) ngân hàng câu hỏi.
// Dùng các hàm có sẵn của trang: $, app, api, esc, ME. Mọi nội dung lấy từ API thật; đáp án luôn do máy chủ chấm.
(function(){
const BASE=(document.currentScript&&document.currentScript.src?new URL(document.currentScript.src).pathname:'/static/academy-v2.js').replace(/\/static\/academy-v2\.js.*$/,'');
const A=(u,o)=>api(BASE+u,o);
const RANK={user:0,legal_reviewer:1,data_admin:2,super_admin:3};
const rk=()=>ME?RANK[ME.role]||0:-1;
const nf=v=>v==null?'—':String(v).replace(/\B(?=(\d{3})+(?!\d))/g,'.');
const pc=v=>Math.round((v||0)*100)+'%';
const err=e=>`<div class="warn" style="color:var(--bad)">${esc(e.message||e)}</div>`;
const KIND={mcq:'Trắc nghiệm',multi:'Nhiều đáp án',cloze:'Điền khuyết',calc:'Tính thuế',journal:'Định khoản',essay:'Tự luận'};
const STATUS={draft:'Nháp',review:'Chờ duyệt',approved:'Đã duyệt',rejected:'Bị từ chối',retired:'Đã gỡ'};
const TR={verified:['#e6f4ea','#1e6b34','✅ Đã xác minh'],reference:['#fff4e0','#8a5a00','⚠️ Tham khảo'],blocked:['#fdecea','#b3261e','⛔ Tạm ngừng']};
const trBadge=t=>{const c=TR[t.level]||TR.reference;return `<span class="badge" style="background:${c[0]};color:${c[1]}" title="${esc((t.reasons||[]).join('; '))}">${c[2]}</span>`};
let TAB='home',OV=null,QS={},EXAM=null,TOPICS=[];
const $$=s=>document.querySelectorAll(s);
const val=id=>{const e=document.getElementById(id);return e?e.value:''};

window.academyPageImpl=async function(prm){
  if(!ME){app.innerHTML='<h1>TaxAI Academy</h1><div class="card">Hãy đăng nhập để học và luyện tập.</div>';return}
  TAB=prm.get('tab')||TAB;
  const tabs=[['home','Tổng quan'],['lesson','Bài học'],['practice','Luyện tập'],['exam','Kiểm tra'],['stats','Tiến độ']];
  if(rk()>=1)tabs.push(['bank','Ngân hàng câu hỏi']);
  if(!tabs.some(t=>t[0]===TAB))TAB='home';
  app.innerHTML=`<h1>TaxAI Academy</h1><div class="tabs">${tabs.map(t=>`<button class="${t[0]===TAB?'on':''}" onclick="location.hash='#/academy?tab=${t[0]}'">${t[1]}</button>`).join('')}<a class="btn sec" href="#/learn" style="margin-left:auto">Thẻ ghi nhớ →</a></div><div id="ac"><div class="card">Đang tải…</div></div>`;
  try{OV=await A('/api/academy/overview');TOPICS=OV.topics||[];await({home,lesson,practice,exam,stats,bank}[TAB])(prm)}catch(e){$('#ac').innerHTML=err(e)}
};

// ---------------------------------------------------------------- Tổng quan
async function home(){
  const a=OV.available,tot=a.verified+a.reference;
  const kinds=Object.entries(OV.by_kind).map(([k,v])=>`<span class="badge">${esc(k)}: ${nf(v)}</span>`).join(' ')||'<span class="mut">chưa có</span>';
  $('#ac').innerHTML=`
  ${OV.note?`<div class="warn">${esc(OV.note)}</div>`:''}
  <div class="grid">
   <div class="card" style="padding:12px"><div class="small mut">Câu hỏi đã duyệt, sẵn sàng</div><div style="font-size:26px;font-weight:700;color:var(--navy)">${nf(tot)}</div><div class="small mut">${nf(a.verified)} đã xác minh · ${nf(a.reference)} tham khảo${a.blocked?` · ${nf(a.blocked)} tạm ngừng`:''}</div></div>
   <div class="card" style="padding:12px"><div class="small mut">Văn bản đã xác minh</div><div style="font-size:26px;font-weight:700;color:var(--navy)">${nf(OV.verified_docs)}/${nf(OV.total_docs)}</div><div class="small mut">câu hỏi lý thuyết tự sinh chỉ dùng văn bản đã xác minh</div></div>
   ${OV.pending_review!=null?`<div class="card" style="padding:12px;cursor:pointer" onclick="location.hash='#/academy?tab=bank'"><div class="small mut">Chờ chuyên viên duyệt</div><div style="font-size:26px;font-weight:700;color:var(--navy)">${nf(OV.pending_review)}</div><div class="small mut">nháp + chờ duyệt →</div></div>`:''}
  </div>
  <p>${kinds}</p>
  <div class="card"><b>Quy tắc của Academy</b><ul class="small">
   <li>Mọi câu hỏi đều gắn với điều khoản trong cơ sở dữ liệu; bấm vào phần «Căn cứ» sau khi trả lời để xem nguyên văn.</li>
   <li>Câu tính thuế do <b>Calculation Engine</b> tính (không phải AI tính nhẩm) và có lời giải từng bước.</li>
   <li>Nhãn <b>Đã xác minh</b> chỉ xuất hiện khi văn bản căn cứ đã được người có thẩm quyền xác minh với nguồn chính thức và còn hiệu lực. Nhãn <b>Tham khảo</b> nghĩa là chưa đủ điều kiện đó.</li>
   <li>Câu do người soạn phải được một người thứ hai duyệt mới đến tay người học. Tự luận do bạn tự đối chiếu bài mẫu và tự chấm.</li></ul></div>
  <div class="grid"><a class="tile" href="#/academy?tab=lesson"><b>Bài học</b><span>Giáo trình theo lĩnh vực, đọc nguyên văn điều khoản</span></a>
   <a class="tile" href="#/academy?tab=practice"><b>Luyện tập</b><span>6 dạng bài, giải thích và căn cứ pháp lý</span></a>
   <a class="tile" href="#/academy?tab=exam"><b>Kiểm tra</b><span>Làm bài có tính điểm, xem đáp án sau khi nộp</span></a>
   <a class="tile" href="#/academy?tab=stats"><b>Tiến độ</b><span>Điểm yếu theo chủ đề</span></a></div>`;
}

// ---------------------------------------------------------------- Bài học
async function lesson(prm){
  const aid=prm.get('art'),fld=prm.get('field');
  if(aid)return lessonView(+aid);
  if(fld!==null&&fld!==undefined)return courseView(fld);
  const c=await A('/api/academy/curriculum');
  $('#ac').innerHTML=`<div class="warn">${esc(c.note)}</div><div class="grid">${c.courses.map(x=>`<a class="tile" href="#/academy?tab=lesson&field=${encodeURIComponent(x.field||'')}"><b>${esc(x.title)}</b><span>${nf(x.documents)} văn bản · ${nf(x.articles)} điều · ${nf(x.verified_documents)} đã xác minh · ${nf(x.questions)} câu hỏi</span></a>`).join('')}</div>`;
}
async function courseView(f){
  const r=await A('/api/academy/course'+(f?'?field='+encodeURIComponent(f):''));
  $('#ac').innerHTML=`<p><a href="#/academy?tab=lesson">← Giáo trình</a> · <b>${esc(f||'Tất cả lĩnh vực')}</b> · ${nf(r.documents.length)} văn bản</p>`+(r.documents.map(d=>`<details class="card"><summary><b>${esc(d.so_hieu)}</b> ${d.verified?'<span class="badge b-ok">Đã xác minh</span>':'<span class="badge b-unv">Chưa xác minh</span>'} <span class="badge">${esc(d.effect_label)}</span><div class="small mut">${esc(d.title)}</div></summary>
   <div class="small" style="display:flex;flex-wrap:wrap;gap:6px;margin-top:8px">${d.articles.map(a=>`<a class="badge" href="#/academy?tab=lesson&art=${a.id}" title="${esc(a.title||'')}">Điều ${esc(a.art_no)}</a>`).join('')||'<span class="mut">Văn bản chưa tách được điều khoản</span>'}</div></details>`).join('')||'<div class="card mut">Không có văn bản.</div>');
}
async function lessonView(id){
  const r=await A('/api/academy/lesson/'+id);
  $('#ac').innerHTML=`<p><a href="javascript:history.back()">← Quay lại</a></p><div class="card"><h2>Điều ${esc(r.article.art_no)}. ${esc(r.article.title||'')}</h2>
   <p class="small"><b>${esc(r.document.so_hieu)}</b> — ${esc(r.document.title)} ${r.document.verified?'<span class="badge b-ok">Văn bản đã xác minh</span>':'<span class="badge b-unv">Văn bản chưa xác minh</span>'} <span class="badge">${esc(r.effect.label)}</span></p>
   ${(r.effect.warnings||[]).map(w=>`<div class="warn">${esc(w)}</div>`).join('')}
   <pre style="white-space:pre-wrap">${esc(r.article.body)}</pre>
   <div class="bar"><a class="btn sm" href="#/doc/${r.document.id}">Mở văn bản</a> <button class="sm sec" onclick="location.hash='#/ai?q='+encodeURIComponent('Giải thích Điều ${esc(r.article.art_no)} ${esc(r.document.so_hieu)}')">Hỏi AI</button> <a class="btn sm sec" href="#/academy?tab=practice">Luyện tập (${nf(r.questions)} câu gắn với điều này)</a></div></div>`;
}

// ---------------------------------------------------------------- Hiển thị & trả lời câu hỏi
const unitOf=q=>q.unit||'đồng';
function qBody(q,mode){
  let h='';
  if(q.kind==='mcq')h=q.options.map(o=>`<label style="display:block;margin:4px 0"><input type="radio" name="q${q.id}" value="${o.i}"> ${esc(o.text)}</label>`).join('');
  else if(q.kind==='multi')h='<div class="small mut">Chọn tất cả đáp án đúng.</div>'+q.options.map(o=>`<label style="display:block;margin:4px 0"><input type="checkbox" name="q${q.id}" value="${o.i}"> ${esc(o.text)}</label>`).join('');
  else if(q.kind==='cloze')h=`<input id="a${q.id}" style="width:100%;max-width:420px" placeholder="Điền phần còn thiếu" autocomplete="off">`;
  else if(q.kind==='calc')h=`<input id="a${q.id}" inputmode="decimal" style="width:100%;max-width:320px" placeholder="Nhập số tiền, ví dụ 1.234.567" autocomplete="off"> <span class="mut">${esc(unitOf(q))}</span>`;
  else if(q.kind==='journal')h=`<div class="small mut">Mỗi dòng: Nợ hoặc Có, số hiệu tài khoản, số tiền.</div><div id="j${q.id}">${jrow(q.id)}${jrow(q.id)}</div><button type="button" class="sm sec" onclick="ACD.addRow(${q.id})">+ Thêm dòng</button>`;
  else if(q.kind==='essay')h=`<textarea id="a${q.id}" rows="5" style="width:100%" placeholder="Viết câu trả lời của bạn rồi so sánh với bài mẫu"></textarea>`;
  return h;
}
const jrow=id=>`<div class="row" style="gap:6px;margin:4px 0;flex-wrap:wrap"><select class="js"><option>Nợ</option><option>Có</option></select><input class="ja" placeholder="TK, vd 111" style="width:110px"><input class="jm" inputmode="decimal" placeholder="Số tiền" style="width:150px"><button type="button" class="sm sec" onclick="this.parentNode.remove()" title="Xóa dòng">✕</button></div>`;
function qCard(q,i,mode){
  QS[q.id]=q;
  return `<div class="card" id="qc${q.id}"><div class="small mut">Câu ${i+1} · <span class="badge">${esc(q.kind_name)}</span> ${q.topic?`<span class="badge">${esc(q.topic)}</span>`:''}<span class="badge">${esc(q.level)}</span> ${mode==='exam'?'':trBadge(q.trust)}</div>
   <p style="white-space:pre-wrap;margin:8px 0"><b>${esc(q.stem)}</b></p>${qBody(q,mode)}
   <div class="bar" style="margin-top:8px"><button onclick="ACD.submit(${q.id},'${mode}')" id="sb${q.id}">${mode==='exam'?'Ghi nhận đáp án':'Kiểm tra'}</button></div><div id="rs${q.id}"></div></div>`;
}
function collect(q){
  if(q.kind==='mcq'){const c=document.querySelector(`input[name=q${q.id}]:checked`);return c?+c.value:null}
  if(q.kind==='multi')return [...document.querySelectorAll(`input[name=q${q.id}]:checked`)].map(c=>+c.value);
  if(q.kind==='journal')return [...document.querySelectorAll(`#j${q.id} .row`)].map(r=>({side:r.querySelector('.js').value,account:r.querySelector('.ja').value.trim(),amount:r.querySelector('.jm').value.trim()})).filter(l=>l.account||l.amount);
  return val('a'+q.id).trim();
}
const empty=a=>a==null||a===''||(Array.isArray(a)&&!a.length);
const optText=(q,i)=>{const o=(q.options||[]).find(x=>x.i===i);return o?o.text:String(i)};
function reveal(q,rv){
  if(!rv)return '';
  if(q.kind==='mcq')return `<div><b>Đáp án đúng:</b> ${esc(optText(q,rv.correct))}</div>`;
  if(q.kind==='multi')return `<div><b>Đáp án đúng:</b><ul>${rv.correct.map(i=>`<li>${esc(optText(q,i))}</li>`).join('')}</ul></div>`;
  if(q.kind==='cloze')return `<div><b>Đáp án đúng:</b> ${esc(rv.answers.join(' / '))}</div>`;
  if(q.kind==='calc')return `<div><b>Đáp án đúng:</b> ${nf(rv.value)} ${esc(unitOf(q))} <span class="small mut">(sai số cho phép ${esc(rv.tolerance)} đồng)</span></div>`;
  if(q.kind==='journal')return `<div><b>Định khoản đúng:</b><table><tr><th>Bên</th><th>Tài khoản</th><th style="text-align:right">Số tiền</th></tr>${rv.lines.map(l=>`<tr><td>${esc(l.side)}</td><td>${esc(l.account)}</td><td style="text-align:right">${nf(l.amount)}</td></tr>`).join('')}</table></div>`;
  if(q.kind==='essay')return `<div><b>Bài mẫu:</b><pre style="white-space:pre-wrap">${esc(rv.model)}</pre><b>Tiêu chí tự đối chiếu:</b><ul>${(rv.rubric||[]).map(x=>`<li>${esc(x)}</li>`).join('')}</ul></div>`;
  return '';
}
const basisHtml=b=>(b||[]).map(x=>`<details class="small"><summary>Căn cứ: <b>${esc(x.so_hieu)}, Điều ${esc(x.art_no)}</b></summary>${x.evidence?`<div class="mut">Trích: «${esc(Array.isArray(x.evidence)?x.evidence.join(' … '):x.evidence)}»</div>`:''}<pre style="white-space:pre-wrap">${esc(x.excerpt)}${(x.excerpt||'').length>=600?' …':''}</pre></details>`).join('');
function result(q,r){
  if(r.needs_self_grade)return `<div class="card" style="background:#f6f9ff;margin-top:8px">${reveal(q,r.reveal)}<div><b>Giải thích:</b> ${esc(r.explanation)}</div><p><b>Bạn tự chấm bài của mình:</b></p><div class="bar"><button class="sm sec" onclick="ACD.self(${q.id},0)">Chưa đạt</button><button class="sm sec" onclick="ACD.self(${q.id},0.5)">Đạt một phần</button><button class="sm" onclick="ACD.self(${q.id},1)">Đạt</button></div></div>`;
  const ok=r.score>=0.999,part=r.score>0&&!ok;
  const head=r.graded_by==='self'?`📝 Bạn tự chấm: ${pc(r.score)}`:ok?'✅ Chính xác':part?`🟡 Đúng một phần (${pc(r.score)})`:'❌ Chưa đúng';
  return `<div class="card" style="margin-top:8px;background:${ok?'#e6f4ea':part?'#fff8e1':'#fdecea'}"><b>${head}</b>${reveal(q,r.reveal)}<div style="white-space:pre-wrap"><b>Giải thích:</b> ${esc(r.explanation||'')}</div>${basisHtml(r.basis)}</div>`;
}
const ACD=window.ACD={
  addRow(id){document.getElementById('j'+id).insertAdjacentHTML('beforeend',jrow(id))},
  async submit(id,mode){
    const q=QS[id],a=collect(q);
    if(empty(a)&&q.kind!=='journal'){$('#rs'+id).innerHTML='<div class="warn">Hãy trả lời trước khi kiểm tra.</div>';return}
    if(q.kind==='journal'&&!a.length){$('#rs'+id).innerHTML='<div class="warn">Hãy nhập ít nhất một dòng định khoản.</div>';return}
    q._ans=a;q._t0=q._t0||Date.now();
    try{
      const r=await A('/api/academy/answer',{body:{question_id:id,answer:a,exam_id:mode==='exam'&&EXAM?EXAM:undefined}});
      if(mode==='exam'){$('#rs'+id).innerHTML='<div class="small" style="color:var(--ok,#1e6b34)">✔ Đã ghi nhận. Đáp án sẽ hiện sau khi nộp bài.</div>';$('#sb'+id).disabled=true;$$(`#qc${id} input,#qc${id} textarea,#qc${id} select`).forEach(e=>e.disabled=true);return}
      $('#rs'+id).innerHTML=result(q,r);
      if(!r.needs_self_grade){$('#sb'+id).disabled=true;$$(`#qc${id} input,#qc${id} textarea,#qc${id} select`).forEach(e=>e.disabled=true)}
    }catch(e){$('#rs'+id).innerHTML=err(e)}
  },
  async self(id,s){
    try{const r=await A('/api/academy/answer',{body:{question_id:id,answer:QS[id]._ans,self_score:s}});r.reveal=null;$('#rs'+id).innerHTML=result(QS[id],{...r,explanation:'',basis:[]});$('#sb'+id).disabled=true}catch(e){$('#rs'+id).innerHTML=err(e)}
  },
  async finish(){
    if(!confirm('Nộp bài? Sau khi nộp bạn sẽ không sửa được câu trả lời.'))return;
    try{const r=await A(`/api/academy/exams/${EXAM}/finish`,{body:{}});EXAM=null;examResult(r)}catch(e){$('#ac').insertAdjacentHTML('afterbegin',err(e))}
  },
};

// ---------------------------------------------------------------- Luyện tập
async function practice(prm){
  const t=prm.get('topic')||'';
  $('#ac').innerHTML=`<div class="card"><div class="row" style="flex-wrap:wrap;gap:8px">
   <select id="pt"><option value="">Mọi chủ đề</option>${TOPICS.map(x=>`<option ${x===t?'selected':''}>${esc(x)}</option>`).join('')}</select>
   <select id="pk"><option value="">Mọi dạng bài</option>${Object.entries(KIND).map(([k,v])=>`<option value="${k}">${v}</option>`).join('')}</select>
   <select id="pl"><option value="">Mọi mức độ</option><option>Dễ</option><option>Trung bình</option><option>Khó</option></select>
   <select id="pn"><option>5</option><option selected>10</option><option>20</option></select>
   <label class="small"><input type="checkbox" id="pv" checked> Chỉ nội dung đã xác minh</label>
   <label class="small"><input type="checkbox" id="pw"> Luyện chủ đề yếu</label>
   <button onclick="ACD.start()">Bắt đầu</button></div>
   ${OV.available.verified?'':'<div class="warn">Hiện chưa có câu hỏi nào đạt mức «Đã xác minh» (văn bản/công thức căn cứ chưa được xác minh). Bỏ chọn «Chỉ nội dung đã xác minh» để luyện ở chế độ <b>tham khảo</b> – kiến thức vẫn bám sát nguyên văn nhưng chưa được người có thẩm quyền xác nhận.</div>'}</div><div id="pq"></div>`;
  ACD.start=async()=>{
    QS={};$('#pq').innerHTML='<div class="card">Đang chuẩn bị…</div>';
    try{
      const r=await A('/api/academy/practice',{body:{topic:val('pt'),kind:val('pk'),level:val('pl'),n:+val('pn'),include_reference:!$('#pv').checked,weak:$('#pw').checked}});
      $('#pq').innerHTML=(r.note?`<div class="warn">${esc(r.note)}</div>`:'')+r.questions.map((q,i)=>qCard(q,i,'practice')).join('');
    }catch(e){$('#pq').innerHTML=err(e)}
  };
  if(prm.get('go'))ACD.start();
}

// ---------------------------------------------------------------- Kiểm tra
async function exam(){
  EXAM=null;QS={};
  $('#ac').innerHTML=`<div class="card"><p>Bài kiểm tra gồm các câu chấm tự động (không có tự luận). Đáp án và lời giải chỉ hiện sau khi nộp bài; mỗi câu chỉ trả lời một lần.</p><div class="row" style="flex-wrap:wrap;gap:8px">
   <select id="et"><option value="">Mọi chủ đề</option>${TOPICS.map(x=>`<option>${esc(x)}</option>`).join('')}</select><select id="en"><option>5</option><option selected>10</option><option>20</option></select>
   <label class="small"><input type="checkbox" id="ev" checked> Chỉ nội dung đã xác minh</label><button onclick="ACD.startExam()">Bắt đầu làm bài</button></div></div><div id="eq"></div>`;
  ACD.startExam=async()=>{
    try{
      const r=await A('/api/academy/exams',{body:{topic:val('et'),n:+val('en'),include_reference:!$('#ev').checked}});
      EXAM=r.exam_id;
      $('#eq').innerHTML=`<p class="small mut">Bài kiểm tra #${r.exam_id} · ${r.total} câu</p>`+r.questions.map((q,i)=>qCard(q,i,'exam')).join('')+`<div class="card"><button onclick="ACD.finish()">Nộp bài</button></div>`;
    }catch(e){$('#eq').innerHTML=err(e)}
  };
}
function examResult(r){
  $('#ac').innerHTML=`<div class="card"><h2>Kết quả: ${r.score}/${r.total} (${r.percent}%)</h2><p class="small mut">Điểm từng phần được tính cho câu nhiều đáp án và định khoản.</p></div>`+r.review.map((x,i)=>{
    const q={id:x.id,kind:x.kind,options:[],unit:'đồng'};
    return `<div class="card"><div class="small mut">Câu ${i+1} · <span class="badge">${esc(KIND[x.kind])}</span> · ${x.answered?`điểm ${pc(x.score)}`:'<b>chưa trả lời</b>'}</div><p style="white-space:pre-wrap"><b>${esc(x.stem)}</b></p>
     <div class="small">Bạn trả lời: <code>${esc(x.your_answer==null?'—':JSON.stringify(x.your_answer))}</code></div>${reveal(q,x.reveal)}<div style="white-space:pre-wrap"><b>Giải thích:</b> ${esc(x.explanation)}</div>${basisHtml(x.basis)}</div>`}).join('')+`<p><a class="btn" href="#/academy?tab=exam" onclick="setTimeout(()=>location.reload(),0)">Làm bài khác</a></p>`;
}

// ---------------------------------------------------------------- Tiến độ
async function stats(){
  const s=await A('/api/academy/stats');
  const bar=(label,acc,n)=>`<tr><td>${esc(label)}</td><td style="width:50%"><div style="background:#e8eef9;border-radius:6px"><div style="width:${Math.round(acc*100)}%;background:${acc<0.6?'#d9534f':'var(--blue)'};height:10px;border-radius:6px"></div></div></td><td>${pc(acc)}</td><td class="mut">${n} lượt</td></tr>`;
  $('#ac').innerHTML=`<div class="grid"><div class="card" style="padding:12px"><div class="small mut">Số câu đã làm (chấm tự động)</div><div style="font-size:26px;font-weight:700;color:var(--navy)">${nf(s.attempts)}</div></div>
   <div class="card" style="padding:12px"><div class="small mut">Tỷ lệ đúng</div><div style="font-size:26px;font-weight:700;color:var(--navy)">${s.attempts?pc(s.accuracy):'—'}</div></div>
   <div class="card" style="padding:12px"><div class="small mut">Chuỗi ngày học</div><div style="font-size:26px;font-weight:700;color:var(--navy)">${s.streak_days}</div></div>
   <div class="card" style="padding:12px"><div class="small mut">Tự luận (tự chấm)</div><div style="font-size:26px;font-weight:700;color:var(--navy)">${s.self_graded.attempts}</div><div class="small mut">${s.self_graded.attempts?'TB '+pc(s.self_graded.avg):''}</div></div></div>
   <p class="small mut">${esc(s.note)}</p>
   <h3>Chủ đề cần ôn</h3>${s.weak_topics.length?s.weak_topics.map(w=>`<div class="warn">⚠️ <b>${esc(w.topic)}</b>: đúng ${pc(w.accuracy)} sau ${w.attempts} lượt <a class="btn sm" href="#/academy?tab=practice&topic=${encodeURIComponent(w.topic)}&go=1">Luyện ngay</a></div>`).join(''):'<div class="card mut">Chưa xác định được chủ đề yếu (cần ≥ 3 lượt làm mỗi chủ đề và tỷ lệ đúng dưới 60%).</div>'}
   <h3>Theo chủ đề</h3><div class="card tw"><table>${s.by_topic.map(x=>bar(x.topic,x.accuracy,x.attempts)).join('')||'<tr><td class="mut">Chưa có dữ liệu</td></tr>'}</table></div>
   <h3>Theo dạng bài</h3><div class="card tw"><table>${s.by_kind.map(x=>bar(x.name,x.accuracy,x.attempts)).join('')||'<tr><td class="mut">Chưa có dữ liệu</td></tr>'}</table></div>
   <h3>Bài kiểm tra gần đây</h3><div class="card tw"><table><tr><th>Mã</th><th>Chủ đề</th><th>Điểm</th><th>Nộp lúc</th></tr>${s.exams.map(e=>`<tr><td>#${e.id}</td><td>${esc(e.topic||'Tất cả')}</td><td>${e.score}/${e.total}</td><td>${esc((e.finished_at||'').replace('T',' ').replace('Z',''))}</td></tr>`).join('')||'<tr><td colspan=4 class="mut">Chưa có</td></tr>'}</table></div>
   <h3>Lượt làm gần đây</h3><div class="card tw"><table>${s.recent.map(r=>`<tr><td>${esc((r.created_at||'').slice(0,16).replace('T',' '))}</td><td>${esc(KIND[r.kind])}</td><td>${esc(r.stem)}</td><td>${pc(r.score)}</td></tr>`).join('')||'<tr><td class="mut">Chưa có</td></tr>'}</table></div>`;
}

// ---------------------------------------------------------------- Ngân hàng câu hỏi (chuyên viên)
let BF={status:'',kind:'',source:'',q:'',problems:'',offset:0};
async function bank(prm){
  const qid=prm.get('id');
  if(prm.get('new')!==null&&prm.get('new')!==undefined)return bankForm(null);
  if(qid)return bankDetail(+qid);
  const [sm,ls]=await Promise.all([A('/api/academy/admin/summary'),A('/api/academy/admin/questions?'+new URLSearchParams({...BF,limit:50}))]);
  const bs=Object.entries(sm.by_status).map(([k,v])=>`<span class="badge">${esc(STATUS[k]||k)}: ${nf(v)}</span>`).join(' ');
  const src=Object.entries(sm.by_source).map(([k,v])=>`<span class="badge">${esc(k)}: ${nf(v)}</span>`).join(' ');
  $('#ac').innerHTML=`<div class="card"><p>${bs}</p><p class="small mut">Nguồn: ${src} · Nguyên tắc hai người: <b>${sm.four_eyes?'đang bật':'ĐÃ NỚI LỎNG (ACADEMY_ALLOW_SELF_APPROVE)'}</b></p>
   <div class="row" style="flex-wrap:wrap;gap:8px"><a class="btn sm" href="#/academy?tab=bank&new">+ Soạn câu hỏi</a>
   <button class="sm sec" onclick="ACD.gen('calc')">Sinh 5 bài tính thuế</button><button class="sm sec" onclick="ACD.gen('cloze')">Sinh 10 câu điền khuyết</button></div><div id="gm" class="small"></div></div>
   <div class="row" style="flex-wrap:wrap;gap:8px;margin:8px 0">
    <select id="bs"><option value="">Mọi trạng thái</option>${Object.entries(STATUS).map(([k,v])=>`<option value="${k}" ${BF.status===k?'selected':''}>${v}</option>`).join('')}</select>
    <select id="bk"><option value="">Mọi dạng</option>${Object.entries(KIND).map(([k,v])=>`<option value="${k}" ${BF.kind===k?'selected':''}>${v}</option>`).join('')}</select>
    <select id="bo"><option value="">Mọi nguồn</option>${['legacy','manual','auto-calc','auto-cloze'].map(k=>`<option ${BF.source===k?'selected':''}>${k}</option>`).join('')}</select>
    <input id="bq" placeholder="Tìm trong đề" value="${esc(BF.q)}"><label class="small"><input type="checkbox" id="bp" ${BF.problems?'checked':''}> Chỉ câu máy phát hiện lỗi</label>
    <button class="sm" onclick="ACD.filter()">Lọc</button></div>
   <p class="small">${nf(ls.total)} câu · hiển thị ${ls.items.length}</p>
   <div class="card tw"><table><tr><th></th><th>#</th><th>Dạng</th><th>Chủ đề</th><th>Đề</th><th>Nguồn</th><th>Trạng thái</th><th>Lỗi</th></tr>${ls.items.map(x=>`<tr><td>${['draft','review'].includes(x.status)?`<input type="checkbox" class="bc" value="${x.id}">`:''}</td><td><a href="#/academy?tab=bank&id=${x.id}">${x.id}</a></td><td>${esc(KIND[x.kind])}</td><td>${esc(x.topic||'')}</td><td>${esc(x.stem)}</td><td>${esc(x.source)}</td><td>${esc(STATUS[x.status]||x.status)}</td><td>${x.problems?`<span class="badge b-bad">${x.problems}</span>`:''}</td></tr>`).join('')||'<tr><td colspan=8 class="mut">Không có câu nào</td></tr>'}</table></div>
   <div class="card"><b>Duyệt hàng loạt</b> <span class="small mut">(tối đa 50 câu; bạn không phải tác giả)</span><div class="row" style="flex-wrap:wrap;gap:8px"><input id="bn" placeholder="Ghi chú duyệt (bắt buộc)" style="flex:1;min-width:220px"><label class="small"><input type="checkbox" id="bcr"> Tôi ĐÃ ĐỌC từng câu cùng điều khoản căn cứ</label><button class="sm" onclick="ACD.bulk()">Duyệt các câu đã chọn</button></div><div id="bm" class="small"></div></div>`;
  ACD.filter=()=>{BF={status:val('bs'),kind:val('bk'),source:val('bo'),q:val('bq'),problems:$('#bp').checked?'1':'',offset:0};bank(new URLSearchParams())};
  ACD.gen=async k=>{$('#gm').textContent='Đang sinh…';try{const r=await A('/api/academy/admin/generate',{body:{kind:k,n:k==='calc'?5:10}});$('#gm').innerHTML=`Đã tạo <b>${r.created}</b> câu.${r.note?' '+esc(r.note):''}`}catch(e){$('#gm').innerHTML=err(e)}};
  ACD.bulk=async()=>{
    const ids=[...$$('.bc:checked')].map(c=>+c.value);
    if(!ids.length){$('#bm').innerHTML=err('Chưa chọn câu nào.');return}
    try{const r=await A('/api/academy/admin/bulk-approve',{body:{ids,note:val('bn'),confirm_read:$('#bcr').checked}});const ok=Object.values(r.results).filter(v=>v==='ok').length;const bad=Object.entries(r.results).filter(([,v])=>v!=='ok');
      $('#bm').innerHTML=`Đã duyệt ${ok}/${ids.length} câu.${bad.map(([k,v])=>`<div class="warn">#${k}: ${esc(v)}</div>`).join('')}`}catch(e){$('#bm').innerHTML=err(e)}
  };
}
async function bankDetail(id){
  const q=await A('/api/academy/admin/questions/'+id);
  const st=q.status,mine=ME&&ME.email===q.author;
  const ans=q.kind==='mcq'?`Đáp án đúng: ${esc(q.options[q.answer.correct])}`:q.kind==='multi'?`Đáp án đúng: ${q.answer.correct.map(i=>esc(q.options[i])).join(' | ')}`:q.kind==='cloze'?`Đáp án: ${esc(q.answer.answers.join(' / '))}`:q.kind==='calc'?`Đáp án: ${nf(q.answer.value)} đồng`:q.kind==='journal'?q.answer.lines.map(l=>`${esc(l.side)} ${esc(l.account)} ${nf(l.amount)}`).join('<br>'):`Bài mẫu: ${esc(q.answer.model)}<br>Rubric: ${esc((q.rubric||[]).join('; '))}`;
  const btn=(a,l,cls)=>`<button class="sm ${cls||''}" onclick="ACD.act(${id},'${a}')">${l}</button>`;
  $('#ac').innerHTML=`<p><a href="#/academy?tab=bank">← Danh sách</a></p><div class="card"><div class="small mut">#${q.id} · <span class="badge">${esc(KIND[q.kind])}</span><span class="badge">${esc(STATUS[st]||st)}</span><span class="badge">${esc(q.source)}</span> ${q.topic?`<span class="badge">${esc(q.topic)}</span>`:''}${trBadge(q.trust)} · tác giả ${esc(q.author||'—')}${q.reviewer?` · duyệt bởi ${esc(q.reviewer)}`:''}</div>
   <p style="white-space:pre-wrap"><b>${esc(q.stem)}</b></p>${q.options&&q.options.length?`<ol type="A">${q.options.map(o=>`<li>${esc(o)}</li>`).join('')}</ol>`:''}<p class="small">${ans}</p><p class="small" style="white-space:pre-wrap"><b>Giải thích:</b> ${esc(q.explanation)}</p>
   ${q.problems.length?`<div class="warn"><b>Máy phát hiện:</b><ul>${q.problems.map(p=>`<li>${esc(p)}</li>`).join('')}</ul></div>`:'<div class="small" style="color:#1e6b34">✅ Qua kiểm tra cấu trúc & căn cứ.</div>'}
   ${q.trust.reasons.length?`<div class="small mut">Lý do mức tin cậy: ${esc(q.trust.reasons.join('; '))}</div>`:''}
   <h4>Căn cứ (đối chiếu nguyên văn trước khi duyệt)</h4>${basisHtml(q.basis_view)}
   <div class="bar" style="margin-top:10px">${['draft','rejected'].includes(st)?btn('submit','Gửi duyệt')+` <a class="btn sm sec" href="#/academy?tab=bank&new&edit=${id}">Sửa</a>`:''}${['draft','review'].includes(st)?btn('approve','Duyệt')+btn('reject','Từ chối','sec'):''}${st!=='retired'?btn('retire','Gỡ khỏi ngân hàng','sec'):''}</div>${mine&&['draft','review'].includes(st)?'<p class="small mut">Bạn là tác giả: cần một người khác duyệt (nguyên tắc hai người).</p>':''}<div id="am"></div>
   <h4>Lịch sử</h4><table class="small">${q.history.map(h=>`<tr><td>${esc((h.at||'').replace('T',' ').replace('Z',''))}</td><td>${esc(h.event)}</td><td>${esc(h.by_user||'')}</td><td>${esc(h.note||'')}</td></tr>`).join('')}</table></div>`;
  ACD.act=async(_id,a)=>{
    let note=null;
    if(['reject','retire'].includes(a)){note=prompt(a==='reject'?'Lý do từ chối (bắt buộc):':'Lý do gỡ câu hỏi (bắt buộc):');if(!note)return}
    if(a==='approve'){note=prompt('Ghi chú duyệt (nêu bạn đã đối chiếu điều khoản nào):')||''}
    try{await A(`/api/academy/admin/questions/${id}/${a}`,{body:{note}});bankDetail(id)}catch(e){$('#am').innerHTML=err(e)}
  };
}
async function bankForm(){
  const edit=new URLSearchParams(location.hash.split('?')[1]||'').get('edit');
  let q=null;if(edit)q=await A('/api/academy/admin/questions/'+edit);
  const kinds=['mcq','multi','cloze','journal','essay'];
  const L=(q&&q.kind)||'mcq';
  const optsTxt=q&&q.options?q.options.join('\n'):'';
  const corr=q?(q.kind==='mcq'?String(q.answer.correct+1):q.kind==='multi'?q.answer.correct.map(i=>i+1).join(','):''):'';
  const extra=q?(q.kind==='cloze'?q.answer.answers.join('\n'):q.kind==='journal'?q.answer.lines.map(l=>`${l.side}|${l.account}|${l.amount}`).join('\n'):q.kind==='essay'?q.answer.model:''):'';
  const basis=q?q.basis.map(b=>`${b.so_hieu} | ${b.art_no} | ${Array.isArray(b.evidence)?b.evidence.join(' … '):(b.evidence||'')}`).join('\n'):'';
  $('#ac').innerHTML=`<p><a href="#/academy?tab=bank">← Danh sách</a></p><div class="card"><h3>${q?'Sửa câu #'+q.id:'Soạn câu hỏi mới'}</h3>
   <p class="small mut">Câu tính thuế do hệ thống tự sinh từ Calculation Engine nên không soạn tay. Mọi câu cần ≥ 1 căn cứ có thật trong cơ sở dữ liệu và lời giải thích.</p>
   <p>Dạng: <select id="fk" ${q?'disabled':''} onchange="ACD.fk()">${kinds.map(k=>`<option value="${k}" ${k===L?'selected':''}>${KIND[k]}</option>`).join('')}</select>
   Chủ đề: <input id="ft" list="ftl" value="${esc(q?q.topic||'':'')}"><datalist id="ftl">${TOPICS.map(x=>`<option>${esc(x)}</option>`).join('')}</datalist>
   Mức: <select id="fl">${['Dễ','Trung bình','Khó'].map(x=>`<option ${q&&q.level===x?'selected':''}>${x}</option>`).join('')}</select></p>
   <p>Đề bài:<br><textarea id="fs" rows="3" style="width:100%">${esc(q?q.stem:'')}</textarea></p>
   <div id="fx"></div>
   <p>Giải thích (bắt buộc):<br><textarea id="fe" rows="3" style="width:100%">${esc(q?q.explanation:'')}</textarea></p>
   <p>Căn cứ — mỗi dòng: <code>số hiệu | số điều | trích nguyên văn (không bắt buộc)</code><br><textarea id="fb" rows="3" style="width:100%" placeholder="vd: 109/2025/QH15 | 21 | thuế suất 20%">${esc(basis)}</textarea></p>
   <button onclick="ACD.save(${q?q.id:0})">Lưu nháp</button> <span id="fm"></span></div>`;
  const draw=()=>{const k=val('fk');
    $('#fx').innerHTML=(k==='mcq'||k==='multi'?`<p>Các phương án (mỗi dòng một phương án):<br><textarea id="fo" rows="4" style="width:100%">${esc(optsTxt)}</textarea></p><p>Đáp án đúng (số thứ tự từ 1${k==='multi'?', cách nhau bằng dấu phẩy':''}): <input id="fc" value="${esc(corr)}"></p>`:'')+
    (k==='cloze'?`<p class="small mut">Đề bài phải chứa <code>_____</code> ở chỗ trống.</p><p>Các đáp án chấp nhận (mỗi dòng một đáp án):<br><textarea id="fa" rows="2" style="width:100%">${esc(extra)}</textarea></p>`:'')+
    (k==='journal'?`<p>Định khoản đúng — mỗi dòng <code>Nợ|111|1000000</code> (phải cân Nợ = Có):<br><textarea id="fa" rows="4" style="width:100%">${esc(extra)}</textarea></p>`:'')+
    (k==='essay'?`<p>Bài mẫu:<br><textarea id="fa" rows="4" style="width:100%">${esc(extra)}</textarea></p><p>Tiêu chí chấm (mỗi dòng một tiêu chí):<br><textarea id="fr" rows="3" style="width:100%">${esc(q?(q.rubric||[]).join('\n'):'')}</textarea></p>`:'')};
  ACD.fk=draw;draw();
  ACD.save=async id=>{
    const k=val('fk'),lines=s=>val(s).split('\n').map(x=>x.trim()).filter(Boolean);
    const body={kind:k,topic:val('ft')||null,level:val('fl'),stem:val('fs'),explanation:val('fe'),options:[],answer:{},rubric:[],
      basis:lines('fb').map(l=>{const p=l.split('|').map(x=>x.trim());return {so_hieu:p[0]||'',art_no:p[1]||'',...(p[2]?{evidence:p[2]}:{})}})};
    if(k==='mcq'||k==='multi'){body.options=lines('fo');const c=val('fc').split(',').map(x=>parseInt(x,10)-1).filter(x=>!isNaN(x));body.answer={correct:k==='mcq'?c[0]:c}}
    if(k==='cloze')body.answer={answers:lines('fa')};
    if(k==='journal')body.answer={lines:lines('fa').map(l=>{const p=l.split('|').map(x=>x.trim());return {side:p[0],account:p[1],amount:p[2]}})};
    if(k==='essay'){body.answer={model:val('fa')};body.rubric=lines('fr')}
    try{const r=await A('/api/academy/admin/questions'+(id?'/'+id:''),{body});location.hash='#/academy?tab=bank&id='+(id||r.id)}catch(e){$('#fm').innerHTML=err(e)}
  };
}
})();
