'use strict'
const { test } = require('node:test')
const assert = require('node:assert/strict')
const os = require('node:os')
const path = require('node:path')
const fs = require('node:fs')
const { loadSessions } = require('../../moyi/sessions.cjs')
const { chat, begin } = require('../../moyi/core.cjs')
const { link, saveReply } = require('../../moyi/version.cjs')

test('first launch imports a copy, subsequent launches keep Moxu sessions', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'moyi-store-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const file = path.join(dir, 'sessions.json')
  const legacy = path.join(dir, 'old.json')
  assert.equal(loadSessions(file, legacy).chats.length, 1)
  const c = chat()
  c.draft = '请复核'
  c.mode = 'review'
  begin(c)
  const data = JSON.stringify({ chats: [c], id: c.id })
  fs.writeFileSync(legacy, data)
  const state = loadSessions(file, legacy)
  assert.deepEqual(state.chats[0], c)
  state.chats[0].draft = '修改后的草稿'
  fs.writeFileSync(file, JSON.stringify(state))
  assert.deepEqual(loadSessions(file, legacy), state)
  assert.equal(fs.readFileSync(legacy, 'utf8'), data)
  fs.writeFileSync(file, '{}')
  assert.throws(() => loadSessions(file, legacy))
  assert.equal(fs.readFileSync(file, 'utf8'), '{}')
})

test('explicit version discussion is reused, saving a reply is idempotent', () => {
  const v = { id: 'v1', document_id: 'doc', version_label: 'v1', blob_hash: 'a', content_text: '原文' }
  const doc = { id: 'doc', title: '测试', versions: [v] }
  const db = {
    getVersionById: () => v,
    getDocumentWithVersions: () => doc,
    addVersionToDocument: input => {
      assert.equal(input.setAsCurrent, false)
      const next = { id: 'v2', version_label: 'v2', parent_version_id: input.parentVersionId,
        content_text: input.contentText, note: input.note }
      doc.versions.push(next)
      return next
    }
  }
  const state = { chats: [chat()] }
  const first = link(db, state, v.id)
  assert.equal(link(db, state, v.id), first)
  assert.equal(state.chats.length, 2)
  first.messages.push({ who: 'codex', text: '修改建议', time: 42 })
  const notices = []
  const save = () => saveReply(db, first, 1, event => notices.push(event))
  assert.equal(save().duplicate, false)
  assert.equal(save().duplicate, true)
  assert.equal(notices.length, 1)
  assert.equal(doc.versions.length, 2)
})
