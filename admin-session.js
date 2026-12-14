'use strict';

window.MovenAdminSession = (() => {
  const hosted = location.origin === 'https://ihormich.github.io' &&
    location.pathname.startsWith('/kinoglobus/');
  const base = hosted
    ? 'https://touqlmbgqmvihimjhaam.supabase.co/functions/v1/editorial-admin/'
    : '/admin-api/';
  const key = 'moven-editorial-admin-session';
  let token = null;
  let invitation = null;
  if (hosted) {
    try { token = sessionStorage.getItem(key); } catch {}
    if (location.pathname.startsWith('/kinoglobus/admin/') && location.hash) {
      const fragment = new URLSearchParams(location.hash.slice(1));
      if (fragment.get('type') === 'invite' || fragment.get('type') === 'recovery') {
        invitation = fragment.get('access_token');
      }
      if (fragment.has('access_token') || fragment.has('error')) {
        history.replaceState(null,'',location.pathname+location.search);
      }
    }
  }

  function store(value) {
    token = value;
    try {
      if (value) sessionStorage.setItem(key,value);
      else sessionStorage.removeItem(key);
    } catch {}
  }

  async function request(route, body, signal, inviteToken) {
    const headers = {Accept:'application/json','Content-Type':'application/json'};
    if (hosted) {
      const access = inviteToken || token;
      if (route !== 'login' && !access) return new Response(null,{status:401});
      if (access) headers.Authorization = 'Bearer '+access;
    }
    const response = await fetch(base+route,{
      method:body ? 'POST' : 'GET', mode:hosted ? 'cors' : 'same-origin',
      credentials:hosted ? 'omit' : 'same-origin',
      cache:'no-store',redirect:'error',signal:signal || AbortSignal.timeout(10000),headers,
      body:body ? JSON.stringify(body) : undefined
    });
    if (hosted && route === 'login' && response.ok) {
      const {accessToken} = await response.clone().json();
      if (typeof accessToken !== 'string' || !accessToken) throw Error('Invalid admin session');
      store(accessToken);
    }
    if (hosted && !inviteToken && (response.status === 401 || response.status === 403 ||
        (route === 'logout' && response.ok))) store(null);
    return response;
  }

  async function setPassword(password) {
    if (!invitation) return new Response(null,{status:401});
    const result = await request('set-password',{password},undefined,invitation);
    if (result.ok) {
      const previous = invitation;
      invitation = null;
      store(null);
      await request('logout',{},AbortSignal.timeout(3000),previous).catch(() => {});
    }
    return result;
  }

  return {request,hasInvitation:() => !!invitation,setPassword,adminPath:hosted ? '/kinoglobus/admin/' : '/admin/'};
})();
