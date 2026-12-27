const { spawn, exec } = require('child_process');
const path = require('path');
const os = require('os');
const { createLogger } = require('../lib/logger.cjs');

const activeProcesses = new Map();
const log = createLogger('TerminalService');

function ignoreExpectedTerminalFallbackError(error) {
  void error;
}

function getDefaultTerminalCwd() {
  try {
    const { app } = require('electron');
    return app.isPackaged ? os.homedir() : process.cwd();
  } catch (error) {
    ignoreExpectedTerminalFallbackError(error);
    return process.cwd();
  }
}

// The terminal spawns a real shell, so it is restricted to Rearvy's trusted
// local/packaged origins exactly like the automation and agent-desktop IPC
// surfaces. An embedded or remote renderer cannot reach it.
function assertTrustedSender(event, isTrustedSender) {
  if (typeof isTrustedSender === 'function' && !isTrustedSender(event)) {
    throw new Error('Desktop terminal request rejected from an untrusted renderer.');
  }
}

function setupTerminalIPC(ipcMain, { isTrustedSender } = {}) {
  log.debug('Setting up terminal IPC handlers');

  ipcMain.handle('desktop:terminal:run', async (event, options) => {
    try {
      assertTrustedSender(event, isTrustedSender);
      const { command, cwd = getDefaultTerminalCwd() } = options;
      
      const processId = `pid_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
      log.info(`Starting process ${processId}: ${command}`);
      
      event.sender.send('desktop:terminal:status', {
        id: processId,
        status: 'starting'
      });
      
      // Spawn in PowerShell on Windows
      const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', command], {
        cwd,
        env: { ...process.env, FORCE_COLOR: '1' }
      });
      
      activeProcesses.set(processId, child);
      let killTimer = null;
      
      event.sender.send('desktop:terminal:status', {
        id: processId,
        status: 'running'
      });
      
      child.stdout.on('data', (data) => {
        if (!event.sender.isDestroyed()) {
          event.sender.send('desktop:terminal:output', {
            id: processId,
            type: 'stdout',
            data: data.toString()
          });
        }
      });
      
      child.stderr.on('data', (data) => {
        if (!event.sender.isDestroyed()) {
          event.sender.send('desktop:terminal:output', {
            id: processId,
            type: 'stderr',
            data: data.toString()
          });
        }
      });
      
      child.on('close', (code) => {
        activeProcesses.delete(processId);
        clearTimeout(killTimer);
        if (!event.sender.isDestroyed()) {
          event.sender.send('desktop:terminal:status', {
            id: processId,
            status: 'stopped',
            code
          });
        }
      });
      
      child.on('error', (error) => {
        activeProcesses.delete(processId);
        clearTimeout(killTimer);
        if (!event.sender.isDestroyed()) {
          event.sender.send('desktop:terminal:output', {
            id: processId,
            type: 'error',
            data: error.message
          });
          event.sender.send('desktop:terminal:status', {
            id: processId,
            status: 'error',
            code: -1
          });
        }
      });
      
      // Timeout protection (e.g. 10 minutes). The handle is cleared when the
      // process ends so a finished command does not keep a timer (and the child
      // reference) alive for the rest of the session.
      killTimer = setTimeout(() => {
        if (activeProcesses.has(processId)) {
          log.warn(`Timeout reached for ${processId}, killing...`);
          try {
            process.kill(child.pid, 'SIGTERM');
          } catch (e) {
            log.error('Failed to kill timed out process:', e);
          }
        }
      }, 10 * 60 * 1000);
      if (typeof killTimer?.unref === 'function') killTimer.unref();
      
      return { success: true, processId };
    } catch (error) {
      log.error('Error starting command:', error);
      return { success: false, error: error.message };
    }
  });
  
  ipcMain.handle('desktop:terminal:stop', async (event, processId) => {
    try {
      assertTrustedSender(event, isTrustedSender);
      const child = activeProcesses.get(processId);
      if (child) {
        log.info(`Stopping process ${processId}`);
        // Windows tree-kill equivalent or direct kill
        if (os.platform() === 'win32') {
          exec(`taskkill /pid ${child.pid} /T /F`, (err) => {
             if (err) {
               log.error(`Error killing process tree: ${err}`);
               // Fallback to standard kill
               try {
                 child.kill('SIGKILL');
               } catch (error) {
                 ignoreExpectedTerminalFallbackError(error);
               }
             }
          });
        } else {
           child.kill('SIGKILL');
        }
        return { success: true };
      }
      return { success: false, error: 'Process not found or already stopped' };
    } catch (error) {
      log.error('Error stopping command:', error);
      return { success: false, error: error.message };
    }
  });
  
  ipcMain.handle('desktop:terminal:open-external', async (event, targetPath) => {
    try {
      assertTrustedSender(event, isTrustedSender);
      const dirPath =
        typeof targetPath === 'string' && targetPath.trim()
          ? path.resolve(targetPath)
          : getDefaultTerminalCwd();
      log.info(`Opening external terminal at ${dirPath}`);
      
      if (os.platform() === 'win32') {
        spawn('powershell.exe', ['-NoExit'], {
          cwd: dirPath,
          detached: true,
          stdio: 'ignore'
        }).unref();
      } else if (os.platform() === 'darwin') {
        spawn('open', ['-a', 'Terminal', dirPath], {
          detached: true,
          stdio: 'ignore'
        }).unref();
      } else {
        // basic linux fallback
        spawn('x-terminal-emulator', ['--working-directory', dirPath], {
          detached: true,
          stdio: 'ignore'
        }).unref();
      }
      
      return { success: true };
    } catch (error) {
      log.error('Error opening external terminal:', error);
      return { success: false, error: error.message };
    }
  });

  // Cleanup on app exit
  const { app } = require('electron');
  app.on('before-quit', () => {
    for (const [id, child] of activeProcesses.entries()) {
      try {
        if (os.platform() === 'win32') {
          exec(`taskkill /pid ${child.pid} /T /F`);
        } else {
          child.kill('SIGKILL');
        }
      } catch (error) {
        log.error(`Failed to cleanup process ${id}:`, error);
      }
    }
    activeProcesses.clear();
  });
}

module.exports = {
  setupTerminalIPC
};
