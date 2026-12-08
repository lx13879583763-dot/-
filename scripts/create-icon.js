const { app, BrowserWindow, nativeImage } = require('electron');
const fs = require('node:fs');
const path = require('node:path');

app.whenReady().then(async () => {
  const window = new BrowserWindow({ width: 512, height: 512, show: false, frame: false, transparent: true, webPreferences: { sandbox: true } });
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 512 512"><rect width="512" height="512" rx="108" fill="#f4f5f1"/><rect x="58" y="48" width="396" height="416" rx="88" fill="#315e4c"/><path d="M112 401c78-30 178-28 286 4" fill="none" stroke="#477561" stroke-width="8" stroke-linecap="round"/><text x="256" y="330" text-anchor="middle" font-family="Georgia,serif" font-size="250" font-style="italic" fill="white">W</text><circle cx="389" cy="115" r="19" fill="#b98a52"/></svg>`;
  await window.loadURL(`data:text/html;charset=utf-8,<html><body style="margin:0;background:transparent">${svg}</body></html>`);
  const image = await window.webContents.capturePage();
  const output = nativeImage.createFromBuffer(image.toPNG()).resize({ width: 512, height: 512 });
  fs.writeFileSync(path.join(__dirname, '..', 'resources', 'icon.png'), output.toPNG());
  window.destroy();
  app.quit();
});
