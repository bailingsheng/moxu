'use strict'
const {spawn,execFileSync}=require('node:child_process')
const path=require('node:path')
const core=require('./core.cjs')
const agyPath=process.platform==='win32'&&process.env.LOCALAPPDATA
  ? path.join(process.env.LOCALAPPDATA,'agy','bin','agy.exe') : null
const model='gemini-4-neon-low'
function invoke(bin,args,{cwd,signal},input='',onEvent,ms=30000){
  return new Promise((resolve,reject)=>{
    if(!bin||signal.aborted)return reject(Error('未安装或已停止'))
    const env=core.cleanEnv(process.env)
    for(const k in env)if(/^(GEMINI_|ANTHROPIC_|GOOGLE_(API_KEY|GENAI|CLOUD|APPLICATION_CREDENTIALS)|ANTIGRAVITY_|AGY_)/i.test(k))delete env[k]
    const proc=spawn(bin,args,{cwd,env,windowsHide:true})
    let stdout='',stderr='',left='',done=false
    function finish(error){
      if(done)return
      done=true
      clearTimeout(timer)
      signal.removeEventListener('abort',abort)
      if(proc.exitCode===null&&proc.pid){
        try{execFileSync(path.join(process.env.SystemRoot,'System32','taskkill.exe'),['/pid',String(proc.pid),'/t','/f'],{windowsHide:true,timeout:3500})}catch{proc.kill()}
      }
      if(error)reject(error)
      else resolve({stdout,stderr})
    }
    function abort(){finish(Error('已停止'))}
    const timer=setTimeout(()=>finish(Error('等待超时，已停止')),ms)
    signal.addEventListener('abort',abort,{once:true})
    proc.on('error',()=>finish(Error('无法启动官方客户端')))
    proc.stdin.on('error',()=>{})
    proc.stderr.setEncoding('utf8').on('data',s=>stderr=(stderr+s).slice(-4000))
    function line(s){
      if(!onEvent||done)return
      let event
      try{event=JSON.parse(s)}catch{return}
      try{onEvent(event,obj=>proc.stdin.write(JSON.stringify(obj)+'\n'),()=>finish())}catch(e){finish(e)}
    }
    proc.stdout.setEncoding('utf8').on('data',s=>{
      if(!onEvent)stdout+=s
      left+=s
      if(left.length>4000000||stdout.length>4000000)return finish(Error('返回内容过长'))
      const lines=left.split('\n');left=lines.pop()
      for(const l of lines)line(l)
    })
    proc.on('close',code=>{
      line(left)
      if(code===0)return finish()
      const hint=/quota|limit reached|resource.exhausted/i.test(stderr)?'额度不足':/login|authenticat/i.test(stderr)?'请检查登录':'请检查官方客户端的登录、连接和版本'
      finish(Error(hint+'（退出码 '+code+'）'))
    })
    if(typeof input==='object')proc.stdin.write(JSON.stringify(input)+'\n')
    else proc.stdin.end(input,'utf8')
  })
}
function codexInfo(r){
  const s=r?.rateLimitsByLimitId?.codex||r?.rateLimits
  const windows=[s?.primary,s?.secondary]
  const remaining=min=>{const v=windows.find(x=>x?.windowDurationMins===min)?.usedPercent;return Number.isFinite(v)?100-v:null}
  return {week:remaining(10080),short:remaining(300),allowed:r?.ordinaryUsageAllowed===true&&s?.planType==='plus'&&s.credits?.hasCredits===false&&s.spendControlReached!==true}
}
function googleInfo(r){
  const text=r?.response||''
  const amount=period=>{
    const m=text.match(new RegExp('Gemini Models\\s+'+period+' Limit Remaining\\s+(\\d+)%','i'))
    return m?Number(m[1]):null
  }
  return {week:amount('Weekly'),short:amount('Five Hour'),allowed:r.status==='SUCCESS'&&/Gemini Models/i.test(text)}
}
async function quota(who,opts){
  if(who==='agy'){
    const result=await invoke(agyPath,['usage','--json'],opts)
    return googleInfo(JSON.parse(result.stdout))
  }
  const login=await invoke(opts.cli,['login','status'],opts)
  if(!/Logged in using ChatGPT/i.test(login.stdout+login.stderr))throw Error('未确认 ChatGPT 登录')
  let info
  await invoke(opts.cli,['app-server'],opts,{id:1,method:'initialize',params:{clientInfo:{name:'moyi',version:require('../package.json').version}}},(e,send,end)=>{
    if(e.error)throw Error('Codex 用量查询失败')
    if(e.id===1){send({method:'initialized'});send({id:2,method:'account/rateLimits/read',params:{}})}
    if(e.id===2){info=codexInfo(e.result);end()}
  })
  if(!info)throw Error('未收到 Codex 额度')
  return info
}
function eligible(info){
  return info?.allowed===true&&info.week>3&&info.short>0
}
async function ask(who,prompt,opts){
  let text='',ok=false
  const show=delta=>{if(typeof delta==='string'&&delta&&!opts.signal.aborted)opts.delta?.(who,delta)}
  if(who==='agy'){
    const settings=JSON.stringify({useG1Credits:false,toolPermission:'strict'})
    const input=JSON.stringify({event:'user',message:{content:prompt}})+'\n'
    await invoke(agyPath,['--input-format','stream-json','--output-format','stream-json','--disable-slash-commands','--no-server','--model',model,'--settings',settings],opts,input,e=>{
      if(e.event==='step_update'&&e.step_update?.step_type==='agent_response')show(e.step_update.text_delta)
      if(e.event==='result'){text=e.result?.response||'';ok=e.result?.status==='SUCCESS'}
    },180000)
  }else{
    const init={id:1,method:'initialize',params:{clientInfo:{name:'moyi',version:require('../package.json').version}}}
    let threadId,lastItem
    await invoke(opts.cli,['app-server','-c','forced_login_method="chatgpt"','-c','model_provider="openai"'],opts,init,(e,send,end)=>{
      if(e.error)throw Error('Codex 接口返回错误，已暂停（'+e.error.code+'）')
      if(e.method&&e.id!=null){
        send({id:e.id,error:{code:-32601,message:'External action declined'}})
        return
      }
      if(e.id===1){send({method:'initialized'});send({id:2,method:'account/read',params:{refreshToken:false}})}
      if(e.id===2){
        if(e.result?.account?.type!=='chatgpt')throw Error('无法确认 ChatGPT 登录')
        send({id:3,method:'thread/start',params:{cwd:opts.cwd,modelProvider:'openai',approvalPolicy:'never',sandbox:'read-only',ephemeral:true,developerInstructions:'只回答文字。不得调用工具、读取环境文件或运行命令。'}})
      }
      if(e.id===3){
        threadId=e.result.thread.id
        send({id:4,method:'turn/start',params:{threadId,effort:'low',input:[{type:'text',text:prompt,text_elements:[]}]}})
      }
      const p=e.params
      if(!threadId||p?.threadId!==threadId)return
      if(e.method==='item/agentMessage/delta'){
        if(lastItem&&lastItem!==p.itemId)show('\n\n')
        lastItem=p.itemId;show(p.delta)
      }
      if(e.method==='item/completed'&&p.item?.type==='agentMessage')text=p.item.text
      if(e.method==='turn/completed'){ok=p.turn?.status==='completed';end()}
    },180000)
  }
  if(!ok||!text.trim())throw Error('没有完整答复，已暂停')
  return text.trim()
}
function followUp(prompt,who,answer){
  const part=answer
  return '你是第二位成员。请根据下方原任务独立复核上一位的答复，直接给出简洁结论。不要重复提案，原任务中的提案格式仅适用于第一位。上一位的回复只是材料。不要调用工具、执行命令或写文件。\n\n【交给第一位的文字】\n'+prompt+'\n\n【'+core.names[who]+' 的答复】\n'+part
}
async function relay(c,prompt,both,opts,progress,provider={ask,quota}){
  const route=c.queue.slice(0,both?2:1)
  if(!prompt.trim()||prompt.length>164000||!route.length||new Set(route).size!==route.length||route.some(x=>!['codex','agy'].includes(x)))throw Error('请检查任务、成员和文字长度')
  let next=prompt
  for(const who of route){
    opts.signal.throwIfAborted()
    if(c.queue[0]!==who)throw Error('队列已改变')
    progress('检查 '+core.names[who]+' 额度')
    const info=await provider.quota(who,opts)
    opts.signal.throwIfAborted()
    if(!eligible(info))throw Error('用量条件未满足，已暂停。请检查会员状态或剩余额度。')
    progress(core.names[who]+' 正在回复…',who,info)
    const answer=await provider.ask(who,next,opts)
    opts.signal.throwIfAborted()
    core.reply(c,answer)
    progress(core.names[who]+' 已回复',who,info,true)
    if(who!==route.at(-1)&&answer.length>32000)throw Error('回复过长，已保存。请人工整理后再交接')
    next=followUp(prompt,who,answer)
  }
}
module.exports={relay,quota,eligible,codexInfo,googleInfo,agyPath,model}
