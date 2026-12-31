import { contextBridge, ipcRenderer } from 'electron'
import type { BoardBridge } from '../core/board'
import type { TalkBridge } from '../core/bridge'

const bridge: BoardBridge = {
  state: () => ipcRenderer.invoke('board'),
  onState: listener => { ipcRenderer.on('board-state', (_, state) => listener(state)) },
  act: (id, action) => ipcRenderer.send('board-act', id, action),
  save: (id, flow) => ipcRenderer.invoke('board-save', id, flow),
  saveAccount: account => ipcRenderer.invoke('board-account', account),
  account: (id, action) => ipcRenderer.send('board-account-act', id, action),
  allow: (id, who, on) => ipcRenderer.send('board-allow', id, who, on),
  runApp: (app, inputs) => ipcRenderer.send('board-run', app, inputs),
  set: (name, value) => ipcRenderer.send('board-set', name, value),
  tell: what => ipcRenderer.send('board-tell', what),
  seen: on => ipcRenderer.send('board-seen', on),
  onTalkTo: listener => { ipcRenderer.on('board-talk', () => listener()) },
  onShowRun: listener => { ipcRenderer.on('board-run-shown', (_, id, started) => listener(id, started)) },
}
contextBridge.exposeInMainWorld('zapBoard', bridge)

// The same in board.ts and index.ts: a sandboxed preload script cannot load a file they share.
const talk: TalkBridge = {
  talk: () => ipcRenderer.invoke('talk'),
  onTalk: listener => { ipcRenderer.on('talk', (_, view) => listener(view)) },
  onTyping: listener => { ipcRenderer.on('typing', (_, text) => listener(text)) },
  send: (message, look) => ipcRenderer.send('talk-send', message, look),
  act: (what, id) => ipcRenderer.send('talk-act', what, id),
  drafting: on => ipcRenderer.send('talk-draft', on),
  decide: decision => ipcRenderer.send('decide', decision),
  openLink: url => ipcRenderer.send('link', url),
  onPeek: listener => { ipcRenderer.on('peek', (_, picture) => listener(picture)) },
  openBrowser: () => ipcRenderer.send('browser'),
}
contextBridge.exposeInMainWorld('zapTalk', talk)
