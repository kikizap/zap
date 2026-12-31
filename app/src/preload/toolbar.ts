import { contextBridge, ipcRenderer } from 'electron'
import type { ToolbarBridge } from '../core/page'

const bridge: ToolbarBridge = {
  act: action => ipcRenderer.send('toolbar', action),
  onState: listener => { ipcRenderer.on('toolbar-state', (_, state) => listener(state)) },
}
contextBridge.exposeInMainWorld('zapToolbar', bridge)
