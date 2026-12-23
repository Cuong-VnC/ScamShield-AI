// Real Admin UI. Data comes only from the Admin API, never demo/local reports.
(() => {
  const state={tab:'reports',page:1,total:0,size:20,busy:false,epoch:0,rows:new Map(),reportId:null};
  const byId=id=>document.getElementById(id);
  const privacy=document.querySelector('#site-footer [data-i18n="footerNote3"]');
  if(privacy){privacy.removeAttribute('data-i18n');privacy.textContent='Báo cáo, quy tắc và log quản trị được lưu trên hệ thống. Phiên đăng nhập chỉ lưu trong tab hiện tại.';}
  const errors={AUTH_FAILED:'Email hoặc mật khẩu chưa đúng.',AUTH_REQUIRED:'Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.',
    ADMIN_REQUIRED:'Tài khoản này không có quyền quản trị.',ACCOUNT_DISABLED:'Tài khoản đã bị khóa.',
    RATE_LIMITED:'Bạn thao tác quá nhanh. Hãy đợi một lúc rồi thử lại.',
    CAPTCHA_REQUIRED:'Vui lòng hoàn thành xác thực chống bot rồi đăng nhập lại.',
    CAPTCHA_FAILED:'Xác thực chống bot chưa thành công. Vui lòng thử lại.',
    LOGIN_LOCKED:'Đăng nhập sai quá nhiều lần. Tài khoản tạm khóa, vui lòng đợi rồi thử lại.',
    NETWORK:'Không kết nối được API Admin. Kiểm tra backend đang chạy.',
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
    state.busy=value;byId('adminLoading').hidden=!value;byId('adminReload').disabled=value;
    document.querySelectorAll('[data-tab]').forEach(el=>el.disabled=value);
    byId('reportStatus').disabled=value;
    pager();
  }
  function showLogin(){
    state.epoch++;state.rows.clear();state.busy=false;state.total=0;state.page=1;
    byId('adminDashboard').hidden=true;byId('adminLogin').hidden=false;
    byId('adminAccount').hidden=true;
    byId('adminLoginForm').reset();
    // form.reset() xóa token Turnstile cũ; reset widget để cấp token mới.
    window.resetTurnstileWidgets?.();
    for(const id of ['adminReports','adminStats','rulesState'])byId(id).textContent='';
    for(const id of ['imageDialog','reviewDialog'])if(byId(id).open)byId(id).close();
    note();note('',false,'adminLoginError');
  }
  async function showDashboard(){
    const epoch=++state.epoch;
    await AdminApi.request('/api/admin/me');
    if(!validEpoch(epoch))return;
    state.tab='reports';state.page=1;
    byId('adminPassword').value='';byId('adminLogin').hidden=true;byId('adminDashboard').hidden=false;
    byId('adminAccount').hidden=false;
    selectPanel();await load();
  }
  function selectPanel(){
    for(const tab of ['reports','overview'])byId('panel-'+tab).hidden=state.tab!==tab;
    document.querySelectorAll('[data-tab]').forEach(el=>{
      const selected=el.dataset.tab===state.tab;el.classList.toggle('is-active',selected);
      if(selected)el.setAttribute('aria-current','page');else el.removeAttribute('aria-current');
    });pager();
  }
  function renderReportReason(value) {
    const reason = String(value ?? '').trim();
    if (!reason) return '';
    const [category, ...lines] = reason.split(/\r?\n/);
    const userNote = lines.join('\n').trim();
    if (!userNote || !REPORT_CATEGORIES.includes(category.trim())) {
      return `<p class="live-report-text">${esc(reason)}</p>`;
    }
    return `<p>${esc(category.trim())}</p>
      <p class="live-report-text"><strong>Ghi chú của người dùng:</strong> ${esc(userNote)}</p>`;
  }
  function reportBadge({ status, decision }) {
    if (status === 'reviewed' && decision === 'blacklist') return badge('Đã duyệt blacklist', 'bad');
    if (status === 'reviewed' && decision === 'whitelist') return badge('Đã duyệt whitelist', 'good');
    const labels = {pending:'Chờ duyệt', reviewed:'Đã duyệt', rejected:'Đã từ chối'};
    return badge(labels[status] || status, status === 'pending' ? 'pending' : '');
  }
  const imageCount=row=>Array.isArray(row.image_paths)?row.image_paths.length:0;
  // Ảnh minh chứng được tải theo yêu cầu (API trả data URL; CSP chỉ cho img-src data:).
  async function showImages(reportId,container){
    const epoch=state.epoch;
    container.hidden=false;container.innerHTML='<p class="live-muted">Đang tải ảnh…</p>';
    try{
      const data=await AdminApi.request('/api/admin/reports/'+encodeURIComponent(reportId)+'/images');
      if(!validEpoch(epoch)||!container.isConnected)return;
      const images=Array.isArray(data?.images)?data.images.filter(src=>typeof src==='string'&&/^data:image\/(jpeg|png|webp);base64,/.test(src)):[];
      container.replaceChildren(...images.map((src,index)=>{
        const link=document.createElement('button');link.type='button';link.className='live-report-image';
        link.setAttribute('aria-label',`Phóng to ảnh minh chứng ${index+1}`);
        const img=document.createElement('img');img.src=src;img.alt=`Ảnh minh chứng ${index+1}`;img.loading='lazy';
        link.append(img);link.addEventListener('click',()=>openImage(src,index+1));return link;
      }));
      if(!images.length)container.innerHTML='<p class="live-muted">Không tải được ảnh minh chứng.</p>';
    }catch(error){if(validEpoch(epoch)&&container.isConnected)container.innerHTML=`<p class="live-muted">${esc(errorText(error))}</p>`;}
  }
  function openImage(src,n){
    const dialog=byId('imageDialog'),img=byId('imageDialogImg');
    img.src=src;img.alt=`Ảnh minh chứng ${n}`;dialog.showModal();
  }
  function renderReports(items){
    byId('adminReports').innerHTML=items.length?items.map(row=>`<article class="admin-report">
      <div class="admin-report-top"><p class="admin-report-url mono">${esc(row.url)}</p>${reportBadge(row)}</div>
      ${renderReportReason(row.reason)}<p class="live-muted">Gửi lúc ${esc(date(row.created_at))} · ${esc(row.user_id||'Khách không đăng nhập')}</p>
      ${imageCount(row)?`<p><button type="button" class="btn btn-ghost btn-sm" data-images="${esc(row.id)}">Xem ${imageCount(row)} ảnh minh chứng</button></p><div class="live-report-images" data-images-for="${esc(row.id)}" hidden></div>`:''}
      ${row.admin_note?`<p class="live-inline-note">Ghi chú Admin: ${esc(row.admin_note)}</p>`:''}
      ${row.reviewed_at?`<p class="live-muted">Đã xử lý: ${esc(date(row.reviewed_at))}</p>`:''}
      ${row.status==='pending'?`<div class="admin-report-actions"><button type="button" class="btn btn-primary btn-sm" data-review="${esc(row.id)}">Duyệt báo cáo</button></div>`:''}
    </article>`).join(''):empty('Chưa có báo cáo phù hợp bộ lọc. Nhấn Làm mới khi Client vừa gửi báo cáo.');
  }
  function renderStats(data) {
    if (!data || typeof data !== 'object' || Array.isArray(data)) throw {code:'INVALID_RESPONSE'};
    const datasetStats = typeof data.dataset_management_enabled === 'boolean' || 'total_urls' in data;
    const counts = [data.reports, data.pending_reports, data.reviewed_reports];
    const rejected = counts.every(value => Number.isSafeInteger(value) && value >= 0)
      && data.pending_reports + data.reviewed_reports <= data.reports
      ? data.reports - data.pending_reports - data.reviewed_reports : null;
    data = {...data, rejected_reports: rejected};
    const reportCounts = [
      ['reports', 'Tổng báo cáo'],
      ['pending_reports', 'Chờ duyệt', 'is-warning'],
    ];
    const groups = datasetStats ? [
      ['reports', 'Xử lý báo cáo', [
        ['pending_reports', 'Chờ duyệt', 'is-warning'],
        ['reviewed_reports', 'Đã duyệt', 'is-positive'],
        ['rejected_reports', 'Đã từ chối', 'is-danger'],
      ]],
      ['rules', 'Dữ liệu URL', [
        ['total_urls', 'Tổng URL'],
        ['blacklist', 'URL độc hại', 'is-danger'],
        ['whitelist', 'URL hợp lệ', 'is-positive'],
      ]],
    ] : [
      ['reports', 'Báo cáo', reportCounts],
      ['scans', 'Lượt quét', [
        ['scans', 'Tổng lượt quét'],
        ['safe_scans', 'An toàn', 'is-positive'],
        ['phishing_scans', 'Độc hại', 'is-danger'],
        ['error_scans', 'Lỗi khi quét', 'is-warning'],
        ['scans_24h', 'Trong 24 giờ qua'],
      ]],
      ['accounts', 'Tài khoản', [
        ['users', 'Tổng tài khoản'],
        ['active_users', 'Đang hoạt động', 'is-positive'],
      ]],
      ['rules', 'Quy tắc URL đang áp dụng', [
        ['blacklist', 'Blacklist', 'is-danger'],
        ['whitelist', 'Whitelist', 'is-positive'],
      ]],
    ];
    const format = new Intl.NumberFormat('vi-VN');
    const stats = byId('adminStats');
    stats.classList.toggle('is-detailed', !datasetStats);
    stats.innerHTML = groups.map(([group, title, fields]) => {
      const metrics = fields.map(([key, label, tone = '']) => {
        const count = data[key];
        const value = Number.isSafeInteger(count) && count >= 0 ? count : null;
        return { label, tone, value };
      });
      if (datasetStats && (group === 'rules' || group === 'reports')) {
        const isReports = group === 'reports';
        const total = isReports
          ? (Number.isSafeInteger(data.reports) && data.reports >= 0 ? data.reports : null)
          : metrics[0].value;
        const parts = isReports ? metrics : metrics.slice(1);
        const colors = isReports ? ['sky', 'royal', 'lavender'] : ['royal', 'sky'];
        const complete = total !== null && parts.every(({value}) => value !== null)
          && parts.reduce((sum, {value}) => sum + value, 0) === total;
        const ratio = value => new Intl.NumberFormat('vi-VN', {style:'percent', maximumFractionDigits:2}).format(value / total);
        let boundary = 0;
        const stops = complete && total > 0 ? parts.map(({value}, index) => {
          const start = boundary;
          boundary += value / total * 100;
          return `var(--chart-${colors[index]}) ${start}% ${index === parts.length - 1 ? 100 : boundary}%`;
        }).join(',') : '';
        const slices = complete && total > 0
          ? `background:conic-gradient(${stops})` : '';
        const description = !complete ? 'Chưa đủ số liệu để tính tỷ lệ.' : total === 0
          ? (isReports ? 'Chưa có báo cáo.' : 'Chưa có URL trong dữ liệu.')
          : parts.map(({label,value}) => `${label}: ${ratio(value)}.`).join(' ');
        return `<li class="stats-chart" data-group="${group}">
          <h3>${isReports ? 'Xử lý báo cáo' : 'Phân loại URL'}</h3><p class="stats-chart-caption">${isReports ? 'Theo dõi tỷ lệ báo cáo đang chờ và đã xử lý.' : 'Tỷ lệ URL độc hại và an toàn trong dữ liệu.'}</p>
          <div class="stats-donut-layout">
            <div class="stats-donut" style="${slices}" role="img" aria-label="${esc(description)}">
              <div class="stats-donut-center" aria-hidden="true"><strong>${total === null ? '—' : esc(format.format(total))}</strong><span>${isReports ? 'Tổng báo cáo' : 'Tổng URL'}</span></div>
            </div>
            <ul class="stats-legend">
              ${parts.map(({value,label},index)=>`<li><span class="stats-legend-dot ${colors[index]}" aria-hidden="true"></span><span>${label}<strong>${value === null ? '—' : esc(format.format(value))}</strong></span><b>${complete && total > 0 ? esc(ratio(value)) : '—'}</b></li>`).join('')}
            </ul>
          </div>
          ${!complete || total === 0 ? `<p class="stats-chart-caption" role="status">${esc(description)}</p>` : ''}
        </li>`;
      }
      const max = Math.max(1, ...metrics.map(({ value }) => value ?? 0));
      const rows = metrics.map(({ label, tone, value }) => {
        const unavailable = value === null;
        const count = unavailable
          ? '<span aria-hidden="true">—</span><span class="sr-only">Chưa có số liệu</span>'
          : esc(format.format(value));
        const bar = unavailable ? '' : `<span class="stats-chart-fill ${tone}" style="--bar-size:${(value / max) * 100}%"></span>`;
        return `<li class="stats-column">
          <strong class="stats-column-value">${count}</strong>
          <span class="stats-chart-track${unavailable ? ' is-unavailable' : ''}" aria-hidden="true">${bar}</span>
          <span class="stats-column-label">${label}</span>
        </li>`;
      }).join('');
      const scale = metrics.some(({ value }) => value !== null)
        ? `<div class="stats-chart-scale" aria-hidden="true"><span>0</span><span>${esc(format.format(max))}</span></div>`
        : '';
      return `<li class="stats-chart" data-group="${group}">
        <h3>${title}</h3><p class="stats-chart-caption">${group === 'reports' ? `Tổng báo cáo: <strong>${Number.isSafeInteger(data.reports) && data.reports >= 0 ? esc(format.format(data.reports)) : '—'}</strong> · Phân chia theo trạng thái xử lý.` : 'Chiều cao cột thể hiện số lượng; con số chính xác nằm trên mỗi cột.'}</p>
        <ul class="stats-chart-values" role="list">${rows}</ul>
        ${scale}
      </li>`;
    }).join('');
    const rulesEnabled = data.prediction_rules_enabled;
    byId('rulesState').textContent = typeof rulesEnabled === 'boolean'
      ? `Áp dụng quy tắc URL đang ${rulesEnabled ? 'bật' : 'tắt'}.`
      : '';
  }
  async function load({clearMessage=true}={}){
    if(state.busy||!AdminApi.session())return;
    const epoch=state.epoch,tab=state.tab;
    if(clearMessage)note();busy(true);
    try{
      if(tab==='overview'){
        const data=await AdminApi.request('/api/admin/stats');if(validEpoch(epoch))renderStats(data);
      }else{
        const query={page:state.page,page_size:state.size,status:byId('reportStatus').value};
        const data=await AdminApi.request('/api/admin/reports?'+AdminApi.query(query));
        if(!validEpoch(epoch))return;
        if(!Array.isArray(data.items)||!Number.isFinite(data.total))throw {code:'INVALID_RESPONSE'};
        state.total=data.total;state.rows=new Map(data.items.map(row=>[row.id,row]));
        if(state.page>1&&!data.items.length&&data.total<=(state.page-1)*state.size){state.page--;busy(false);return load({clearMessage:false});}
        renderReports(data.items);
      }
    }catch(error){if(validEpoch(epoch))note(errorText(error),true);}
    finally{if(epoch===state.epoch)busy(false);}
  }
  byId('adminLoginForm').addEventListener('submit',async event=>{
    event.preventDefault();const button=byId('adminLoginSubmit');if(button.disabled)return;
    note('',false,'adminLoginError');button.disabled=true;button.textContent='Đang đăng nhập…';
    try{await AdminApi.login(byId('adminEmail').value.trim(),byId('adminPassword').value);await showDashboard();}
    catch(error){note(errorText(error),true,'adminLoginError');}
    // Token Turnstile chỉ dùng một lần: reset widget sau mỗi lần submit.
    finally{byId('adminPassword').value='';button.disabled=false;button.textContent='Đăng nhập';window.resetTurnstileWidgets?.();}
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
  byId('reportStatus').addEventListener('change',()=>{state.page=1;load();});
  document.querySelectorAll('[data-close]').forEach(button=>button.addEventListener('click',()=>byId(button.dataset.close).close()));
  async function submitDialog(event,errorId,dialogId,request,success){
    event.preventDefault();const button=event.submitter;if(!button||button.disabled)return;
    const epoch=state.epoch;button.disabled=true;note('',false,errorId);
    try{await request();if(validEpoch(epoch)){byId(dialogId).close();note(success);await load({clearMessage:false});}}
    catch(error){if(validEpoch(epoch))note(errorText(error),true,errorId);}finally{button.disabled=false;}
  }
  byId('adminReports').addEventListener('click',event=>{
    const imagesButton=event.target.closest('[data-images]');
    if(imagesButton){
      const container=[...byId('adminReports').querySelectorAll('[data-images-for]')].find(el=>el.dataset.imagesFor===imagesButton.dataset.images);
      if(container){imagesButton.remove();showImages(imagesButton.dataset.images,container);}
      return;
    }
    const button=event.target.closest('[data-review]');if(!button)return;
    const row=state.rows.get(button.dataset.review);if(!row)return;
    state.reportId=row.id;byId('reviewUrl').textContent=row.url;
    byId('reviewReason').innerHTML=renderReportReason(row.reason);
    const reviewImages=byId('reviewImages');reviewImages.replaceChildren();reviewImages.hidden=true;
    if(imageCount(row))showImages(row.id,reviewImages);
    byId('reviewDecision').value='blacklist';byId('reviewNote').value='';note('',false,'reviewFormError');byId('reviewDialog').showModal();
  });
  byId('reviewForm').addEventListener('submit',event=>submitDialog(event,'reviewFormError','reviewDialog',()=>
    AdminApi.request('/api/admin/reports/'+encodeURIComponent(state.reportId),{method:'PATCH',body:{decision:byId('reviewDecision').value,admin_note:byId('reviewNote').value.trim()}}),'Đã lưu quyết định xử lý báo cáo.'));
  if(AdminApi.session())showDashboard().catch(error=>{
    if(AdminApi.session()){byId('adminLogin').hidden=false;note(errorText(error),true,'adminLoginError');}
  });
})();
