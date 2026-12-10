export const WATCH = `(() => {
  const cache = window.__jevFast ||= {ids:new WeakMap(), nodes:new Map(), next:1};
  if (!cache.watch) {
    cache.changes=0; cache.last=0; cache.due=0;
    const styled=new WeakMap(), bump=()=>{cache.changes++; cache.last=performance.now();};
    cache.watch=new MutationObserver(records=>{
      const now=performance.now(); let real=false;
      for (const r of records) {
        if (r.attributeName && r.oldValue===r.target.getAttributeNS(r.attributeNamespace,r.attributeName)) continue;
        if (r.attributeName!=='style' || now-(styled.get(r.target)??-1e9)>200) real=true;
        if (r.attributeName==='style') styled.set(r.target,now);
      }
      if (real) bump();
    });
    cache.watch.observe(document,{subtree:true,childList:true,attributes:true,attributeOldValue:true,characterData:true});
    for (const type of ['input','change']) addEventListener(type,bump,true);
  }
  return cache;
})()`;

export const SNAPSHOT = `(() => {
  if (!document.body) return null;
  const cache = ${WATCH};
  const identity = e => {
    if (!cache.ids.has(e)) cache.ids.set(e,cache.next++);
    const id=cache.ids.get(e); cache.nodes.set(id,e); return id;
  };
  for (const [id,e] of cache.nodes) if (!e.isConnected) cache.nodes.delete(id);
  const safe = e => !['password','file','hidden'].includes(e.type);
  const toggle = e => e.tagName==='INPUT' && ['checkbox','radio'].includes(e.type);
  const inView = r => r.bottom>0 && r.right>0 && r.top<innerHeight && r.left<innerWidth;
  const visible = e => !e.closest('[inert]') &&
    e.checkVisibility({checkOpacity:!toggle(e) && e.tagName!=='SELECT',checkVisibilityCSS:true});
  const name = (e,seen=new Set()) => {
    if (!e || seen.has(e)) return '';
    seen.add(e);
    const referenced=(e.getAttribute('aria-labelledby')||'').split(/\\s+/)
      .map(id=>name(document.getElementById(id),seen)).filter(Boolean).join(' ');
    return referenced || e.getAttribute('aria-label') ||
      [...(e.labels||[])].map(l=>name(l,seen)).filter(Boolean).join(' ') ||
      (['button','submit','reset'].includes(e.type) ? e.value : '') || e.getAttribute('alt') ||
      (['INPUT','SELECT'].includes(e.tagName) ? '' : [...e.childNodes].map(n=>n.nodeType===3 ? n.textContent :
        n.nodeType===1 && n.getAttribute('aria-hidden')!=='true' ? name(n,seen) : '').join(' ').trim()) ||
      e.getAttribute('title') || e.getAttribute('placeholder') || '';
  };
  const roles=['button','link','checkbox','radio','switch','tab','menuitem','menuitemradio',
    'option','gridcell','combobox','textbox','searchbox','spinbutton'];
  const selector='a[href],button,input,textarea,select,summary,[contenteditable]:not([contenteditable="false"]),'+
    roles.map(role=>'[role="'+role+'"]').join(',');
  const dated=['date','time','datetime-local','month','week'];
  const role = e => {
    const explicit=e.getAttribute('role');
    if (roles.includes(explicit)) return explicit;
    if (e.tagName==='BUTTON' || e.tagName==='SUMMARY') return 'button';
    if (e.tagName==='A') return 'link';
    if (e.tagName==='SELECT') return 'combobox';
    if (e.tagName==='TEXTAREA' || e.isContentEditable) return 'textbox';
    if (e.tagName==='INPUT') {
      if (toggle(e)) return e.type;
      if (['button','submit','reset','image'].includes(e.type)) return 'button';
      if (e.type==='search') return 'searchbox';
      if (e.type==='number') return 'spinbutton';
      if (['text','email','url','tel',...dated].includes(e.type)) return 'textbox';
    }
    return null;
  };
  cache.dated=e=>e.tagName==='INPUT' && dated.includes(e.type);
  cache.probe=()=>({url:location.href,doc:performance.timeOrigin,changes:cache.changes,scroll:scrollY});
  cache.point=e=>{
    const via=hit=>[e,...(e.labels||[])].find(l=>l.contains(hit));
    let cover=null;
    for (const p of toggle(e) ? [e,...e.labels] : [e]) {
      if (!inView(p.getBoundingClientRect()) || !visible(p)) continue;
      for (const r of [...p.getClientRects()].slice(0,4)) {
        if (!r.width || !r.height) continue;
        for (const [fx,fy] of [[.5,.5],[.2,.5],[.8,.5],[.5,.2],[.5,.8]]) {
          const x=r.x+r.width*fx, y=r.y+r.height*fy;
          if (x<0 || y<0 || x>=innerWidth || y>=innerHeight) continue;
          const hit=document.elementFromPoint(x,y), target=via(hit);
          if (target) return {x,y,target};
          cover ||= hit;
        }
      }
    }
    return cover && {cover};
  };
  cache.describe=e=>{
    let n=e, text='';
    while (n.parentElement && n!==document.body && !(text=name(n).replace(/\\s+/g,' ').trim())) n=n.parentElement;
    return (n.getAttribute('role')||n.tagName.toLowerCase())+(text ? ' "'+text.slice(0,60)+'"' : '');
  };
  cache.pageKey=()=>[performance.timeOrigin,location.href,scrollX,scrollY,innerWidth,innerHeight,
    [...document.querySelectorAll('input,textarea,select')].filter(safe)
      .map(e=>[identity(e),e.value,e.checked,e.selectedIndex,e.disabled,e.readOnly])];
  cache.guard=e=>{
    if (!e?.isConnected || !visible(e)) return null;
    const scope=e.closest('form,dialog,[role="dialog"],article,li,tr,[role="row"]') || e.parentElement;
    return [identity(e),role(e),name(e),e.value??null,e.checked??null,e.selectedIndex??null,
      e.readOnly??null,e.matches(':disabled'),e.getAttribute('aria-disabled'),
      e.getAttribute('aria-expanded'),e.getAttribute('aria-checked'),e.getAttribute('aria-selected'),
      e.getAttribute('href'),scope?.innerText?.slice(0,6000)||''];
  };
  const candidates=[], offered=new Set();
  const offer=(e,at,base)=>{
    const r=e.getBoundingClientRect();
    base.rect={x:r.x,y:r.y,w:r.width,h:r.height};
    if (at.target) offered.add(base.node);
    return base;
  };
  for (const e of document.querySelectorAll(selector)) {
    if (!safe(e) || e.matches(':disabled')) continue;
    const rname=role(e);
    if (!rname || (rname==='gridcell' && e.querySelector('button,[role="button"]'))) continue;
    const at=cache.point(e);
    if (!at) continue;
    const base=offer(e,at,{node:identity(e),role:rname,label:name(e)||rname});
    for (const key of ['checked','selected','expanded']) {
      const value=e.getAttribute('aria-'+key);
      if (value!==null) base[key]=value;
    }
    if (toggle(e)) base.checked=String(e.checked);
    if (e.tagName==='SELECT') {
      for (const o of e.options) if (!o.selected && !o.disabled && !o.closest('optgroup[disabled]'))
        candidates.push({...base,kind:'select',value:o.value,
          current_value:[...e.selectedOptions].map(o=>o.label).join(', '),label:base.label+' → '+o.label});
    } else {
      const editable=!e.readOnly && e.getAttribute('aria-readonly')!=='true' &&
        (['textbox','searchbox','spinbutton'].includes(rname) ||
          (rname==='combobox' && ['INPUT','TEXTAREA'].includes(e.tagName)));
      const value=toggle(e) ? '' : 'value' in e ? String(e.value) :
        e.isContentEditable || rname==='combobox' ? e.innerText.trim() : '';
      candidates.push({...base,kind:editable?'fill':'click',value});
      if (editable) candidates.push({...base,kind:'click',value,label:'Open '+base.label});
    }
  }
  const cursors=new Map(), pointer=e=>{
    let value=cursors.get(e);
    if (value===undefined) cursors.set(e,value=getComputedStyle(e).cursor==='pointer');
    return value;
  };
  const native=new Set(['A','BUTTON','SELECT','TEXTAREA','INPUT','SCRIPT','STYLE','NOSCRIPT','TEMPLATE']);
  const tree=document.createTreeWalker(document.body,NodeFilter.SHOW_ELEMENT,
    {acceptNode:e=>native.has(e.tagName) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT});
  let extra=0;
  for (let e=tree.nextNode(); e && extra<40; e=tree.nextNode()) {
    if (!pointer(e) || pointer(e.parentElement) || !inView(e.getBoundingClientRect()) ||
      e.control || e.closest(selector) || e.querySelector(selector)) continue;
    const at=cache.point(e), label=at && name(e).replace(/\\s+/g,' ').slice(0,120);
    if (!label) continue;
    candidates.push({...offer(e,at,{node:identity(e),role:'button',label}),kind:'click',value:''});
    if (at.target) extra++;
  }
  const words=[], walker=document.createTreeWalker(document.body,NodeFilter.SHOW_TEXT);
  const range=document.createRange(); let node,length=0;
  while ((node=walker.nextNode()) && length<6000) {
    const value=node.textContent.trim(), parent=node.parentElement;
    if (!value || !parent || parent.closest('script,style,noscript,template,[aria-hidden="true"]') || !visible(parent)) continue;
    range.selectNodeContents(node); const r=range.getBoundingClientRect();
    if (r.width>0 && r.height>0 && inView(r)) {
      words.push(value); length+=value.length;
    }
  }
  const text=words.join('\\n').slice(0,6000), height=document.documentElement.scrollHeight;
  const actions=candidates.filter(a=>offered.has(a.node));
  const page_key=cache.pageKey(), guards={};
  for (const a of actions) if (!(a.node in guards)) guards[a.node]=cache.guard(cache.nodes.get(a.node));
  const semantics=candidates.map(({rect,...action})=>action);
  const marker=[performance.timeOrigin,location.href,scrollX,scrollY,innerWidth,innerHeight,
    document.title,text,semantics,page_key[6]];
  const omitted_actions=Math.max(0,actions.length-250);
  actions.splice(250);
  actions.forEach((a,i)=>a.id='e'+(i+1));
  if (scrollY+innerHeight<height-2) actions.push({id:'scroll_down',kind:'scroll',label:'Scroll down',delta:560});
  if (scrollY>0) actions.push({id:'scroll_up',kind:'scroll',label:'Scroll up',delta:-560});
  actions.push({id:'wait',kind:'wait',label:'Wait for the page to update'});
  return {url:location.href,title:document.title,w:innerWidth,h:innerHeight,text,
    scroll:{y:scrollY,height},actions,marker,page_key,guards,omitted_actions,probe:cache.probe()};
})()`;
