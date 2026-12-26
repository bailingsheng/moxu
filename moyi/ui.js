'use strict'
const $=id=>document.getElementById(id),call=window.moyi.call
const paths={plus:'M12 5v14M5 12h14',file:'M5 3h9l5 5v13H5z M14 3v6h5 M8 13h8 M8 17h6',save:'M12 3v12m-5-5 5 5 5-5 M4 16v5h16v-5',box:'M3 4h18v5H3z M5 9v11h14V9 M10 13h4',info:'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0 M12 11v6 M12 7v.5',shield:'M12 2 3 6v5q0 7 9 11 9-4 9-11V6z M8 12l3 3 5-6',clip:'M20 11 11 20a6 6 0 0 1-8-8l10-10a4 4 0 0 1 6 6L9 18a2 2 0 0 1-3-3l9-9',arrow:'M4 12h16 M14 6l6 6-6 6',review:'M4 7h16l-4-4 M20 17H4l4 4',plan:'M3 3h7v6H3z M14 15h7v6h-7z M6 9v9h8 M14 6h7'}
Object.assign(paths,{
  chat:'M6 3.5h12a3 3 0 0 1 3 3v9a3 3 0 0 1-3 3H10L4 22v-4.3a3 3 0 0 1-1-2.2v-9a3 3 0 0 1 3-3Z',
  folder:'M3 18V6a2 2 0 0 1 2-2h5l2 3h7a2 2 0 0 1 2 2v1H6l-3 9h16l3-9h-2',
  code:'M7 6 1.5 12 7 18M17 6l5.5 6-5.5 6M14 4l-4 16',
  go:'M6 18 18 6M7 6h11v11',down:'M6 9l6 6 6-6',check:'m5 12 4 4L19 6',
  import:'M3 13v6a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-6M3 13h5l2 3h4l2-3h5M12 2v9M8 7l4 4 4-4',
  meter:'M3 19a10 10 0 1 1 18 0ZM12 15l5-6M5.5 10l1.5 1M12 6v1.5',
  team:'M2 20v-1a5 5 0 0 1 5-5h4a5 5 0 0 1 5 5v1M9 3a4 4 0 1 0 0 8 4 4 0 0 0 0-8M16 4a3.6 3.6 0 0 1 0 7M18 14a5 5 0 0 1 4 5v1',
  route:'M3 6l2 2 4-4M13 6h8M3 16l2 2 4-4M13 16h8'
})
function icon(id){return '<svg aria-hidden="true" width="17" height="17" viewBox="0 0 24 24" stroke="currentColor" stroke-width="1.7" fill="none" stroke-linejoin="round" stroke-linecap="round"><path d="'+paths[id]+'"/></svg>'}
document.querySelectorAll('i[data-i]').forEach(i=>i.innerHTML=icon(i.dataset.i))
function reportLayout(){
  window.moyi.reportLayout?.({
    hideNav:document.body.classList.contains('hideNav'),
    hideAside:document.body.classList.contains('hideAside')
  })
}
// The host owns the top bar. Keep layout choices across flips and restarts.
const panes={nav:'hideNav',aside:'hideAside'}
for(const key of Object.values(panes)){
  try{document.body.classList.toggle(key,localStorage.getItem(key)==='true')}catch{}
}
window.moyi.onTogglePane(which=>{
  if(!Object.hasOwn(panes,which))return
  const key=panes[which]
  const hide=document.body.classList.toggle(key)
  try{localStorage.setItem(key,String(hide))}catch{}
  reportLayout()
})
window.moyi.onTheme?.(info=>{
  if(!info)return
  if(info.theme)document.documentElement.dataset.theme=info.theme
  if(info.stylePreset)document.documentElement.dataset.style=info.stylePreset
})
function el(t,box,s,cls=''){let e=document.createElement(t);e.className=cls;e.textContent=s;box.append(e);return e}
function showMessage(parent,message){
  const box=el('div',parent,'','content')
  if(message.who==='ref'||message.who==='me'){box.textContent=message.text;return}
  const inline=text=>{
    text=text.replace(/^#{1,4} (.+)$/gm,'**$1**')
    for(const [i,piece] of text.split(/(\x60[^\x60\n]+\x60|\*\*[^*\n]+\*\*)/g).entries()){
      if(i%2===0)box.append(document.createTextNode(piece))
      else if(piece.startsWith('**'))el('strong',box,piece.slice(2,-2))
      else el('code',box,piece.slice(1,-1))
    }
  }
  let end=0
  for(const block of message.text.matchAll(/^\x60\x60\x60([^\n\r]*)\r?\n([\s\S]*?)^\x60\x60\x60[ \t]*\r?$/gm)){
    inline(message.text.slice(end,block.index).trimEnd())
    const name=block[1].trim()
    let parent=box
    if(name==='moyi-patch'){
      parent=el('details',box,'','rawChanges')
      let label='查看原始补丁'
      try{
        const edits=JSON.parse(block[2])
        if(Array.isArray(edits))label='文件提案 · '+new Set(edits.map(x=>x.file)).size+' 个文件，'+edits.length+' 处替换'
      }catch{}
      el('summary',parent,label)
    }
    const pre=el('pre',parent,'','sourceCode')
    const top=el('div',pre,'','codebar')
    el('span',top,name==='moyi'?'文件提案':name==='moyi-patch'?'项目提案':name||'代码')
    const copy=el('button',top,'复制代码')
    copy.onclick=async()=>{await call('copy',block[2]);toast('代码已复制')}
    el('code',pre,block[2].replace(/\r?\n$/,''))
    end=block.index+block[0].length
  }
  inline(message.text.slice(end))
}
let state,timer
function toast(s){
  const n=$('toast');n.textContent=s;n.hidden=false
  const panel=document.querySelector('dialog[open]')
  const host=panel||document.querySelector('main header')
  host.append(n)
  clearTimeout(timer);timer=setTimeout(()=>n.hidden=true,4500)
}
function warn(e){toast(e.message.replace(/^.*?Error: /,''))}
async function mutate(op,v){
  try{const r=await call(op,v);if(r){$('modal').close();render(r)}return r}catch(e){warn(e)}
}
function render(s){
  state=s
  const {c,busy,names}=s, target=c.queue[0]
  if(s.embedded&&s.theme){
    if(s.theme.theme)document.documentElement.dataset.theme=s.theme.theme
    if(s.theme.stylePreset)document.documentElement.dataset.style=s.theme.stylePreset
  }
  reportLayout()
  $('sessionCount').textContent=s.list.length
  $('file').disabled=busy||!!target
  $('file').hidden=!!c.bundle
  $('fileLabel').textContent=c.source?c.source.name:'选择代码'
  $('file').title=c.source?.file||'选择一份 UTF-8 源文件，发出前可预览'
  $('detach').hidden=!(c.source||c.bundle)||!!target
  $('review').hidden=!s.proposal
  $('review').disabled=busy
  $('undo').hidden=!(c.undo||c.batchUndo)
  $('undo').disabled=busy||!!target
  $('undo').title=c.undo?.after.file||c.batchUndo?.root||''
  $('undo').textContent=c.batchUndo?'整组撤销':'撤销写入'
  projectBar(s)
  $('stream').hidden=!s.partial
  $('delta').textContent=s.partial
  $('speaker').textContent=names[target]||''
  $('list').replaceChildren()
  for(const x of s.list){
    const b=el('button',$('list'),'',c.id===x.id?'selected':'')
    b.innerHTML=icon('chat');el('span',b,x.title)
    if(x.waiting)el('b',b,'','dot')
    b.title=x.title;b.onclick=()=>mutate('switch',x.id);b.disabled=busy
  }
  document.title=c.title+' · 墨议'
  $('cs').textContent=s.cli?'可按次调用':'手动接力'
  $('as').textContent=s.automatic?'Gemini · 可调用':s.agy?'桌面端 · 手动':'手动接力'
  $('welcome').hidden=!!c.messages.length
  $('log').replaceChildren()
  c.messages.forEach((m,i)=>{
    const a=el('article',$('log'),''),r=el('div',a,'','row')
    el('b',r,{ref:'文',me:'我',codex:'C',agy:'A'}[m.who],'avatar '+m.who)
    el('strong',r,names[m.who])
    el('small',r,new Date(m.time).toLocaleString('zh-CN',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'}))
    if(s.embedded&&c.link&&['codex','agy'].includes(m.who)){
      const save=el('button',r,'另存为新版本','toVersion')
      save.disabled=busy
      save.onclick=async()=>{try{const out=await call('version',i);if(out)toast((out.duplicate?'已有相同版本 ':'已另存为 ')+out.label)}catch(e){warn(e)}}
    }
    el('button',r,'复制').onclick=async()=>{await call('copy',m.text);toast('已复制')}
    showMessage(a,m)
  })
  $('draft').value=c.draft;$('mode').value=c.mode
  for(const id of ['begin','attach','mode','draft'])$(id).disabled=!!s.checking
  $('pending').hidden=!target;$('write').hidden=!!target
  $('waiting').textContent=busy?s.phase:'等待 '+names[target]+' 回复'
  $('meters').disabled=busy||checking
  drawMeters(s.meters)
  $('stop').hidden=!busy
  for(const id of ['handoff','end','preview','reply'])$(id).hidden=busy
  for(const id of ['import','new'])$(id).disabled=busy||id==='import'&&!!target
  $('export').disabled=!c.messages.length||busy
  $('archive').disabled=$('export').disabled||!s.inbox
  $('archive').title=s.inbox?'写入墨序直出目录':'未找到墨序直出目录'
  const invalid=c.edit&&c.messages[c.edit.index]&&!s.proposal
  $('hint').textContent=s.checking?s.phase+' · 点击日志可停止检查':busy?'可随时停止 · 已完成的回复会保留':invalid?'未识别到完整的文件改动，原文件保持不变。':c.source?'首位成员提案，第二位复核。仅确认后才写入。':target?'任务已保存在本机，关闭后可继续':'Ctrl + Enter 发起接力 · 此步仅保存到本机'
  if(c.bundle&&!busy)$('hint').textContent=s.batch.error||[c.bundle.items.length+' 份文件',c.bundle.items.filter(x=>x.write).length+' 份可修改',c.bundle.chars.toLocaleString()+' 字符'].join(' · ')
  document.querySelectorAll('[data-mode]').forEach(b=>b.disabled=busy||!!target)
  steps()
  $('flow').scrollTop=$('flow').scrollHeight
}
function steps(){
  const q=state.c.queue
  $('steps').replaceChildren()
  const modes={agy:['agy'],codex:['codex'],review:['agy','codex'],plan:['codex','agy']}
  const m=$('draft').value.match(/^@(codex|antigravity|agy|gemini)(?:\s+|$)/i)
  const route=q.length?q:m?[m[1].toLowerCase()==='codex'?'codex':'agy']:modes[$('mode').value]
  for(const button of document.querySelectorAll('[data-mode]')){
    const choice=button.dataset.mode
    const active=button.classList.contains('person')
      ? route.includes(choice)
      : !q.length&&!m&&choice===$('mode').value
    button.setAttribute('aria-pressed',String(active))
  }
  route.forEach((id,i)=>{
    const div=el('div',$('steps'),'')
    el('b',div,'0'+(i+1));div.append(state.names[id])
  })
  el('small',$('steps'),q.length?'待处理 · 剩余 '+q.length+' 步':'计划 · '+route.length+' 步')
}
function form(){return {text:$('draft').value,mode:$('mode').value}}
function draft(){steps();call('draft',form()).catch(warn)}
$('draft').oninput=draft;$('mode').onchange=draft
document.querySelectorAll('[data-mode]').forEach(b=>b.onclick=()=>{
  $('mode').value=b.dataset.mode
  if(b.dataset.mode==='plan'&&!$('draft').value)$('draft').value='请把以下目标拆成可执行的步骤，并给出验收标准：\n'
  if(b.dataset.mode==='review'&&!$('draft').value)$('draft').value='请为以下问题提出方案，并列出需要复核的风险：\n'
  draft();$('draft').focus()
})
function modal(title,desc,text,actions){
  $('patch').hidden=$('terminal').hidden=true
  $('modal').classList.remove('wide')
  $('heading').textContent=title;$('desc').textContent=desc
  $('body').hidden=text===null;$('body').value=text||''
  $('actions').replaceChildren()
  el('button',$('actions'),'关闭').onclick=()=>$('modal').close()
  actions.forEach(([label,fn],i)=>{
    el('button',$('actions'),label,i===actions.length-1?'dark':'soft').onclick=async()=>{
      try{await fn($('body').value)}catch(e){warn(e)}
    }
  })
  $('modal').showModal()
  if(text==='')$('body').focus()
}
$('preview').onclick=()=>{
  const target=state.c.queue[0],actions=[]
  if(target==='agy'&&state.agy)actions.push(['打开 Antigravity',()=>call('open')])
  actions.push(['复制交接文字',async v=>{await call('copy',v);$('modal').close();toast('已复制。请在官方客户端粘贴，返回后点「录入回复」。')}])
  const send=both=>v=>mutate('run',{id:state.c.id,who:target,text:v,both})
  if(target==='codex'?state.cli:state.automatic)actions.push(['单次发送…',send(false)])
  if(state.c.queue.length===2&&state.automatic&&state.cli)actions.push(['两步自动接力…',send(true)])
  modal('交给 '+state.names[target],'预览共 '+state.preview.length.toLocaleString()+' 字符，含近期对话及附加文件全文。请检查分享范围，长文本可能消耗更多会员额度。',state.preview,actions)
}
$('reply').onclick=()=>modal('录入 '+state.names[state.c.queue[0]]+' 的回复','将官方客户端中的回答粘贴到下方。确认后会保存到本机。','',[['保存回复',v=>mutate('reply',v)]])
$('new').onclick=()=>mutate('new')
$('end').onclick=()=>mutate('end')
$('handoff').onclick=()=>mutate('handoff')
$('stop').onclick=()=>mutate('stop')
$('begin').onclick=()=>mutate('begin',form())
$('draft').onkeydown=e=>{if(!e.isComposing&&e.ctrlKey&&e.key==='Enter'&&!e.repeat){e.preventDefault();$('begin').click()}}
$('import').onclick=$('attach').onclick=async()=>{
  try{
    const text=await call('import')
    if(text)modal('添加参考资料','ZIP 只提取「接力说明.md」，其余附件不会读取。可先删减文字，下一次交接会引用这段资料。',text,[['加入本次对话',v=>mutate('add',v)]])
  }catch(e){warn(e)}
}
$('archive').onclick=async()=>{try{const dest=await call('archive');if(dest)toast('已写入 '+dest.split('\\').pop()+'，请在墨序「AI 直出」核对。')}catch(e){warn(e)}}
$('export').onclick=async()=>{try{if(await call('export'))toast('已导出 Markdown')}catch(e){warn(e)}}
let checking=false
function drawMeters(data){
  const box=$('limits');box.replaceChildren()
  for(const key of ['codex','agy']){
    if(!(key in data))continue
    const m=data[key],name=key==='agy'?'Gemini':'Codex'
    if(!m||m.week==null||m.short==null){el('small',box,name+' · 用量未知');continue}
    const row=el('div',box,'','meter')
    el('strong',row,name+' · 周余 '+m.week+'%')
    const bar=el('progress',row,'');bar.max=100;bar.value=m.week
    el('small',row,'5 小时余 '+m.short+'% · '+m.at)
    if(!m.allowed||m.week<=3||m.short<=0)el('small',row,'自动调用已暂停')
  }
}
$('meters').onclick=async()=>{
  checking=true;$('meters').disabled=true;$('meterLabel').textContent='查询中…'
  try{state.meters=await call('meters');drawMeters(state.meters)}catch(e){warn(e)}
  finally{checking=false;$('meters').disabled=state.busy;$('meterLabel').textContent='刷新会员额度'}
}
$('help').onclick=()=>modal('墨议 · 协作工作台','先点「打开项目」选择共享文件。每份文件默认为仅参考，点击切换为可修改。项目检查针对已写入的本机代码。\n\n① 选择成员或顺序，发起接力只记录任务。在「预览与发送」检查将要交给成员的文字。\n\n② 手动方式：复制交接文字，在客户端粘贴，返回后录入回复。也可单次发送，或选择两步自动接力。第二位会收到你确认的预览文字和第一位的回复。各自新开任务，不继承桌面聊天。\n\n③ 额度不足时，用「换人接手」将剩余安排改为另一位单独完成。结束本轮会保留对话。\n\n④ 导入墨序接力 ZIP、MD 或 TXT。点「存入墨序」归档对话。从文档发起讨论，还可以把回复另存为新版本。\n\n本机明文保存。查询结果为发送前的快照。周余 ≤3% 时自动暂停，不自动重试或购买额度。若无法核实额外付费设置，请只使用手动方式。',null,[])
$('file').onclick=()=>mutate('file')
$('detach').onclick=()=>mutate('detach')
$('undo').onclick=async()=>{if(await mutate(state.c.batchUndo?'batchUndo':'undo'))toast('已恢复备份')}
$('review').onclick=async()=>{
  try{
    const {chunks,signature}=await call('diff')
    const c=state.c,actions=[]
    if(/\.(js|mjs|cjs|json)$/i.test(c.source.name)){
      const json=/\.json$/i.test(c.source.name)
      actions.push([json?'检查 JSON':'运行 node --check',async()=>{
        $('terminal').hidden=false
        try{$('terminal').textContent=await call('check')}catch(e){$('terminal').textContent=e.message}
      }])
    }
    if(!c.queue.length)actions.push(['确认写入…',async()=>{if(await mutate('apply',signature))toast('已备份并写入，支持撤销')}])
    modal('审阅 '+state.names[c.edit.author]+' 的提案',c.source.file+'\n'+(c.queue.length?'等待复核，结束本轮后可写入。':'红色为删除，绿色为新增。语法检查只解析提案。'),null,actions)
    $('modal').classList.add('wide')
    const box=$('patch');box.hidden=false;box.replaceChildren()
    for(const part of chunks){
      const pre=el('pre',box,part.value,part.kind)
      pre.title={add:'新增',del:'删除',same:'保留'}[part.kind]
    }
  }catch(e){warn(e)}
}
window.moyi.stream((who,delta)=>{
  if(!state?.busy||state.c.queue[0]!==who)return
  const flow=$('flow'),follow=flow.scrollHeight-flow.scrollTop-flow.clientHeight<80
  $('speaker').textContent=state.names[who]+' · 正在回复'
  $('stream').hidden=false
  $('delta').append(document.createTextNode(delta))
  if(follow)flow.scrollTop=flow.scrollHeight
})
window.moyi.watch((s,msg)=>{render(s);if(msg&&!s.busy)toast(msg)})
call('view').then(render).catch(warn)
