'use strict'
const core=require('./core.cjs')
function source(store,versionId){
  const v=store.getVersionById(versionId)
  const doc=v&&store.getDocumentWithVersions(v.document_id)
  if(!doc?.versions.some(x=>x.id===versionId))throw Error('原文档或版本已移入回收站')
  return {v,doc}
}
function link(store,state,versionId){
  const {v,doc}=source(store,versionId)
  const prior=state.chats.find(c=>c.link?.id===v.id&&c.link.hash===v.blob_hash)
  if(prior){state.id=prior.id;return prior}
  const c=core.chat()
  const text=v.content_text||''
  const label=doc.title+' · '+v.version_label
  core.add(c,'ref',label+'\n\n'+(text.slice(0,20000)||'[此版本没有可提取的文本，请手动补充内容]')+(text.length>20000?'\n[只取前 20,000 字]':''))
  c.title=label;c.link={id:v.id,docId:doc.id,hash:v.blob_hash,label}
  state.chats.unshift(c);state.id=c.id
  return c
}
function saveReply(store,c,index,notify){
  const msg=c.messages[index],link=c.link
  if(!link||!['codex','agy'].includes(msg?.who))throw Error('只能保存关联会话中的成员回复')
  const {v,doc}=source(store,link.id)
  if(doc.id!==link.docId||link.hash!==v.blob_hash)throw Error('源版本发生变化，请从墨序重新打开')
  const note='墨议 · '+c.id+' · '+msg.time
  const existing=doc.versions.find(x=>x.parent_version_id===v.id&&x.note===note&&x.content_text===msg.text)
  if(existing)return {label:existing.version_label,duplicate:true}
  const entry=store.addVersionToDocument({documentId:doc.id,parentVersionId:v.id,aiModel:core.names[msg.who],
    note,contentText:msg.text,fileExt:'.md',setAsCurrent:false})
  notify({type:'version_created',documentId:doc.id,versionId:entry.id})
  return {label:entry.version_label,duplicate:false}
}
module.exports={link,saveReply}
