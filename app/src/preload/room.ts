import { contextBridge, ipcRenderer } from 'electron'

const ask = (method: string) => (...args: unknown[]) => ipcRenderer.invoke('room', method, args).catch(error => {
  // Leaves only the part written for people.
  throw new Error(String(error?.message).replace(/^Error invoking remote method 'room': (Error: )?/, ''))
})

/** Everything a mini-app's code can reach. Zap checks each call in the main process. */
contextBridge.exposeInMainWorld('zap', Object.freeze({
  open: ask('open'), read: ask('read'), back: ask('back'), click: ask('click'), type: ask('type'), choose: ask('choose'),
  scroll: ask('scroll'), wait: ask('wait'), signIn: ask('signIn'),
}))
