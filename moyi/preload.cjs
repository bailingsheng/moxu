const {contextBridge,ipcRenderer}=require('electron')
contextBridge.exposeInMainWorld('moyi',{
  call:(op,value)=>ipcRenderer.invoke('moyi',op,value),
  stream:fn=>ipcRenderer.on('moyi:delta',(_,who,delta)=>fn(who,delta)),
  logs:fn=>ipcRenderer.on('moyi:log',(_,chunk)=>fn(chunk)),
  watch:fn=>ipcRenderer.on('update',(_,data,message)=>fn(data,message)),
  onTheme:fn=>ipcRenderer.on('moyi:theme',(_,theme)=>fn(theme)),
  onTogglePane:fn=>ipcRenderer.on('moyi:toggle-pane',(_,which)=>fn(which)),
  reportLayout:layout=>ipcRenderer.send('moyi:layout-state',layout)
})
