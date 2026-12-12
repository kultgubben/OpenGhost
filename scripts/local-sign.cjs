// Signs the macOS build again with the builder's own certificate, when there is one in the keychain.
//
// The build is signed ad hoc (package.json: identity "-"), so macOS takes every new build for a new app: the keychain
// asks again before it gives the app the key its saved sign-ins and API keys are encrypted with. Signed with one fixed
// certificate, every build is the same app to macOS and "Always Allow" holds. Without such a certificate this does
// nothing and the build stays ad hoc.
//
// The certificate is a self-signed one for code signing, named below or in OPENGHOST_SIGN_IDENTITY. It does not make
// the app trusted by other Macs: Gatekeeper still wants a notarized build for that.
const { execFileSync } = require('node:child_process');
const path = require('node:path');

const NAME = process.env.OPENGHOST_SIGN_IDENTITY || 'OpenGhost Local Signing';

module.exports = async function sign(context) {
 if (context.electronPlatformName !== 'darwin') return;
 let known = '';
 try { known = execFileSync('security', ['find-identity', '-p', 'codesigning'], { encoding: 'utf8' }); } catch { return; }
 if (!known.includes(`"${NAME}"`)) return;
 const app = path.join(context.appOutDir, `${context.packager.appInfo.productFilename}.app`);
 execFileSync('codesign', ['--force', '--deep', '--preserve-metadata=entitlements,identifier', '--sign', NAME, app], { stdio: 'inherit' });
 execFileSync('codesign', ['--verify', '--deep', '--strict', app], { stdio: 'inherit' });
 console.log(`  • signed again    identity=${NAME}`);
};
