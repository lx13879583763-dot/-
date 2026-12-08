const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('api', {
  dashboard: () => ipcRenderer.invoke('dashboard'),
  addWords: input => ipcRenderer.invoke('add-words', input),
  enrichWord: id => ipcRenderer.invoke('enrich-word', id),
  getWord: id => ipcRenderer.invoke('get-word', id),
  listWords: options => ipcRenderer.invoke('list-words', options),
  reviewDates: () => ipcRenderer.invoke('review-dates'),
  reviewWords: date => ipcRenderer.invoke('review-words', date),
  reviewPool: () => ipcRenderer.invoke('review-pool'),
  deleteWord: id => ipcRenderer.invoke('delete-word', id),
  updateWord: (id, changes) => ipcRenderer.invoke('update-word', id, changes),
  getWeeks: () => ipcRenderer.invoke('get-weeks'),
  generateWeek: key => ipcRenderer.invoke('generate-week', key),
  openPath: target => ipcRenderer.invoke('open-path', target),
  openDataFolder: () => ipcRenderer.invoke('open-data-folder'),
  getSettings: () => ipcRenderer.invoke('get-settings'),
  saveOxfordSettings: credentials => ipcRenderer.invoke('save-oxford-settings', credentials),
  clearOxfordSettings: () => ipcRenderer.invoke('clear-oxford-settings'),
  exportBackup: () => ipcRenderer.invoke('export-backup'),
  onWeeklyGenerated: callback => ipcRenderer.on('weekly-generated', (_event, weeks) => callback(weeks))
});
