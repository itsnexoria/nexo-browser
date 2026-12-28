const W={todo:'To-do',notes:'Notes',calendar:'Calendar',countdown:'Countdown',timer:'Focus timer'};
let left=1500,running=false,show=()=>{};
setInterval(()=>{if(running&&left>0){left--;show()}else running=false},1000);
function widgets(){
  const list=structuredClone(S.widgets),keep=()=>run('widgets',list),redraw=()=>{keep();paintW()};
  const b=(text,fn,label=text)=>el('button',{className:'mini',textContent:text,ariaLabel:label,onclick:fn});
  const field=(props,fn)=>el('input',{className:'field',...props,onchange:e=>fn(e.target.value)});
  const move=(i,d)=>{const j=i+d;if(j<0||j>=list.length)return;[list[i],list[j]]=[list[j],list[i]];redraw()};
  const body={
    notes:w=>[el('textarea',{value:w.text||'',placeholder:'Write something…',onchange:e=>{w.text=e.target.value;keep()}})],
    todo:w=>[...(w.items||=[]).map((t,i)=>el('label',{className:t.done?'done':''},el('input',{type:'checkbox',checked:!!t.done,onchange:()=>{t.done=!t.done;redraw()}}),el('span',{textContent:t.text}),b('×',()=>{w.items.splice(i,1);redraw()},'Delete task'))),
      field({placeholder:'Add a task, then Enter'},v=>{if(v.trim()){w.items.push({text:v.trim()});redraw()}})],
    calendar:()=>{const n=new Date(),first=(new Date(n.getFullYear(),n.getMonth(),1).getDay()+6)%7,days=new Date(n.getFullYear(),n.getMonth()+1,0).getDate();
      return [el('p',{textContent:n.toLocaleDateString([],{month:'long',year:'numeric'})}),el('div',{className:'cal'},...['M','T','W','T','F','S','S'].map(d=>el('small',{textContent:d})),...Array.from({length:first},()=>el('i')),...Array.from({length:days},(x,i)=>el('span',{textContent:i+1,className:i+1===n.getDate()?'today':''})))]},
    countdown:w=>{const d=Math.ceil((new Date(w.date+'T00:00')-Date.now())/864e5);
      return [el('strong',{textContent:isNaN(d)?'–':Math.max(0,d)}),el('p',{textContent:'days to '+(w.name||'your event')}),field({value:w.name||'',placeholder:'Event name'},v=>{w.name=v;redraw()}),field({value:w.date||'',placeholder:'Date: YYYY-MM-DD'},v=>{w.date=v;redraw()})]},
    timer:()=>{const t=el('strong');show=()=>t.textContent=Math.floor(left/60)+':'+String(left%60).padStart(2,'0');show();
      return [t,el('div',{className:'seg'},b('Start / pause',()=>running=!running),...[25,5,15].map(m=>b(m+' min',()=>{left=m*60;running=false;show()})))]}
  };
  function paintW(){
    $('#widgets').replaceChildren(...list.map((w,i)=>el('article',{},el('header',{},el('b',{textContent:W[w.type]}),b('‹',()=>move(i,-1),'Move left'),b('›',()=>move(i,1),'Move right'),b('×',()=>{list.splice(i,1);redraw()},'Remove widget')),...body[w.type](w))),
      el('div',{id:'adder'},...Object.entries(W).map(([type,name])=>b('+ '+name,()=>{list.push({type});redraw()}))));
  }
  paintW();
}
