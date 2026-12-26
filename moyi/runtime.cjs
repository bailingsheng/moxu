'use strict'
const {app,ipcMain,dialog,clipboard,shell}=require('electron')
const path=require('node:path'),fs=require('node:fs')
const {execFileSync}=require('node:child_process')
const core=require('./core.cjs')
const {loadSessions}=require('./sessions.cjs')
let home,stateFile,inbox
const agy=process.platform==='win32'&&process.env.LOCALAPPDATA
  ? path.join(process.env.LOCALAPPDATA,'Programs','antigravity','Antigravity.exe') : null
const bridge=require('./relay.cjs')
const project=require('./project.cjs'),versions=require('./version.cjs')
const batch=require('./batch.cjs'),checks=require('./checks.cjs')
let catalog=null,task=null
const meters={}
let embedded=null,embeddedInitPromise=null,contents,partial=''
let embeddedVisible=false,wantVisible=false,hostTheme={theme:'light',stylePreset:'swiss'},layoutState={hideNav:false,hideAside:false}
let win,state,run,cli,phase='',confirming=false
const HOST_TOPBAR_HEIGHT=50
function locate(){
  if(process.platform!=='win32'||!process.env.SystemRoot)return null
  const system=path.join(process.env.SystemRoot,'System32')
  const dirs=(process.env.PATH||'').split(';')
  // Only launch the official desktop bundle, never an executable in the selected project.
  const bundled=dirs.find(d=>/\\WindowsApps\\OpenAI\.Codex_[^\\]+_8?2p2nqsd0c76g0\\app\\resources$/i.test(d)&&fs.existsSync(path.join(d,'codex.exe')))
  if(bundled)return path.join(bundled,'codex.exe')
  try{
    const ps=path.join(system,'WindowsPowerShell','v1.0','powershell.exe')
    const dir=execFileSync(ps,['-NoProfile','-NonInteractive','-Command','(Get-AppxPackage -Name OpenAI.Codex | Select-Object -First 1).InstallLocation'],{windowsHide:true,encoding:'utf8',timeout:6000}).trim()
    const file=path.join(dir,'app','resources','codex.exe')
    if(dir&&fs.existsSync(file))return file
  }catch{}
  return null
}
function current(){return state.chats.find(c=>c.id===state.id)}
function view(){
  const c=current()
  return {c,embedded:!!embedded,theme:hostTheme,partial,batch:batch.status(c),checking:!!task,proposal:!!project.propose(c),list:state.chats.map(({id,title,queue})=>({id,title,waiting:queue[0]})),names:core.names,
    preview:c.queue.length?batch.prompt(c,project.prompt(c,core.brief(c))):'',cli:!!cli,automatic:!!bridge.agyPath&&fs.existsSync(bridge.agyPath),phase,meters,agy:!!agy&&fs.existsSync(agy),inbox:fs.existsSync(inbox),busy:!!run}
}
function save(){
  const tmp=stateFile+'.tmp'
  fs.writeFileSync(tmp,JSON.stringify(state),'utf8')
  fs.renameSync(tmp,stateFile)
}
function hostSnapshot(extra){
  const c=state?current():null
  return {
    visible:embeddedVisible,
    title:c?.title||'新会话',
    busy:!!run,
    phase,
    hideNav:layoutState.hideNav,
    hideAside:layoutState.hideAside,
    ...(extra||{})
  }
}
function notifyHost(extra){
  if(embedded?.onHostStatus)embedded.onHostStatus(hostSnapshot(extra))
}
function broadcast(status){
  if(contents&&!contents.isDestroyed())contents.send('update',view(),status)
  notifyHost()
}
function stop(){
  if(!run)return
  if(task){phase='正在停止项目检查…';run.abort();return}
  const active=run;run=null;phase='';partial='';active.abort()
}
function options(ac){return {cli,cwd:path.join(home,'empty'),signal:ac.signal,delta:(who,delta)=>{
  if(run!==ac||!contents||contents.isDestroyed())return
  partial+=delta;contents.send('moyi:delta',who,delta)
}}}
function remember(key,info){meters[key]={...info,at:new Date().toLocaleTimeString('zh-CN',{hour:'2-digit',minute:'2-digit'})}}
function start(c,v){
  const ac=new AbortController();run=ac;phase='准备接力…'
  notifyHost()
  const done=msg=>{
    if(run===ac){
      run=null;phase='';partial=''
      if(contents&&!contents.isDestroyed())contents.send('update',view(),msg)
      notifyHost({completedWhileHidden:!embeddedVisible})
    }
  }
  bridge.relay(c,v.text,v.both,options(ac),(message,key,info,saved)=>{
    if(run!==ac)return
    partial='';phase=message
    if(info)remember(key,info)
    if(saved)save()
    if(!saved)broadcast(message)
  }).then(()=>done(c.queue.length?'已回复，等待下一步确认':'本轮已完成'),e=>done(e.message+' · 未自动重试'))
}
async function runScript(c,choice){
  const dir=c.bundle.root,cmd=checks.verify(dir,choice)
  confirming=true
  try{
    const r=await dialog.showMessageBox(win,{type:'warning',message:'在磁盘上的项目中运行检查？',
      detail:dir+'\n\nnpm --ignore-scripts --offline run '+cmd.key+'\n'+cmd.script+'\n\n请只对可信项目确认。脚本会使用你的本机权限，可能读写文件、启动子进程或联网。它不会运行尚未写入的提案。日志只保存在本机。',buttons:['取消','确认运行一次'],cancelId:0,defaultId:0})
    if(r.response!==1)return null
    checks.verify(dir,cmd)
  }finally{confirming=false}
  const ac=new AbortController()
  run=ac;task={key:cmd.key,root:dir,output:'',started:Date.now(),script:cmd.script}
  phase='正在运行 '+cmd.key
  const result=task
  checksRun()
  async function checksRun(){
    try{
      const {code,reason}=await checks.run(dir,cmd,ac.signal,s=>{
        result.output=(result.output+s).slice(-32000)
        if(contents&&!contents.isDestroyed())contents.send('moyi:log',s.slice(-32000))
      })
      result.status=reason||'退出码 '+code
      result.ok=code===0&&!reason
    }catch(e){result.status=e.message;result.ok=false}
    c.checkLog=result
    if(run===ac){
      task=null;run=null;phase=''
      try{save()}catch{result.status+='（日志保存失败）'}
      const status=cmd.key+' · '+result.status
      if(contents&&!contents.isDestroyed())contents.send('update',view(),status)
      notifyHost({completedWhileHidden:!embeddedVisible})
    }
  }
  return view()
}
async function action(op,v){
  if(confirming)throw Error('请先完成确认')
  if(run&&op!=='stop'&&op!=='view'&&op!=='copy'&&op!=='log')throw Error('请先停止当前请求')
  const c=current()
  switch(op){
    case 'view':return view()
    case 'copy':clipboard.writeText(v);return
    case 'open':{
      if(!agy||!fs.existsSync(agy))throw Error('未找到 Antigravity')
      const err=await shell.openPath(agy); if(err)throw Error(err);return
    }
    case 'draft':c.draft=v.text;c.mode=v.mode;save();return
    case 'new':{const n=core.chat();state.chats.unshift(n);state.id=n.id;break}
    case 'switch':if(state.chats.some(x=>x.id===v))state.id=v;break
    case 'begin':
      if(c.source)project.verify(c.source)
      if(c.bundle){
        batch.verify(c.bundle)
        if(c.bundle.chars>150000)throw Error('更新后的项目超过 15 万字符，请重新选择较少文件')
      }
      c.draft=v.text;c.mode=v.mode;core.begin(c);project.bind(c);batch.bind(c);break
    case 'reply':core.reply(c,v);break
    case 'end':c.queue=[];break
    case 'handoff':
      if(c.queue.length)c.queue=[c.queue[0]==='codex'?'agy':'codex']
      if(c.edit?.index===c.messages.length)project.bind(c)
      if(c.batchEdit?.index===c.messages.length)batch.bind(c)
      break
    case 'folder':{
      if(c.queue.length)throw Error('请先结束本轮')
      let dir=c.bundle?.root
      if(!dir||v==='change'){
        const r=await dialog.showOpenDialog(win,{title:'选择项目根目录',properties:['openDirectory']})
        if(r.canceled)return null
        dir=r.filePaths[0]
      }
      catalog={id:c.id,...batch.list(dir)}
      return catalog
    }
    case 'select':{
      if(c.queue.length||catalog?.id!==c.id||v.root!==catalog.root)throw Error('请重新打开项目目录')
      const listed=new Set(catalog.files.map(x=>x.rel))
      if(v.picks.some(x=>!listed.has(x.rel)))throw Error('存在未列入项目的路径')
      c.bundle=batch.select(catalog.root,v.picks)
      delete c.batchEdit;delete c.source;delete c.edit;catalog=null;break
    }
    case 'batchDiff':return batch.diff(c)
    case 'batchApply':
    case 'batchUndo':{
      if(c.queue.length)throw Error('请先完成本轮')
      const undo=op==='batchUndo'
      const dir=undo?c.batchUndo.root:c.bundle.root
      const paths=undo?c.batchUndo.records.map(x=>x.rel):batch.parse(c).map(x=>x.item.rel)
      confirming=true
      try{
        const r=await dialog.showMessageBox(win,{type:'warning',message:(undo?'整组撤销':'整组写入')+' · '+paths.length+' 个文件',detail:dir+'\n\n'+paths.join('\n')+'\n\n操作前会校验并备份。遇到外部修改时停止。',buttons:['取消',undo?'确认撤销':'确认全部写入'],defaultId:0,cancelId:0})
        if(r.response!==1)return null
        if(undo)batch.undo(c,home)
        else batch.apply(c,v,home)
      }finally{confirming=false}
      break
    }
    case 'scripts':return checks.scripts(c.bundle.root)
    case 'script':
      if(c.queue.length||v.id!==c.id||v.root!==c.bundle?.root)throw Error('请先结束本轮并核对项目')
      return runScript(c,v.choice)
    case 'log':return task||c.checkLog
    case 'file':{
      const r=await dialog.showOpenDialog(win,{title:'选择一份可审阅的源文件',filters:[{name:'UTF-8 源文件',extensions:project.extensions}],properties:['openFile']})
      if(r.canceled)return null
      project.attach(c,r.filePaths[0]);delete c.edit;delete c.bundle;delete c.batchEdit
      break
    }
    case 'detach':delete c.source;delete c.edit;delete c.bundle;delete c.batchEdit;break
    case 'diff':return project.diff(c)
    case 'check':return project.check(c,path.join(home,'empty'))
    case 'apply':
    case 'undo':{
      if(c.queue.length)throw Error('请先完成或结束本轮，确认复核意见')
      const restore=op==='undo'
      const target=restore?c.undo?.after:c.source
      if(!target)throw Error('找不到源文件')
      confirming=true
      try{
        const r=await dialog.showMessageBox(win,{type:'warning',message:restore?'撤销上次写入？':'将已审阅的提案写入文件？',detail:target.file+'\n\n'+(restore?'将恢复备份。':'会先备份原始文件。仅写入这一份文件。')+'若文件已被其他程序更改，将取消操作。',buttons:['取消',restore?'撤销写入':'确认写入'],cancelId:0,defaultId:0})
        if(r.response!==1)return null
        if(restore)project.undo(c)
        else {project.apply(c,v,home);delete c.batchUndo}
      }finally{confirming=false}
      break
    }
    case 'version':{
      if(!embedded||!c.link)throw Error('请从墨序文档页打开关联会话')
      confirming=true
      try{
        const r=await dialog.showMessageBox(win,{message:'将这条回复另存为 Markdown 新版本？',detail:'来源为 '+c.link.label+'。原版本和当前选定版本保持不变。',buttons:['取消','保存为新版本'],defaultId:0,cancelId:0})
        if(r.response!==1)return null
        return versions.saveReply(embedded.store,c,v,embedded.notify)
      }finally{confirming=false}
    }

    case 'add':core.add(c,'ref',v);break
    case 'import':{
      const result=await dialog.showOpenDialog(win,{title:'从墨序导入接力说明或文本',filters:[{name:'接力包或文本',extensions:['zip','md','txt']}],properties:['openFile']})
      if(result.canceled)return null
      let Zip
      if(/\.zip$/i.test(result.filePaths[0]))Zip=require('jszip')
      return core.readMaterial(result.filePaths[0],Zip)
    }
    case 'archive':{
      if(!fs.existsSync(inbox))throw Error('没有找到墨序直出目录')
      const {response}=await dialog.showMessageBox(win,{type:'question',message:'将已记录的整段对话写入墨序？',detail:'包含参考资料，不含未发送的草稿。同一会话再次投递将更新同名 Markdown 文件，可生成新版本。\n\n'+inbox,buttons:['取消','写入直出目录'],defaultId:0,cancelId:0})
      if(response===1)return core.publish(c,inbox)
      return null
    }
    case 'export':{
      const r=await dialog.showSaveDialog(win,{defaultPath:'墨议-'+c.id.slice(0,8)+'.md',filters:[{name:'Markdown',extensions:['md']}]})
      if(!r.canceled)fs.writeFileSync(r.filePath,core.markdown(c))
      return !r.canceled
    }
    case 'meters':{
      const ac=new AbortController()
      await Promise.all(['agy','codex'].map(async key=>{
        try{remember(key,await bridge.quota(key,options(ac)))}catch{meters[key]=null}
      }))
      return meters
    }
    case 'run':{
      const both=v.both===true&&c.queue.length===2
      if(c.source)project.verify(c.source)
      if(c.bundle)batch.verify(c.bundle)
      if(!c.queue.length||v.id!==c.id||v.who!==c.queue[0])throw Error('任务状态已变，请重新预览')
      const route=c.queue.slice(0,both?2:1).map(k=>core.names[k]).join(' → ')
      const scope=(both?'第一位将收到预览文字。第二位将收到同样的文字和第一位的答复，超过 32,000 字则暂停。':'只将预览文字交给当前成员一次。')+'\n\n本次预览 '+v.text.length.toLocaleString()+' 字符。长上下文可能占用更多额度。'
      confirming=true
      try{
        const {response}=await dialog.showMessageBox(win,{type:'question',message:route+' · 确认发送？',detail:scope+'\n\n每步都会检查套餐用量，周额度剩余 3% 或更低时暂停。额度数据可能滞后，一次任务可能含多次推理。请确认账户未启用额外付费。',buttons:['取消',both?'确认两步接力':'确认单次发送'],defaultId:0,cancelId:0})
        if(response!==1)return null
        start(c,{text:v.text,both})
      }finally{confirming=false}
      break
    }
    case 'stop':stop();break
    default:throw Error('不支持此操作')
  }
  save()
  const next=view()
  notifyHost()
  return next
}
function initStore(){
  fs.mkdirSync(path.join(home,'empty'),{recursive:true})
  state=loadSessions(stateFile,path.join(path.dirname(app.getPath('userData')),'墨议','local','sessions.json'))
  if(!fs.existsSync(stateFile))save()
  cli=locate()
}
function viewBackground(theme){
  if(theme?.stylePreset==='craft')return theme.theme==='dark'?'#191816':'#edeae4'
  return theme?.theme==='dark'?'#0e0e11':'#f6f6f6'
}
function syncTheme(theme,stylePreset){
  hostTheme={
    theme:theme==='dark'?'dark':'light',
    stylePreset:stylePreset==='craft'?'craft':'swiss'
  }
  if(embedded?.pane){
    try{embedded.pane.setBackgroundColor(viewBackground(hostTheme))}catch{}
  }
  if(contents&&!contents.isDestroyed()){
    contents.send('moyi:theme',hostTheme)
  }
}
function togglePane(which){
  if(which!=='nav'&&which!=='aside')return
  if(contents&&!contents.isDestroyed()){
    contents.send('moyi:toggle-pane',which)
  }
}
function hideWorkspace(){
  wantVisible=false
  if(embedded){
    embedded.hide()
  }
  return hostSnapshot()
}
function isBusy(){
  return !!run
}
async function ensureEmbedded(parent,store,notify,opts={}){
  if(embeddedInitPromise)await embeddedInitPromise
  if(embedded){
    if(opts.onHostStatus)embedded.onHostStatus=opts.onHostStatus
    if(opts.onShortcutFlip)embedded.onShortcutFlip=opts.onShortcutFlip
    return
  }
  embeddedInitPromise=(async()=>{
    const {WebContentsView}=require('electron')
    win=parent
    home=path.join(app.getPath('userData'),'moyi-local')
    stateFile=path.join(home,'sessions.json')
    inbox=path.join(store.dataDir,'inbox')
    initStore()
    const pane=new WebContentsView({webPreferences:{preload:path.join(__dirname,'preload.cjs'),sandbox:true,contextIsolation:true,nodeIntegration:false,partition:'moyi-panel'}})
    try{pane.setBackgroundColor(viewBackground(hostTheme))}catch{}
    contents=pane.webContents
    contents.setWindowOpenHandler(()=>({action:'deny'}))
    contents.on('will-navigate',e=>e.preventDefault())
    contents.session.setPermissionRequestHandler((a,b,cb)=>cb(false))
    contents.on('before-input-event',(event,input)=>{
      if(input.type!=='keyDown')return
      const mod=process.platform==='darwin'?input.meta:input.control
      const isFlipBacktick=mod&&!input.alt&&!input.shift&&(input.code==='Backquote'||input.key==='`')
      const isFlipKeyM=mod&&!input.alt&&input.shift&&(input.code==='KeyM'||input.key.toLowerCase()==='m')
      if(isFlipBacktick||isFlipKeyM){
        event.preventDefault()
        if(embedded?.onShortcutFlip)embedded.onShortcutFlip()
      }
    })
    const fit=()=>{
      if(parent.isDestroyed())return
      const [w,h]=parent.getContentSize()
      pane.setBounds({x:0,y:HOST_TOPBAR_HEIGHT,width:Math.max(1,w),height:Math.max(1,h-HOST_TOPBAR_HEIGHT)})
    }
    const hide=()=>{
      embeddedVisible=false
      pane.setVisible(false)
      if(!parent.isDestroyed())parent.webContents.focus()
      notifyHost()
    }
    const show=()=>{
      fit()
      embeddedVisible=true
      pane.setVisible(true)
      if(!contents.isDestroyed())contents.focus()
      notifyHost()
    }
    const onLayoutState=(e,next)=>{
      if(e.sender!==contents||!next||typeof next!=='object')return
      layoutState={hideNav:Boolean(next.hideNav),hideAside:Boolean(next.hideAside)}
      notifyHost()
    }
    embedded={store,notify,hide,show,pane,onHostStatus:opts.onHostStatus||null,onShortcutFlip:opts.onShortcutFlip||null}
    parent.contentView.addChildView(pane)
    pane.setVisible(false)
    parent.on('resize',fit)
    app.on('before-quit',stop)
    ipcMain.on('moyi:layout-state',onLayoutState)
    parent.once('closed',()=>{
      stop()
      ipcMain.removeHandler('moyi')
      ipcMain.removeListener('moyi:layout-state',onLayoutState)
      if(!contents.isDestroyed())contents.close()
      embedded=null
      embeddedInitPromise=null
      embeddedVisible=false
      wantVisible=false
    })
    ipcMain.handle('moyi',(e,op,v)=>{
      if(e.sender!==contents)throw Error('未知窗口')
      return action(op,v)
    })
    await contents.loadFile(path.join(__dirname,'index.html'))
    syncTheme(hostTheme.theme,hostTheme.stylePreset)
  })()
  try{
    await embeddedInitPromise
  }finally{
    embeddedInitPromise=null
  }
}
async function showWorkspace(parent,store,notify,opts={}){
  wantVisible=true
  if(opts.theme||opts.stylePreset){
    hostTheme={
      theme:opts.theme==='dark'?'dark':opts.theme==='light'?'light':hostTheme.theme,
      stylePreset:opts.stylePreset==='craft'?'craft':opts.stylePreset==='swiss'?'swiss':hostTheme.stylePreset
    }
  }
  await ensureEmbedded(parent,store,notify,opts)
  syncTheme(hostTheme.theme,hostTheme.stylePreset)
  let linkedNotice=''
  if(typeof opts.versionId==='string'&&opts.versionId.trim()){
    if(!run&&!confirming){
      versions.link(store,state,opts.versionId)
      save()
      linkedNotice='已关联 '+current().title
    }else{
      linkedNotice='当前任务正在运行，未切换会话'
    }
  }
  if(!wantVisible){
    return hostSnapshot()
  }
  embedded.show()
  if(contents&&!contents.isDestroyed()){
    contents.send('update',view(),linkedNotice||undefined)
  }
  return hostSnapshot()
}
module.exports={showWorkspace,hideWorkspace,syncTheme,togglePane,isBusy}
