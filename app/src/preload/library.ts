import { contextBridge, ipcRenderer } from 'electron'
import type { LibraryBridge } from '../core/library'

const bridge: LibraryBridge = {
  state: () => ipcRenderer.invoke('library'),
  onState: listener => { ipcRenderer.on('library-state', (_, state) => listener(state)) },
  act: action => ipcRenderer.send('library-act', action),
}
contextBridge.exposeInMainWorld('zapLibrary', bridge)
