(() => {
  'use strict';
  const root=document.documentElement;
  root.dataset.m3='on';
  const modes=document.querySelectorAll('input[name="m3Glass"]');
  const mode=['clear','matte','solid'].includes(root.dataset.m3glass)?root.dataset.m3glass:'solid';
  modes.forEach(input=>{input.checked=input.value===mode;input.addEventListener('change',()=>{
    if(!input.checked)return;
    root.dataset.m3glass=input.value;
    try{localStorage.setItem('m3GlassWeb',input.value);}catch(_){}
  });});
  const hub=document.querySelector('.screen[data-screen="hub"]'),head=hub?.querySelector('.app-head');
  if(!head)return;
  const search=document.createElement('div');
  search.className='hub-native-search';
  search.innerHTML='<input type="search" aria-label="Поиск по разделам" placeholder="Поиск" tabindex="-1"><button type="button" aria-label="Поиск по разделам" aria-expanded="false"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 4 4"/></svg></button>';
  head.insertBefore(search,head.querySelector('.hub-edit-btn'));
  const input=search.querySelector('input'),btn=search.querySelector('button');
  function filter(){
    const q=input.value.trim().toLocaleLowerCase('ru').replace(/ё/g,'е');
    hub.querySelectorAll('.hub-tile[data-hub]').forEach(tile=>{
      const text=tile.textContent.toLocaleLowerCase('ru').replace(/ё/g,'е');
      tile.toggleAttribute('data-search-hidden',!!q&&!text.includes(q));
    });
  }
  function toggle(open){
    search.classList.toggle('open',open);head.classList.toggle('searching',open);
    btn.setAttribute('aria-expanded',String(open));input.tabIndex=open?0:-1;
    if(open){input.focus();}
    else{input.value='';filter();}
  }
  btn.addEventListener('click',()=>toggle(!search.classList.contains('open')));
  input.addEventListener('input',filter);
  input.addEventListener('keydown',e=>{if(e.key==='Escape'){toggle(false);btn.focus();}});
  head.querySelector('.hub-edit-btn')?.addEventListener('click',()=>toggle(false));
  new MutationObserver(()=>{if(search.classList.contains('open'))filter();}).observe(hub,{childList:true,subtree:true});
})();
