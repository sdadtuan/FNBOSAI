import { app, BrowserWindow } from 'electron';
import { startSimulatorServer } from './simulator';

function createWindow() {
  const win = new BrowserWindow({
    width: 720,
    height: 480,
    webPreferences: { nodeIntegration: false, contextIsolation: true },
  });
  win.loadURL(
    'data:text/html;charset=utf-8,' +
      encodeURIComponent(
        `<html><body style="font-family:sans-serif;padding:24px">
          <h1>FNBOSAI Print Bridge</h1>
          <p>Chế độ tối thiểu: nhận lệnh in đã xác thực, hàng đợi, máy in giả lập.</p>
          <p>Cổng local: 4110</p>
        </body></html>`,
      ),
  );
}

app.whenReady().then(() => {
  startSimulatorServer();
  createWindow();
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
