// Throwaway: starts a program the way electron-updater starts an installer (BaseUpdater.js spawnLog).
const { spawn } = require('node:child_process')
const child = spawn(process.argv[2], process.argv.slice(3), { stdio: 'ignore', detached: true })
child.unref()
console.log(child.pid)
