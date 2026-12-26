'use strict'
const fs = require('node:fs')
const { chat } = require('./core.cjs')

function readStore(file) {
  const data = JSON.parse(fs.readFileSync(file, 'utf8'))
  if (!Array.isArray(data?.chats) || !data.chats.some(c => c?.id === data.id) ||
      !data.chats.every(c => c && typeof c.id === 'string' && Array.isArray(c.messages) &&
        Array.isArray(c.queue) && typeof c.draft === 'string')) {
    throw Error('墨议会话格式异常，原文件已保留')
  }
  return data
}

// Import only on first launch. Never point two applications at a writable file.
// Existing Moxu sessions always win, even if the old app was launched again.
function loadSessions(file, legacyFile) {
  if (fs.existsSync(file)) return readStore(file)
  if (legacyFile && fs.existsSync(legacyFile)) {
    try {
      return readStore(legacyFile)
    } catch {
      console.warn('无法读取旧版墨议记录，原文件已保留。')
    }
  }
  const c = chat()
  return { chats: [c], id: c.id }
}
module.exports = { loadSessions }
