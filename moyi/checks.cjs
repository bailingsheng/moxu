'use strict'
const path=require('node:path'),fs=require('node:fs'),crypto=require('node:crypto')
const {spawn,execFileSync}=require('node:child_process')
const {canonical}=require('./batch.cjs')
const allowed=['typecheck','lint','test','check','build']
function scripts(root){
  const file=path.join(canonical(root),'package.json')
  if(!fs.existsSync(file))return []
  const st=fs.lstatSync(file)
  if(!st.isFile()||st.isSymbolicLink()||st.nlink!==1||st.size>512000)return []
  const bytes=fs.readFileSync(file)
  const hash=crypto.createHash('sha256').update(bytes).digest('hex')
  let pkg
  try{pkg=JSON.parse(bytes.toString('utf8').replace(/^\uFEFF/,''))}catch{throw Error('package.json 无法解析')}
  return allowed.filter(k=>typeof pkg.scripts?.[k]==='string'&&pkg.scripts[k].trim()).map(k=>({key:k,script:pkg.scripts[k],hash}))
}
function verify(root,choice){
  const cmd=scripts(root).find(x=>x.key===choice?.key)
  if(!cmd||cmd.hash!==choice.hash||cmd.script!==choice.script)throw Error('项目脚本已改变，请关闭后重新预览')
  return cmd
}
function run(root,choice,signal,write,timeout=180000){
  const cmd=verify(root,choice)
  if(process.platform!=='win32'||!process.env.ProgramFiles)throw Error('项目检查目前仅支持 Windows 上的 Node.js 安装版')
  const base=path.join(process.env.ProgramFiles,'nodejs')
  const bin=path.join(base,'node.exe'),npm=path.join(base,'node_modules','npm','bin','npm-cli.js')
  if(!fs.existsSync(bin)||!fs.existsSync(npm))throw Error('在 Program Files 中未找到 Node.js 和 npm')
  const env={...process.env}
  for(const k of Object.keys(env)){
    if(/TOKEN|PASSWORD|SECRET|CREDENTIAL|API_KEY|_AUTH|^CODEX_|^OPENAI_|^GOOGLE_|^AGY_|^GEMINI_|^ELECTRON_|^NODE_OPTIONS$|^NPM_CONFIG_/i.test(k))delete env[k]
  }
  env.FORCE_COLOR='0';env.CI='1';env.npm_config_update_notifier='false'
  const args=[npm,'--ignore-scripts','--offline','run',cmd.key]
  signal.throwIfAborted()
  return new Promise((resolve,reject)=>{
    const child=spawn(bin,args,{cwd:root,windowsHide:true,env,stdio:['ignore','pipe','pipe']})
    let reason='',timer
    function kill(msg){
      reason=msg
      if(child.exitCode!==null||!child.pid)return
      try{execFileSync(path.join(process.env.SystemRoot,'System32','taskkill.exe'),['/pid',String(child.pid),'/t','/f'],{timeout:4000,windowsHide:true})}catch{child.kill()}
    }
    const stop=()=>kill('已停止')
    timer=setTimeout(()=>kill('运行超时'),timeout)
    signal.addEventListener('abort',stop,{once:true})
    const clean=()=>{signal.removeEventListener('abort',stop);clearTimeout(timer)}
    for(const stream of [child.stdout,child.stderr])stream.setEncoding('utf8').on('data',s=>write(s))
    child.on('error',e=>{clean();reject(e)})
    child.on('close',code=>{clean();resolve({code,reason})})
  })
}
module.exports={scripts,verify,run}
