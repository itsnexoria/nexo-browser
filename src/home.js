const BG={aurora:'radial-gradient(60% 55% at 15% 10%,color-mix(in srgb,var(--p) 45%,transparent),transparent),radial-gradient(50% 50% at 90% 20%,#d6589f40,transparent),radial-gradient(70% 60% at 60% 105%,#1fb6a640,transparent),var(--page)',
 plain:'var(--page)',accent:'linear-gradient(160deg,color-mix(in srgb,var(--p) 45%,var(--page)),var(--page) 70%)',sunset:'linear-gradient(160deg,#3b1c6b,#b5446e,#ee9b5a)',ocean:'linear-gradient(160deg,#06283d,#1363a0,#3fb8af)',forest:'linear-gradient(160deg,#0b2b1f,#1f6f50,#8fbf6b)'};
const FONTS={system:'"Segoe UI",system-ui,sans-serif',serif:'Georgia,serif',rounded:'Nunito,Quicksand,"Segoe UI",sans-serif',mono:'"Cascadia Code","Ubuntu Mono",monospace'};
function look(u){
  const r=document.documentElement.style,m=$('main'),pic=u.bg==='image'&&u.image;
  m.style.background=pic?`linear-gradient(rgb(0 0 0/${u.dim}%),rgb(0 0 0/${u.dim}%)),url("${u.image}") center/cover`:u.bg==='color'?u.color:BG[u.bg]||BG.aurora;
  m.classList.toggle('pic',!!pic||['sunset','ocean','forest'].includes(u.bg));
  r.setProperty('--r',u.radius+'px');r.setProperty('--tile',u.tile+'px');document.body.style.fontFamily=FONTS[u.font];
}
function tick(){
  const u=S?.ui;if(!u)return;
  $('#clock').textContent=new Date().toLocaleTimeString([],{hour:'2-digit',minute:'2-digit',hour12:u.h12});
}
setInterval(()=>tick(),5000);
const icon=(name,link)=>{const fallback=letter(name);try{const i=el('img',{className:'ico',src:new URL(/^https?:/.test(link)?link:'https://'+link).origin+'/favicon.ico',alt:'',onerror:()=>i.replaceWith(fallback)});return i}catch{return fallback}};
function editSite(i){
  const site=S.sites[i]||{title:'',url:''};
  const title=el('input',{value:site.title,placeholder:'Name'}),link=el('input',{value:site.url,placeholder:'Address, e.g. youtube.com'});
  const done=list=>{d.remove();if(list)run('sites',list)};
  const save=()=>{if(!link.value.trim())return link.focus();const list=[...S.sites];list[i??list.length]={title:title.value.trim()||link.value.trim(),url:link.value.trim()};done(list)};
  const d=el('dialog',{oncancel:()=>d.remove(),onkeydown:e=>e.key==='Enter'&&e.target.tagName==='INPUT'&&save()},el('h3',{textContent:site.url?'Edit site':'Add site'}),title,link,
    el('div',{},...(site.url?[el('button',{className:'act bad',textContent:'Remove',onclick:()=>done(S.sites.filter((x,n)=>n!==i))})]:[]),el('button',{className:'act',textContent:'Cancel',onclick:()=>done()}),el('button',{className:'act main',textContent:'Save',onclick:save})));
  document.body.append(d);d.showModal();
}
async function home(s,acc){
  const u=s.ui,h=new Date().getHours();tick();
  $('#clock').hidden=!u.clock;$('#q').hidden=!u.search;
  $('#hi').textContent=u.greeting||(h<12?'Good morning':h<18?'Good afternoon':'Good evening')+', '+acc.name;
  const sites=s.sites.map((x,i)=>el('button',{title:x.url+'\nRight-click to edit, drag to reorder',draggable:true,onclick:()=>go(x.url),oncontextmenu:()=>editSite(i),
    ondragstart:e=>e.dataTransfer.setData('text',i),ondragover:e=>e.preventDefault(),ondrop:e=>{e.preventDefault();const list=[...s.sites];list.splice(i,0,...list.splice(+e.dataTransfer.getData('text'),1));run('sites',list)}},icon(x.title,x.url),el('span',{textContent:x.title})));
  $('#widgets').hidden=!u.widgets;widgets();
  $('#marks').hidden=!u.sites;
  $('#marks').replaceChildren(...sites,el('button',{title:'Add site',onclick:()=>editSite()},el('i',{className:'ico',textContent:'+'}),el('span',{textContent:'Add site'})));
  const card=x=>el('button',{className:'card',title:x.url,onclick:()=>go(x.url)},icon(x.title,x.url),el('span',{textContent:x.title}));
  const recent=u.recent?(await nexo.suggest('')).filter(r=>!s.bookmarks.some(b=>b.url===r.url)):[];
  const block=(name,list)=>list.length?[el('h2',{textContent:name}),el('div',{className:'grid'},...list.map(card))]:[];
  $('#recent').replaceChildren(...block('Bookmarks',s.bookmarks),...block('Jump back in',recent));
}
