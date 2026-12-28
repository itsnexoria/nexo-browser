let drawn,page='Profiles';
function settings(s){
  const key=JSON.stringify([page,s.accounts,s.google,s.prefs,s.ui,s.shield,s.side]);if(key===drawn)return;drawn=key;
  const u=s.ui,b=(text,fn,cls='')=>el('button',{className:'act '+cls,textContent:text,onclick:fn});
  const row=(title,sub,...kids)=>el('div',{className:'row'},el('p',{},el('b',{textContent:title}),el('small',{textContent:sub})),...kids);
  const input=(type,value,fn,props={})=>{const i=el('input',{type,...props,onchange:()=>fn(type==='checkbox'?i.checked:i.value)});if(type==='checkbox')i.checked=!!value;else i.value=value;return i};
  const pick=(value,opts,fn)=>el('div',{className:'seg'},...opts.map(o=>{const [v,name]=[o].flat();return el('button',{textContent:name??v,className:String(v)===String(value)?'on':'',onclick:()=>fn(v)})}));
  const colour=(value,fn)=>el('div',{className:'seg sw'},...['#7c6cf0','#2f81f7','#2ea66f','#e8833a','#e5534b','#d6589f','#202030'].map(c=>{const x=el('button',{ariaLabel:c,className:c===value?'on':'',onclick:()=>fn(c)});x.style.background=c;return x}),el('input',{className:'field',value,ariaLabel:'Hex colour',onchange:e=>/^#[0-9a-f]{6}$/i.test(e.target.value)&&fn(e.target.value)}));
  const set=k=>v=>run('ui',[k,v]),pref=k=>v=>run('set',[k,v]);
  const toggle=(title,k)=>row(title,'',input('checkbox',u[k],set(k)));
  const card=(title,...rows)=>[el('h2',{textContent:title}),el('section',{},...rows)];
  const views={
    Profiles:()=>card('Google accounts and profiles',...s.accounts.map(a=>{const g=s.google[a.id]||{};
      return el('div',{className:'row'},letter(a.name,a.color),el('p',{},input('text',a.name,v=>run('edit',[a.id,{name:v}]),{className:'name'}),el('small',{textContent:g.in?g.email||'Signed in (open Gmail once to show the address)':'Not signed in to Google'})),
        colour(a.color,v=>run('edit',[a.id,{color:v}])),
        ...(g.in?[b('Manage',()=>run('manage',a.id)),b('Sign out',()=>run('signout',a.id))]:[b('Sign in with Google',()=>run('signin',a.id),'main')]),
        ...(s.accounts.length>1?[b('Delete',()=>run('del',a.id),'bad')]:[]))}),
      row('Add another account','Creates a new profile',b('Add account',()=>run('addgoogle'),'main'))),
    Appearance:()=>[...card('Theme',row('Mode','',pick(u.theme,[['system','System'],['light','Light'],['dark','Dark']],set('theme'))),
        row('Accent colour','Overrides the profile colour',colour(u.accent,set('accent')),b('Use profile colour',()=>run('ui',['accent','']))),
        row('Font','',pick(u.font,Object.keys(FONTS),set('font'))),
        row('Vertical tabs','Ctrl+B',input('checkbox',s.side,()=>run('side')))),
      ...card('Background',row('Style','',pick(u.bg,[...Object.keys(BG),['color','solid colour'],['image','my picture']],set('bg'))),
        row('Solid colour','',colour(u.color,v=>{run('ui',['color',v]);run('ui',['bg','color'])})),
        row('Your picture',u.image?'Picture saved':'JPG, PNG, WebP or GIF',b('Choose picture…',()=>run('image'),'main')),
        row('Picture darkness','',input('range',u.dim,set('dim'),{min:0,max:80}))),
      ...card('Site tiles',row('Size','',input('range',u.tile,set('tile'),{min:80,max:150})),row('Corner roundness','',input('range',u.radius,set('radius'),{min:0,max:40})))],
    'New tab':()=>card('What to show',toggle('Clock','clock'),toggle('12-hour clock','h12'),toggle('Search box','search'),toggle('Site bar','sites'),toggle('Recent pages','recent'),toggle('Widgets','widgets'),
      row('Greeting','Leave empty for the default',input('text',u.greeting,set('greeting'),{className:'field'})),
      row('Site bar','Right-click a tile to edit it, drag to reorder',b('Restore default sites',()=>run('sites',null),'bad'))),
    'Search and privacy':()=>card('Search and privacy',row('Search engine','',pick(s.prefs.engine,['Google','DuckDuckGo','Brave','Bing'],pref('engine'))),
      row('Block ads and trackers','Basic list of common ad hosts',input('checkbox',s.shield,()=>run('shield'))),
      row('Clear browsing data','Current profile. Signs you out.',b('Clear…',()=>run('wipe'),'bad'))),
    System:()=>card('System',row('Memory saver','Sleep unused tabs after',pick(s.prefs.sleep,[[0,'Never'],[5,'5 minutes'],[15,'15 minutes'],[60,'1 hour']],pref('sleep'))),
      row('Keep running in tray','',input('checkbox',s.prefs.tray,pref('tray'))),
      ...(s.win?[row('Start with Windows','',input('checkbox',s.prefs.startup,pref('startup')))]:[]),row('Version',s.prefs.version))
  };
  $('#settings').replaceChildren(el('nav',{},el('h1',{textContent:'Settings'}),...Object.keys(views).map(n=>el('button',{textContent:n,className:n===page?'on':'',onclick:()=>{page=n;settings(S)}}))),el('div',{},...views[page]()));
}
