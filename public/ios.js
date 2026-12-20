'use strict';
(() => {
  const root=document.documentElement;
  const standalone=window.matchMedia('(display-mode: standalone)').matches||window.navigator.standalone===true;
  const appleMobile=/iPad|iPhone|iPod/i.test(navigator.userAgent)||(navigator.platform==='MacIntel'&&navigator.maxTouchPoints>1);
  if(standalone)root.classList.add('installed-app');
  if(appleMobile)root.classList.add('apple-mobile');
  const dialog=document.getElementById('ios-install-dialog');
  let trigger=null;
  document.querySelectorAll('[data-install-ios]').forEach(button=>button.addEventListener('click',()=>{
    trigger=button;
    if(typeof dialog.showModal==='function')dialog.showModal();else dialog.setAttribute('open','');
    document.getElementById('close-ios-install').focus();
  }));
  const closeDialog=()=>{if(typeof dialog.close==='function')dialog.close();else {dialog.removeAttribute('open');trigger?.focus();}};
  document.getElementById('close-ios-install').addEventListener('click',closeDialog);
  dialog.addEventListener('close',()=>trigger?.focus());
  dialog.addEventListener('click',event=>{if(event.target===dialog)closeDialog();});
  if(!('serviceWorker' in navigator)||(/Android/i.test(navigator.userAgent)&&/\bwv\b/i.test(navigator.userAgent)))return;

  const getRegistration=()=>navigator.serviceWorker.register('/sw.js',{scope:'/'}).then(()=>navigator.serviceWorker.ready);
  let registration=getRegistration();
  registration.catch(()=>{});
  if(!standalone||!appleMobile)return;
  const panel=document.getElementById('ios-notifications'),button=document.getElementById('ios-push-toggle'),status=document.getElementById('ios-push-status');
  const supported='PushManager' in window&&'Notification' in window;
  let account=null,version=0,reg=null,key=null,subscription=null,connected=false,busy=false,lastError='';
  let optedOut=false;try{optedOut=localStorage.getItem('chatnow-ios-push-disabled')==='1';}catch{}
  function setOptOut(value){optedOut=value;try{if(value)localStorage.setItem('chatnow-ios-push-disabled','1');else localStorage.removeItem('chatnow-ios-push-disabled');}catch{}}
  const show=(text,action,disabled=false)=>{
    status.textContent=text;button.textContent=action;button.disabled=disabled;
  };
  const valid=v=>v===version&&!!account;
  const bytes=value=>Uint8Array.from(atob(value.replace(/-/g,'+').replace(/_/g,'/')),c=>c.charCodeAt(0));
  async function api(path,data){
    const response=await fetch('/api/web-push/'+path,{cache:'no-store',credentials:'same-origin',...(data===undefined?{}:{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(data)})});
    if(!response.ok){const error=await response.json().catch(()=>({}));throw new Error(error.error||'Could not connect notifications.');}
    return response.json();
  }
  function render(){
    if(!account)return;
    if(!supported){show('Update to iOS 16.4 or newer to use notifications.','Unavailable',true);return;}
    if(Notification.permission==='denied'){show('Notifications are blocked. Allow ChatNow in iPhone Settings.','Blocked',true);return;}
    if(connected){show(lastError||'New messages will notify this device.','Disable',busy);return;}
    if(busy){show('Connecting notifications…','Please wait',true);return;}
    if(!reg||!key){show('Notifications could not connect. Try again.','Retry');return;}
    show(lastError||'Get notified when ChatNow is closed.','Enable');
  }
  async function sync(){
    if(!account||!supported||busy){render();return;}
    const v=version;busy=true;connected=false;lastError='';render();
    try{
      registration=registration.catch(()=>getRegistration());
      const [ready,config]=await Promise.all([registration,api('key')]);
      if(!valid(v))return;
      reg=ready;key=bytes(config.publicKey);
      subscription=await reg.pushManager.getSubscription();
      if(!valid(v))return;
      if(Notification.permission==='granted'&&subscription&&!optedOut){
        await api('subscribe',subscription.toJSON());
        if(valid(v))connected=true;
      }
    }catch{if(valid(v)){reg=null;key=null;connected=false;}}
    finally{if(valid(v)){busy=false;render();}}
  }
  document.addEventListener('chatnow:account',event=>{
    version++;account=event.detail;connected=false;busy=false;lastError='';reg=null;key=null;subscription=null;
    panel.hidden=!account;
    if(account){render();sync();}
  });
  button.addEventListener('click',()=>{
    if(!account||busy||!supported)return;
    if(!reg||!key){sync();return;}
    const v=version;lastError='';
    if(connected){
      busy=true;render();
      (async()=>{
        try{
          if(subscription)await api('remove',{endpoint:subscription.endpoint});
          if(valid(v)){setOptOut(true);connected=false;}
          if(subscription)await subscription.unsubscribe();
          if(valid(v))subscription=null;
        }catch(error){if(valid(v))lastError=error.message;}
        finally{if(valid(v)){busy=false;render();}}
      })();return;
    }
    // Invoke subscribe directly inside the tap; asynchronous preparation is
    // done in sync() so Safari's user-activation requirement is preserved.
    busy=true;render();
    let pending;
    try{pending=subscription?Promise.resolve(subscription):reg.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:key});}
    catch(error){pending=Promise.reject(error);}
    pending.then(async sub=>{
      if(!valid(v))return;
      subscription=sub;
      await api('subscribe',sub.toJSON());
      if(valid(v)){setOptOut(false);connected=true;}
    }).catch(error=>{if(valid(v)){connected=false;lastError=error.message||'Could not enable notifications.';}})
      .finally(()=>{if(valid(v)){busy=false;render();}});
  });
  document.addEventListener('visibilitychange',()=>{if(!document.hidden&&account&&!busy)sync();});
})();
