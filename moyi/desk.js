'use strict'
// This script defines handlers only. ui.js supplies DOM helpers before the first view.
function deskOpen(title,mode){
  const d=$('desk')
  d.dataset.mode=mode
  $('deskTitle').textContent=title
  $('deskMain').replaceChildren()
  $('deskActions').replaceChildren()
  $('deskClose').onclick=()=>d.close()
  if(!d.open)d.showModal()
  return $('deskMain')
}
function deskButton(label,fn,primary=false){
  const b=el('button',$('deskActions'),label,primary?'dark':'soft')
  b.onclick=async()=>{
    b.disabled=true
    try{await fn()}catch(e){warn(e)}finally{b.disabled=false}
  }
  return b
}
async function finishDesk(op,v){
  const s=await call(op,v)
  if(s){$('desk').close();render(s)}
  return s
}
function projectBar(s){
  const {c,busy,batch,checking}=s
  const locked=busy||!!c.queue.length
  const b=$('folder')
  $('folderLabel').textContent=c.bundle?c.bundle.root.split(/[\\/]/).pop()+' · '+c.bundle.items.length+' 份':'打开项目'
  b.title=c.bundle?.root||'选择目录后，指定可修改和仅参考的文件'
  b.disabled=locked
  b.onclick=()=>folderPicker().catch(warn)
  $('scripts').hidden=!c.bundle
  $('scripts').disabled=locked
  $('scripts').onclick=()=>scriptsPanel().catch(warn)
  $('group').hidden=!batch.count
  $('group').textContent='审阅 '+batch.count+' 份改动'
  $('group').disabled=busy
  $('group').onclick=()=>reviewGroup().catch(warn)
  $('logBtn').hidden=!checking&&!c.checkLog
  $('logBtn').onclick=()=>openLog().catch(warn)
  if($('desk').open&&$('desk').dataset.mode==='log'&&!checking&&c.checkLog)logPanel(c.checkLog,false)
}
async function folderPicker(change=false){
  const catalog=await call('folder',change?'change':'')
  if(!catalog)return
  const {root,files,maxFiles,maxChars,capped}=catalog
  const picks=new Map()
  if(state.c.bundle?.root===root){
    const valid=new Set(files.map(f=>f.rel))
    for(const f of state.c.bundle.items)if(valid.has(f.rel))picks.set(f.rel,f.write)
  }
  const body=deskOpen('选择要交给成员的文件','picker')
  const top=el('div',body,'','projectPath')
  const title=el('strong',top,root.split(/[\\/]/).pop());title.title=root
  el('span',top,root)
  const browse=el('button',top,'换目录','soft')
  browse.onclick=()=>folderPicker(true).catch(warn)
  const controls=el('div',body,'','row finder')
  const search=el('input',controls,'')
  search.placeholder='按文件名或路径筛选';search.type='search'
  const selected=el('button',controls,'只看已选','soft')
  const count=el('small',controls,'')
  const list=el('div',body,'','fileList')
  let only=false,limit=160
  const explain=el('p',body,'勾选后默认仅作参考。需要修改的文件，请单独开启「可修改」。本次选择会替换之前的代码提案。')
  if(capped)explain.textContent+=' 目录较大，可选择子目录继续。'
  const caption=el('span',$('deskActions'),'','detail')
  const save=deskButton('使用所选文件',async()=>{
    if(await finishDesk('select',{root,picks:[...picks].map(([rel,write])=>({rel,write}))}))toast('已载入本机，发送前可预览全文')
  },true)
  function tally(){
    const edits=[...picks.values()].filter(Boolean).length
    caption.textContent='已选 '+picks.size+' / '+maxFiles+'  ·  '+edits+' 份可修改  ·  上限 '+(maxChars/10000)+' 万字符'
    save.disabled=!picks.size||picks.size>maxFiles
  }
  function draw(){
    const phrase=search.value.toLowerCase().trim()
    const results=files.filter(f=>(!only||picks.has(f.rel))&&f.rel.toLowerCase().includes(phrase))
    count.textContent=results.length+' 份文件'
    list.replaceChildren()
    if(!results.length)el('p',list,'没有匹配的源文件')
    for(const item of results.slice(0,limit)){
      const entry=el('div',list,'','fileRow')
      const label=el('label',entry,'')
      const tick=el('input',label,'')
      tick.type='checkbox';tick.checked=picks.has(item.rel)
      const name=el('span',label,item.rel);name.title=item.rel
      el('small',entry,item.size<1024?item.size+' B':(item.size/1024).toFixed(1)+' KB')
      const role=el('button',entry,'')
      function sync(){
        const editable=picks.get(item.rel)===true
        entry.classList.toggle('picked',tick.checked)
        role.className=editable?'writable':'reference'
        role.textContent=editable?'可修改':'仅参考'
        role.disabled=!tick.checked
        role.setAttribute('aria-pressed',String(editable))
        tally()
      }
      tick.onchange=()=>{
        if(tick.checked&&picks.size>=maxFiles){tick.checked=false;toast('一次最多选择 '+maxFiles+' 份文件');return}
        if(tick.checked)picks.set(item.rel,false)
        else picks.delete(item.rel)
        sync()
        if(only)draw()
      }
      role.onclick=()=>{picks.set(item.rel,!picks.get(item.rel));sync()}
      sync()
    }
    if(results.length>limit)el('button',list,'继续显示').onclick=()=>{const y=list.scrollTop;limit+=160;draw();list.scrollTop=y}
    tally()
  }
  selected.onclick=()=>{only=!only;selected.textContent=only?'查看全部':'只看已选';draw()}
  search.oninput=()=>{limit=160;draw()}
  draw();search.focus()
}
function diffRow(box,kind,value){
  const row=el('div',box,'','line '+kind)
  el('span',row,kind==='add'?'+':kind==='del'?'−':' ')
  el('pre',row,value)
}
async function reviewGroup(){
  const data=await call('batchDiff')
  const c=state.c
  const body=deskOpen('审阅项目改动','changes')
  const author=state.names[c.batchEdit.author]
  const top=el('div',body,'','projectPath')
  el('strong',top,author+' 提案')
  el('span',top,c.bundle.root)
  const summary=el('div',top,'','stats')
  const list=el('div',body,'','changes')
  let additions=0,deletions=0
  for(const file of data.files){
    const section=el('details',list,'')
    section.open=true
    const head=el('summary',section,file.rel)
    const sum=k=>file.chunks.reduce((n,x)=>n+(x.kind===k?x.count:0),0)
    const plus=sum('add'),minus=sum('del')
    additions+=plus;deletions+=minus
    el('span',head,'+'+plus,'pos');el('span',head,'−'+minus,'neg')
    const lines=el('div',section,'','lines')
    for(const [i,part] of file.chunks.entries()){
      const text=part.value.replace(/\n$/,'')
      if(part.kind!=='same'||part.count<10){diffRow(lines,part.kind,text);continue}
      const array=text.split('\n'),front=i===0?0:3,back=i===file.chunks.length-1?0:3
      if(front)diffRow(lines,'same',array.slice(0,front).join('\n'))
      const hidden=el('details',lines,'','context')
      el('summary',hidden,'展开 '+(array.length-front-back)+' 行未改动代码')
      diffRow(hidden,'same',array.slice(front,array.length-back).join('\n'))
      if(back)diffRow(lines,'same',array.slice(-back).join('\n'))
    }
  }
  el('strong',summary,data.files.length+' 个文件')
  el('span',summary,'+'+additions,'pos');el('span',summary,'−'+deletions,'neg')
  el('span',$('deskActions'),c.queue.length?'结束本轮后可写入。':'写入前会备份，并核对所有文件。','detail')
  deskButton('返回对话',()=>$('desk').close())
  if(!c.queue.length)deskButton('整组写入…',async()=>{
    if(await finishDesk('batchApply',data.signature))toast('已写入 '+data.files.length+' 个文件，可运行项目检查或整组撤销')
  },true)
}
async function scriptsPanel(){
  const scripts=await call('scripts'),c=state.c
  const body=deskOpen('项目检查','scripts')
  el('div',body,c.bundle.root,'projectPath')
  el('p',body,'从项目根目录的 package.json 读取脚本。检查作用于磁盘上的代码，未写入的提案不会参与。')
  const box=el('div',body,'','scriptList')
  if(!scripts.length)el('p',box,'未找到可运行的 npm 脚本。支持 typecheck、lint、test、check 和 build。')
  for(const entry of scripts){
    const row=el('div',box,'','scriptRow')
    const left=el('div',row,'')
    el('strong',left,'npm --ignore-scripts --offline run '+entry.key)
    el('pre',left,entry.script)
    const btn=el('button',row,'运行…','dark')
    btn.onclick=async()=>{
      try{
        const s=await call('script',{choice:entry,root:c.bundle.root,id:c.id})
        if(s){render(s);await openLog()}
      }catch(e){warn(e)}
    }
  }
  el('span',$('deskActions'),'每次执行都需确认。仅运行可信项目。','detail')
  deskButton('返回',()=>$('desk').close())
}
function logPanel(log,active){
  if(!log)return
  const body=deskOpen('项目检查 · '+log.key,'log')
  const header=el('div',body,'','projectPath')
  el('span',header,log.root)
  el('strong',header,active?'正在运行':log.status,active?'':log.ok?'pos':'neg')
  const out=el('pre',body,'> '+log.script+'\n\n'+log.output,'console')
  out.id='liveLog';out.scrollTop=out.scrollHeight
  el('span',$('deskActions'),'输出只保存在本机，最多保留最后 32,000 字符。','detail')
  if(active)deskButton('停止检查',async()=>{await call('stop')},true)
  else{
    deskButton('复制日志',async()=>{await call('copy',out.textContent);toast('已复制')})
    deskButton('摘录到草稿',()=>{
      $('desk').close()
      const text='请根据下方运行结果提出修改建议。\n'+out.textContent.slice(-3000)
      $('draft').value=[$('draft').value,text].filter(Boolean).join('\n\n').slice(0,30000)
      draft();$('draft').focus();toast('已加入本地草稿，发送前请检查日志中的敏感信息')
    },true).disabled=state.busy||!!state.c.queue.length
  }
}
async function openLog(){
  const log=await call('log')
  logPanel(log,!!log&&!log.status)
}
window.moyi.logs(chunk=>{
  const out=document.getElementById('liveLog')
  if(out&&document.getElementById('desk').open){
    out.textContent=(out.textContent+chunk).slice(-32000)
    out.scrollTop=out.scrollHeight
  }
})
