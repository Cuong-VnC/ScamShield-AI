const AdminApi = (() => {
  const key='scamshield_admin_live_v1';
  let current=null, refreshing, revision=0;
  try { current=JSON.parse(sessionStorage.getItem(key)); } catch {}
  if (!current || typeof current.access_token!=='string') current=null;
  const failure=(status,code)=>Object.assign(new Error(code),{status,code});
  function redact(value) {
    if (Array.isArray(value)) return value.map(redact);
    if (value && typeof value==='object') return Object.fromEntries(Object.entries(value).map(([k,v])=>[
      k,/token|password|authorization|secret|apikey/i.test(k)?'[đã ẩn]':redact(v)
    ]));
    return value;
  }
  function trace(detail) { window.dispatchEvent(new CustomEvent('admin-request',{detail:redact(detail)})); }
  function save(data) {
    revision++; current=data;
    try { data?sessionStorage.setItem(key,JSON.stringify(data)):sessionStorage.removeItem(key); } catch {}
    window.dispatchEvent(new Event('admin-session'));
  }
  async function refresh() {
    if (!current?.refresh_token) {save(null);throw failure(401,'AUTH_REQUIRED');}
    const expectedRevision=revision;
    if (!refreshing) refreshing=request('/api/admin/auth/refresh',{
      method:'POST',body:{refresh_token:current.refresh_token},auth:false,retry:false
    }).then(data=>{if(revision!==expectedRevision)throw failure(401,'AUTH_REQUIRED');save(data);return data;}).catch(error=>{
      if (revision===expectedRevision && [401,403].includes(error.status))save(null);throw error;
    }).finally(()=>{refreshing=null;});
    return refreshing;
  }
  async function request(path,{method='GET',body,auth=true,retry=true,token=null}={}) {
    if (!path.startsWith('/api/admin/'))throw failure(0,'INVALID_PATH');
    if (auth && !current)throw failure(401,'AUTH_REQUIRED');
    if (auth && current.expires_at*1000<Date.now()+30000)await refresh();
    if(auth && !current)throw failure(401,'AUTH_REQUIRED');
    const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),25000);
    let response,data;const started=Date.now();
    try {
      const headers={Accept:'application/json'};
      if(body!==undefined)headers['Content-Type']='application/json';
      if(auth || token)headers.Authorization='Bearer '+(token || current.access_token);
      response=await fetch(ADMIN_API_BASE+path,{method,headers,body:body===undefined?undefined:JSON.stringify(body),
        signal:controller.signal,cache:'no-store',credentials:'omit',redirect:'error'});
      data=response.status===204?null:await response.json().catch(()=>null);
    } catch(error) {trace({method,path,status:0,ms:Date.now()-started,request:body,response:{error:error.name==='AbortError'?'TIMEOUT':'NETWORK'}});throw failure(0,error.name==='AbortError'?'TIMEOUT':'NETWORK');}
    finally {clearTimeout(timer);}
    trace({method,path,status:response.status,ms:Date.now()-started,request:body,response:data});
    if(response.status===401 && auth && retry && current?.refresh_token){await refresh();return request(path,{method,body,auth,retry:false});}
    if(!response.ok){
      if(auth && [401,403].includes(response.status))save(null);
      throw failure(response.status,data?.error_code||(response.status===422?'INVALID_REQUEST':'REQUEST_FAILED'));
    }
    if(response.status!==204 && data===null)throw failure(response.status,'INVALID_RESPONSE');
    return data;
  }
  return {request,session:()=>current,query:values=>{
    const q=new URLSearchParams();Object.entries(values).forEach(([k,v])=>{if(v!==''&&v!==null&&v!==undefined)q.set(k,v);});return q.toString();
  },login:async(email,password)=>{
    // Token Turnstile từ widget trong form đăng nhập (rỗng nếu widget không tải
    // được — backend quyết định chấp nhận hay trả CAPTCHA_REQUIRED).
    const captchaToken=document.querySelector('[name="cf-turnstile-response"]')?.value||'';
    const data=await request('/api/admin/auth/login',{method:'POST',body:{email,password,captcha_token:captchaToken},auth:false});
    if(!data?.access_token||data.profile?.role!=='admin')throw failure(403,'ADMIN_REQUIRED');save(data);return data;
  },logout:async()=>{const previous=current;save(null);if(previous)await request('/api/admin/auth/logout',{method:'POST',auth:false,retry:false,token:previous.access_token});}};
})();
