// Builds the Windows NSIS installer.
//
// electron-builder normally *runs* a freshly built, unsigned helper exe to extract the
// uninstaller. Windows Smart App Control blocks unknown unsigned programs, which makes the
// build fail with "spawn UNKNOWN". electron-builder can also read the uninstaller straight out
// of that file without running it (UninstallerReader); it only uses that path on macOS, and
// `isMacOsCatalina()` is the switch (used nowhere else). Turn it on for this build.
const macosVersion = require('app-builder-lib/out/util/macosVersion')
macosVersion.isMacOsCatalina = () => true

const { build, Platform } = require('electron-builder')

build({ targets: Platform.WINDOWS.createTarget() })
  .then((files) => {
    console.log('Built:\n' + files.map((f) => `  ${f}`).join('\n'))
  })
  .catch((e) => {
    console.error(e)
    process.exit(1)
  })
