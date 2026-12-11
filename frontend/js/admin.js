// Real Admin UI. Data comes only from the Admin API, never demo/local reports.
(() => {
  const state={tab:'reports',page:1,total:0,size:20,busy:false,epoch:0,rows:new Map(),me:null,ruleId:null,reportId:null};
  const byId=id=>document.getElementById(id);
  const privacy=document.querySelector('#site-footer [data-i18n="footerNote3"]');
  if(privacy){privacy.removeAttribute('data-i18n');privacy.textContent='Báo cáo, quy tắc và log quản trị được lưu trên hệ thống. Phiên đăng nhập chỉ lưu trong tab hiện tại.';}
  const errors={AUTH_FAILED:'Email hoặc mật khẩu chưa đúng.',AUTH_REQUIRED:'Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.',
    ADMIN_REQUIRED:'Tài khoản này không có quyền quản trị.',ACCOUNT_DISABLED:'Tài khoản đã bị khóa.',
    RATE_LIMITED:'Bạn thao tác quá nhanh. Hãy đợi một lúc rồi thử lại.',NETWORK:'Không kết nối được API Admin. Kiểm tra backend đang chạy.',
    TIMEOUT:'Máy chủ phản hồi chậm. Vui lòng thử lại.',RULES_NOT_ENABLED:'Máy chủ chưa bật chức năng quản lý quy tắc.',
    REPORT_ALREADY_REVIEWED:'Báo cáo đã được xử lý. Hãy làm mới danh sách.',CONFLICT:'URL này đã có quy tắc đang hoạt động.',
    INVALID_URL:'URL không hợp lệ. Chỉ dùng địa chỉ HTTP hoặc HTTPS.',INVALID_REQUEST:'Thông tin chưa hợp lệ. Kiểm tra lại các trường.',
    NOT_FOUND:'Không tìm thấy bản ghi. Hãy làm mới danh sách.',STORAGE_UNAVAILABLE:'Chưa truy cập được database. Vui lòng thử lại sau.',
    STORAGE_NOT_READY:'Backend chưa được cấu hình database.',INVALID_RESPONSE:'Phản hồi máy chủ chưa hợp lệ.'};
  function errorText(error){return errors[error?.code]||'Không thực hiện được yêu cầu. Vui lòng thử lại.';}
  function note(text='',error=false,id='adminMessage'){
    const el=byId(id);el.textContent=text;el.hidden=!text;
    if(id==='adminMessage')el.classList.toggle('is-error',error);
  }
  function date(value){const d=value?new Date(value):null;return d&&!Number.isNaN(d.getTime())?d.toLocaleString('vi-VN'):'Chưa có';}
  const empty=text=>`<p class="admin-empty">${esc(text)}</p>`;
  const badge=(text,style='')=>`<span class="live-badge ${style}">${esc(text)}</span>`;
  const validEpoch=epoch=>epoch===state.epoch&&!!AdminApi.session();
  function pager(){
    const pages=Math.max(1,Math.ceil(state.total/state.size));
    byId('adminPagination').hidden=state.tab==='overview';
    byId('pageInfo').textContent=`Trang ${state.page}/${pages} · ${state.total.toLocaleString('vi-VN')} bản ghi`;
    byId('pagePrev').disabled=state.busy||state.page<=1;
    byId('pageNext').disabled=state.busy||state.page>=pages;
  }
  function busy(value){
    state.busy=value;byId('adminLoading').hidden=!value;byId('adminReload').disabled=value;byId('newRule').disabled=value;
    document.querySelectorAll('[data-tab]').forEach(el=>el.disabled=value);
    for(const id of ['reportStatus','ruleVerdict','ruleActive','scanStatus','scanSince','scanUntil'])byId(id).disabled=value;
    byId('scanFilters').querySelector('button').disabled=value;
    pager();
  }
  function showLogin(){
    state.epoch++;state.rows.clear();state.me=null;state.busy=false;state.total=0;state.page=1;
    byId('adminDashboard').hidden=true;byId('adminLogin').hidden=false;
    byId('adminLoginForm').reset();byId('adminIdentity').textContent='';
    for(const id of ['adminReports','adminRules','adminScans','adminStats','scanDetail'])byId(id).textContent='';
    for(const id of ['ruleDialog','reviewDialog','scanDialog'])if(byId(id).open)byId(id).close();
    note();note('',false,'adminLoginError');
  }
  async function showDashboard(){
    const epoch=++state.epoch;
    const me=await AdminApi.request('/api/admin/me');
    if(!validEpoch(epoch))return;
    state.me=me;state.tab='reports';state.page=1;
        const name = (me.full_name || "").trim();
    const email = (me.email || "").trim();
    byId("adminIdentity").textContent = name || "Quản trị viên";
    byId("adminIdentityEmail").textContent = email;
    byId("adminIdentityEmail").hidden = !email;
    byId('adminPassword').value='';byId('adminLogin').hidden=true;byId('adminDashboard').hidden=false;
    selectPanel();await load();
  }
  function selectPanel(){
    for(const tab of ['reports','rules','scans','overview'])byId('panel-'+tab).hidden=state.tab!==tab;
    document.querySelectorAll('[data-tab]').forEach(el=>{
      const selected=el.dataset.tab===state.tab;el.classList.toggle('is-active',selected);
      if(selected)el.setAttribute('aria-current','page');else el.removeAttribute('aria-current');
    });pager();
  }
  function renderReports(items){
    const labels={pending:'Chờ duyệt',reviewed:'Đã duyệt blacklist',rejected:'Đã từ chối'};
    byId('adminReports').innerHTML=items.length?items.map(row=>`<article class="admin-report">
      <div class="admin-report-top"><p class="admin-report-url mono">${esc(row.url)}</p>${badge(labels[row.status]||row.status,row.status==='pending'?'pending':row.status==='reviewed'?'bad':'')}</div>
      <p>${esc(row.reason)}</p><p class="live-muted">Gửi lúc ${esc(date(row.created_at))} · ${esc(row.user_id||'Khách không đăng nhập')}</p>
      ${row.admin_note?`<p class="live-inline-note">Ghi chú Admin: ${esc(row.admin_note)}</p>`:''}
      ${row.reviewed_at?`<p class="live-muted">Đã xử lý: ${esc(date(row.reviewed_at))}</p>`:''}
      ${row.status==='pending'?`<div class="admin-report-actions"><button type="button" class="btn btn-primary btn-sm" data-review="${esc(row.id)}">Duyệt báo cáo</button></div>`:''}
    </article>`).join(''):empty('Chưa có báo cáo phù hợp bộ lọc. Nhấn Làm mới khi Client vừa gửi báo cáo.');
  }
  function renderRules(items){
    byId('adminRules').innerHTML=items.length?items.map(row=>`<article class="admin-report">
      <div class="admin-report-top"><p class="admin-report-url mono">${esc(row.url)}</p>${badge(row.verdict,row.verdict==='blacklist'?'bad':'good')}</div>
      <p>${esc(row.reason)}</p><p class="live-muted">${row.is_active?'Đang áp dụng':'Đã ngừng áp dụng'} · Cập nhật ${esc(date(row.updated_at))}</p>
      <div class="admin-report-actions"><button class="btn btn-ghost btn-sm" type="button" data-edit="${esc(row.id)}">Sửa quy tắc</button>${row.is_active?`<button class="btn btn-ghost btn-sm" type="button" data-deactivate="${esc(row.id)}">Ngừng áp dụng</button>`:''}</div>
    </article>`).join(''):empty('Chưa có quy tắc phù hợp bộ lọc.');
  }
  function renderScans(items){
    byId('adminScans').innerHTML=items.length?items.map(row=>{const r=row.result||{};return `<article class="admin-report">
      <div class="admin-report-top"><p class="admin-report-url mono">${esc(row.url)}</p>${badge(r.status||'Chưa xác định',r.status==='Safe'?'good':r.status==='Phishing'?'bad':'')}</div>
      <p class="live-muted">${esc(date(row.created_at))} · Nguồn: ${esc(r.source||'Chưa có')} · ${esc(row.user_id||'Khách không đăng nhập')}</p>
      <button class="btn btn-ghost btn-sm" type="button" data-scan="${esc(row.id)}">Xem chi tiết</button></article>`;}).join(''):empty('Chưa có log quét phù hợp. Backend Client cần ghi log lên hệ thống để Admin theo dõi.');
  }
  function renderStats(data){
    const fields=[['reports','Tổng báo cáo'],['pending_reports','Báo cáo chờ duyệt'],['scans','Tổng lượt quét'],['phishing_scans','Lượt quét độc hại'],['blacklist','Quy tắc blacklist'],['whitelist','Quy tắc whitelist']];
    byId('adminStats').innerHTML=fields.map(([key,label])=>`<li class="admin-stat"><span>${label}</span><strong>${Number.isFinite(data[key])?esc(data[key].toLocaleString('vi-VN')):'—'}</strong></li>`).join('');
    byId('rulesState').textContent=data.prediction_rules_enabled?'Chức năng quản lý quy tắc đang bật.':'Máy chủ chưa bật chức năng quản lý quy tắc.';
  }
  async function load({clearMessage=true}={}){
    if(state.busy||!AdminApi.session())return;
    const epoch=state.epoch,tab=state.tab;
    if(clearMessage)note();busy(true);
    try{
      if(tab==='overview'){
        const data=await AdminApi.request('/api/admin/stats');if(validEpoch(epoch))renderStats(data);
      }else{
        const query={page:state.page,page_size:state.size};
        if(tab==='reports')query.status=byId('reportStatus').value;
        if(tab==='rules'){query.verdict=byId('ruleVerdict').value;query.is_active=byId('ruleActive').value;}
        if(tab==='scans'){query.status=byId('scanStatus').value;query.since=byId('scanSince').value;query.until=byId('scanUntil').value;}
        const path={reports:'reports',rules:'url-lists',scans:'scans'}[tab];
        const data=await AdminApi.request('/api/admin/'+path+'?'+AdminApi.query(query));
        if(!validEpoch(epoch))return;
        if(!Array.isArray(data.items)||!Number.isFinite(data.total))throw {code:'INVALID_RESPONSE'};
        state.total=data.total;state.rows=new Map(data.items.map(row=>[row.id,row]));
        if(state.page>1&&!data.items.length&&data.total<=(state.page-1)*state.size){state.page--;busy(false);return load({clearMessage:false});}
        ({reports:renderReports,rules:renderRules,scans:renderScans})[tab](data.items);
      }
    }catch(error){if(validEpoch(epoch))note(errorText(error),true);}
    finally{if(epoch===state.epoch)busy(false);}
  }
  byId('adminLoginForm').addEventListener('submit',async event=>{
    event.preventDefault();const button=byId('adminLoginSubmit');if(button.disabled)return;
    note('',false,'adminLoginError');button.disabled=true;button.textContent='Đang đăng nhập…';
    try{await AdminApi.login(byId('adminEmail').value.trim(),byId('adminPassword').value);await showDashboard();}
    catch(error){note(errorText(error),true,'adminLoginError');}
    finally{byId('adminPassword').value='';button.disabled=false;button.textContent='Đăng nhập';}
  });
  byId('adminLogout').addEventListener('click',async()=>{
    const button=byId('adminLogout');button.disabled=true;
    try{await AdminApi.logout();}catch{}finally{showLogin();button.disabled=false;byId('adminEmail').focus();}
  });
  window.addEventListener('admin-session',()=>{if(!AdminApi.session())showLogin();});
  document.querySelectorAll('[data-tab]').forEach(button=>button.addEventListener('click',()=>{
    if(state.busy)return;state.tab=button.dataset.tab;state.page=1;selectPanel();load();
  }));
  byId('adminReload').addEventListener('click',()=>load());
  byId('pagePrev').addEventListener('click',()=>{if(!state.busy&&state.page>1){state.page--;load();}});
  byId('pageNext').addEventListener('click',()=>{if(!state.busy&&state.page*state.size<state.total){state.page++;load();}});
  for(const id of ['reportStatus','ruleVerdict','ruleActive'])byId(id).addEventListener('change',()=>{state.page=1;load();});
  byId('scanFilters').addEventListener('submit',event=>{event.preventDefault();state.page=1;load();});
  document.querySelectorAll('[data-close]').forEach(button=>button.addEventListener('click',()=>byId(button.dataset.close).close()));
  function openRule(row=null){
    state.ruleId=row?.id||null;byId('ruleDialogTitle').textContent=row?'Sửa quy tắc':'Thêm quy tắc';
    byId('editUrl').value=row?.url||'';byId('editVerdict').value=row?.verdict||'blacklist';byId('editReason').value=row?.reason||'';
    byId('editActive').checked=row?.is_active??true;byId('editActiveWrap').hidden=!row;
    note('',false,'ruleFormError');byId('ruleDialog').showModal();
  }
  byId('newRule').addEventListener('click',()=>openRule());
  byId('adminRules').addEventListener('click',async event=>{
    const edit=event.target.closest('[data-edit]'),deactivate=event.target.closest('[data-deactivate]');
    if(edit){const row=state.rows.get(edit.dataset.edit);if(row)openRule(row);return;}
    if(!deactivate||state.busy)return;
    const row=state.rows.get(deactivate.dataset.deactivate);if(!row)return;
    if(!confirm('Ngừng áp dụng quy tắc cho URL này? Bản ghi sẽ được giữ lại.'))return;
    const epoch=state.epoch;deactivate.disabled=true;
    try{await AdminApi.request('/api/admin/url-lists/'+encodeURIComponent(row.id),{method:'DELETE'});if(validEpoch(epoch)){note('Đã ngừng áp dụng quy tắc.');await load({clearMessage:false});}}
    catch(error){if(validEpoch(epoch))note(errorText(error),true);}finally{deactivate.disabled=false;}
  });
  async function submitDialog(event,errorId,dialogId,request,success){
    event.preventDefault();const button=event.submitter;if(!button||button.disabled)return;
    const epoch=state.epoch;button.disabled=true;note('',false,errorId);
    try{await request();if(validEpoch(epoch)){byId(dialogId).close();note(success);await load({clearMessage:false});}}
    catch(error){if(validEpoch(epoch))note(errorText(error),true,errorId);}finally{button.disabled=false;}
  }
  byId('ruleForm').addEventListener('submit',event=>submitDialog(event,'ruleFormError','ruleDialog',()=>{
    const body={url:byId('editUrl').value.trim(),verdict:byId('editVerdict').value,reason:byId('editReason').value.trim()};
    if(state.ruleId)body.is_active=byId('editActive').checked;
    return AdminApi.request('/api/admin/url-lists'+(state.ruleId?'/'+encodeURIComponent(state.ruleId):''),{method:state.ruleId?'PATCH':'POST',body});
  },'Đã lưu quy tắc URL.'));
  byId('adminReports').addEventListener('click',event=>{
    const button=event.target.closest('[data-review]');if(!button)return;
    const row=state.rows.get(button.dataset.review);if(!row)return;
    state.reportId=row.id;byId('reviewUrl').textContent=row.url;byId('reviewReason').textContent=row.reason;
    byId('reviewDecision').value='blacklist';byId('reviewNote').value='';note('',false,'reviewFormError');byId('reviewDialog').showModal();
  });
  byId('reviewForm').addEventListener('submit',event=>submitDialog(event,'reviewFormError','reviewDialog',()=>
    AdminApi.request('/api/admin/reports/'+encodeURIComponent(state.reportId),{method:'PATCH',body:{decision:byId('reviewDecision').value,admin_note:byId('reviewNote').value.trim()}}),'Đã lưu quyết định xử lý báo cáo.'));
  byId('adminScans').addEventListener('click',async event=>{
    const button=event.target.closest('[data-scan]');if(!button)return;
    const epoch=state.epoch;button.disabled=true;
    try{const row=await AdminApi.request('/api/admin/scans/'+encodeURIComponent(button.dataset.scan));if(validEpoch(epoch)){byId('scanDetail').textContent=JSON.stringify(row,null,2);byId('scanDialog').showModal();}}
    catch(error){if(validEpoch(epoch))note(errorText(error),true);}finally{button.disabled=false;}
  });
  if(AdminApi.session())showDashboard().catch(error=>{
    if(AdminApi.session()){byId('adminLogin').hidden=false;note(errorText(error),true,'adminLoginError');}
  });
})();
