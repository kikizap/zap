import { contextBridge, ipcRenderer } from 'electron'
import type { PickBridge } from '../core/pick'

const bridge: PickBridge = {
  state: () => ipcRenderer.invoke('pick'),
  ask: (area, question) => ipcRenderer.send('pick-ask', area, question),
  cancel: () => ipcRenderer.send('pick-cancel'),
}
contextBridge.exposeInMainWorld('zapPick', bridge)
