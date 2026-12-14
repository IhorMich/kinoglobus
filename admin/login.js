'use strict';
(()=>{
  const byId=id=>document.getElementById(id);
  const form=byId('form'), pass=byId('password'), eye=byId('eye');
  const inside=byId('inside'), notice=byId('notice');
  const inviteForm=byId('invite-form');
  let busy=false, logoutPending=false;
  function reveal(show){
    pass.type=show?'text':'password';
    eye.setAttribute('aria-pressed',String(show));
    eye.setAttribute('aria-label',show?'Скрыть пароль':'Показать пароль');
  }
  function display(mode,text='',error=false){
    form.hidden=mode!=='login';
    inviteForm.hidden=mode!=='invite';
    byId('retry').hidden=mode!=='retry';
    inside.hidden=mode!=='inside';
    byId('login-shell').hidden=mode==='inside';
    document.body.classList.toggle(
      'admin-active',mode==='inside'
    );
    if(mode!=='inside'){
      window.MovenOverview.clear();
      window.MovenCalendar.clear();
    }
    if(mode==='login')window.MovenCalendar.reset();
    notice.textContent=text;
    notice.className=error?'error':'';
    byId('heading').textContent=mode==='invite'?'Задайте пароль':mode==='inside'?'Доступ подтверждён':'Вход в панель';
    byId('retry').textContent=logoutPending?'Повторить выход':'Повторить проверку';
  }
  const {request,hasInvitation,setPassword}=window.MovenAdminSession;
  async function checkSession(action){
    if(busy||hasInvitation())return;
    busy=true;
    const data=action==='login'?{email:byId('email').value.trim(),password:pass.value}:null;
    pass.value='';reveal(false);
    display('wait',action==='logout'?'Завершаем сеанс…':'Проверяем доступ…');
    try{
      if(action==='logout'){
        logoutPending=true;
        const r=await request('logout',{});
        if(![200,204,401].includes(r.status))throw Error();
        logoutPending=false;form.reset();return display('login','Вы вышли из панели.');
      }
      if(data){
        const r=await request('login',data);
        if([400,401].includes(r.status))return display('login','Неверная почта или пароль.',true);
        if(r.status===403)return display('login','У этой учётной записи нет доступа.',true);
        if(r.status===429)return display('login','Слишком много попыток. Попробуйте позже.',true);
        if(![200,204].includes(r.status))throw Error();
      }
      const r=await request('status');
      if(r.status===401)return display('login',action==='open'?'':'Сеанс завершён. Войдите снова.');
      if(r.status===403)return display('login','У этой учётной записи нет доступа.',true);
      if(r.status!==200)throw Error();
      const info=await r.json();
      if(info?.authorized!==true||typeof info.userId!=='string'||!info.userId.trim())
        return display('login','У этой учётной записи нет доступа.',true);
      form.reset();
      display('inside');
      window.MovenCalendar.open(request,info,code=>{
        display(
          'login',
          code===403
            ? 'У этой учётной записи нет доступа.'
            : 'Сеанс завершён. Войдите снова.',
          true
        );
      });
    }catch{
      display('retry',logoutPending?'Выход не подтверждён. Повторите попытку.':'Сервис входа недоступен. Проверьте подключение.',true);
    }finally{busy=false}
  }
  eye.onclick=()=>reveal(pass.type==='password');
  form.onsubmit=e=>{e.preventDefault();checkSession('login')};
  byId('logout').onclick=()=>checkSession('logout');
  byId('retry').onclick=()=>checkSession(logoutPending?'logout':'open');
  byId('refresh').onclick=()=>checkSession('refresh');
  window.addEventListener('pageshow',e=>{if(e.persisted)checkSession(logoutPending?'logout':'open')});
  document.addEventListener('visibilitychange',()=>{
    if(!document.hidden&&!inside.hidden)checkSession('refresh');
  });
  inviteForm.onsubmit=async event=>{
    event.preventDefault();
    if(busy)return;
    const password=byId('invite-password').value;
    if(password!==byId('invite-confirmation').value){
      display('invite','Пароли различаются.',true);
      return;
    }
    busy=true;
    byId('invite-submit').disabled=true;
    try{
      const response=await setPassword(password);
      if(!response.ok){
        display('invite',[401,403].includes(response.status)
          ?'Ссылка больше не действует. Запросите новое приглашение.'
          :'Не удалось сохранить пароль. Проверьте пароль и повторите попытку.',true);
        return;
      }
      inviteForm.reset();
      display('login','Пароль сохранён. Войдите в панель.');
    }catch{
      display('invite','Сервис недоступен. Повторите попытку.',true);
    }finally{
      busy=false;
      byId('invite-submit').disabled=false;
    }
  };
  if(hasInvitation())display('invite','Введите пароль длиной не менее 12 символов.');
  else checkSession('open');
})();
