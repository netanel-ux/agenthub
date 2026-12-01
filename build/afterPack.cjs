// Ad-hoc sign the app so it runs on Apple Silicon (no Apple Developer ID needed).
const { execFileSync } = require('node:child_process');
const path = require('node:path');
exports.default = async ctx => {
  if (ctx.electronPlatformName !== 'darwin') return;
  const app = path.join(ctx.appOutDir, `${ctx.packager.appInfo.productFilename}.app`);
  execFileSync('codesign', ['--force', '--deep', '--sign', '-', app], { stdio: 'inherit' });
};
