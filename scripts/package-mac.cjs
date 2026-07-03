const fs = require('node:fs')
const path = require('node:path')
const { execFileSync } = require('node:child_process')

const root = path.resolve(__dirname, '..')
const releaseDir = path.join(root, 'release')
const appName = 'Ports'
const appPath = path.join(releaseDir, `${appName}.app`)
const electronApp = path.join(root, 'node_modules/electron/dist/Electron.app')
const appResourceDir = path.join(appPath, 'Contents/Resources/app')
const executablePath = path.join(appPath, 'Contents/MacOS', appName)
const packageJson = require(path.join(root, 'package.json'))
const mode = process.argv[2] || 'dir'

function run(command, args) {
  execFileSync(command, args, { stdio: 'inherit' })
}

function copy(src, dest) {
  run('ditto', ['--norsrc', src, dest])
}

function assertExists(target) {
  if (!fs.existsSync(target)) {
    throw new Error(`Missing required path: ${target}`)
  }
}

function writeJson(file, data) {
  fs.writeFileSync(file, `${JSON.stringify(data, null, 2)}\n`)
}

assertExists(electronApp)
assertExists(path.join(root, 'dist/index.html'))

fs.rmSync(releaseDir, { recursive: true, force: true })
fs.mkdirSync(releaseDir, { recursive: true })

copy(electronApp, appPath)
fs.renameSync(path.join(appPath, 'Contents/MacOS/Electron'), executablePath)
fs.rmSync(path.join(appPath, 'Contents/Resources/default_app.asar'), { force: true })
fs.rmSync(appResourceDir, { recursive: true, force: true })
fs.mkdirSync(appResourceDir, { recursive: true })

copy(path.join(root, 'dist'), path.join(appResourceDir, 'dist'))
copy(path.join(root, 'electron'), path.join(appResourceDir, 'electron'))
writeJson(path.join(appResourceDir, 'package.json'), {
  name: 'ports',
  version: packageJson.version,
  main: 'electron/main.cjs',
})

const plist = path.join(appPath, 'Contents/Info.plist')
run('/usr/libexec/PlistBuddy', ['-c', `Set :CFBundleName ${appName}`, plist])
run('/usr/libexec/PlistBuddy', ['-c', `Set :CFBundleDisplayName ${appName}`, plist])
run('/usr/libexec/PlistBuddy', ['-c', `Set :CFBundleExecutable ${appName}`, plist])
run('/usr/libexec/PlistBuddy', ['-c', 'Set :CFBundleIdentifier com.liuyang.portmanager', plist])
run('/usr/libexec/PlistBuddy', ['-c', 'Set :CFBundlePackageType APPL', plist])
run('/usr/libexec/PlistBuddy', ['-c', `Set :CFBundleShortVersionString ${packageJson.version}`, plist])
run('/usr/libexec/PlistBuddy', ['-c', `Set :CFBundleVersion ${packageJson.version}`, plist])
try {
  run('/usr/libexec/PlistBuddy', ['-c', 'Delete :ElectronAsarIntegrity', plist])
} catch {
  // Older Electron bundles may not include this key.
}
try {
  run('/usr/bin/xattr', ['-cr', appPath])
  run('/usr/bin/codesign', ['--force', '--deep', '--sign', '-', appPath])
} catch {
  console.warn('Ad-hoc codesign failed; continuing with unsigned app.')
}

console.log(`Created ${appPath}`)

if (mode === 'dmg') {
  const dmgPath = path.join(releaseDir, 'Ports-0.0.0-arm64.dmg')
  fs.rmSync(dmgPath, { force: true })
  run('hdiutil', ['create', '-volname', appName, '-srcfolder', appPath, '-ov', '-format', 'UDZO', dmgPath])
  console.log(`Created ${dmgPath}`)
}
