import { contextBridge, ipcRenderer } from 'electron'
import type { Bridge, TalkBridge } from '../core/bridge'

const bridge: Bridge = {
  settings: () => ipcRenderer.invoke('settings'),
  onSettings: listener => { ipcRenderer.on('settings', (_, settings) => listener(settings)) },
  onOpen: listener => { ipcRenderer.on('open', () => listener()) },
  onHere: listener => { ipcRenderer.on('here', (_, here) => listener(here)) },
  onResult: listener => { ipcRenderer.on('result', (_, result) => listener(result)) },
  onNews: listener => { ipcRenderer.on('news', (_, count) => listener(count)) },
  openNews: () => ipcRenderer.send('news'),
  choose: brain => ipcRenderer.send('choose', brain),
  openMenu: () => ipcRenderer.send('menu'),
  openAutomations: () => ipcRenderer.send('automations'),
  setSolid: solid => ipcRenderer.send('solid', solid),
  setOpen: open => ipcRenderer.send('opened', open),
  drag: step => ipcRenderer.send('drag', step),
}
contextBridge.exposeInMainWorld('zap', bridge)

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
