const { execSync } = require('child_process')
const path = require('path')

exports.default = async function afterPack(context) {
  const appPath = path.join(context.appOutDir, `${context.packager.appInfo.productFilename}.app`)

  // Find the signing identity from the keychain
  let identity = ''
  try {
    identity = execSync('security find-identity -v -p codesigning | grep -o \'"[^"]*"\' | head -1 | tr -d \'"\'', { shell: true }).toString().trim()
  } catch (_) {}

  if (!identity) {
    console.log('  • no signing identity found, skipping signing')
    return
  }

  console.log(`  • signing ${appPath} with --no-strict (identity: ${identity})`)

  // Sign the whole bundle recursively with --no-strict to avoid resource-fork errors
  execSync(
    `codesign --sign "${identity}" --force --no-strict --deep "${appPath}"`,
    { shell: true, stdio: 'inherit' }
  )
}
