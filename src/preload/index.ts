import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron'
import { EVENTS, IPC } from '@shared/channels'

const allowedChannels = new Set<string>(Object.values(IPC))
const allowedEvents = new Set<string>(Object.values(EVENTS))

const api = {
  invoke: (channel: string, payload: unknown): Promise<unknown> => {
    if (!allowedChannels.has(channel)) {
      return Promise.reject(new Error(`Blocked IPC channel: ${channel}`))
    }
    return ipcRenderer.invoke(channel, payload)
  },
  on: (event: string, callback: (payload: unknown) => void): (() => void) => {
    if (!allowedEvents.has(event)) throw new Error(`Blocked event: ${event}`)
    const listener = (_e: IpcRendererEvent, payload: unknown): void => callback(payload)
    ipcRenderer.on(event, listener)
    return () => ipcRenderer.removeListener(event, listener)
  }
}

contextBridge.exposeInMainWorld('api', api)
