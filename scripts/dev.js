// Clears ELECTRON_RUN_AS_NODE before launching electron-vite dev
const { spawn } = require('child_process')
const env = { ...process.env }
delete env.ELECTRON_RUN_AS_NODE

const eviteCli = require('path').join(
  require('path').dirname(require.resolve('electron-vite')),
  'cli.cjs'
)

const child = spawn(process.execPath, [eviteCli, 'dev'], {
  stdio: 'inherit',
  env,
})

child.on('close', code => process.exit(code ?? 0))
