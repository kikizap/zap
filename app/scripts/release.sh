#!/bin/bash
# Builds, signs, checks and packs the public copy. Nothing is published.
# Apple's check needs either `scripts/notary-login.sh` once, or APPLE_API_KEY, APPLE_API_KEY_ID and APPLE_API_ISSUER.
set -euo pipefail
cd "$(dirname "$0")/.."
version=$(node -p "require('./package.json').version")
if [ -n "${APPLE_API_KEY:-}" ]; then notary=(--key "$APPLE_API_KEY" --key-id "$APPLE_API_KEY_ID" --issuer "$APPLE_API_ISSUER")
elif xcrun notarytool history --keychain-profile zap >/dev/null 2>&1; then export APPLE_KEYCHAIN_PROFILE=zap; notary=(--keychain-profile zap)
else notary=(); echo "No sign-in for Apple's check, so this build only opens on this computer."; fi
npx tsc --noEmit & types=$!; npx vitest run --reporter=dot & tests=$!
wait $types; wait $tests
rm -rf release
npm run -s release
app=release/mac-arm64/Zap.app dmg=release/Zap-$version-arm64.dmg
codesign --verify --deep --strict "$app"
node scripts/check-bundle.mjs "$app"
# The same disk image, packed tighter. Every macOS that Zap runs on can open it.
hdiutil convert "$dmg" -format ULMO -o release/tight.dmg -quiet
mv release/tight.dmg "$dmg"; rm -f "$dmg.blockmap" release/builder-debug.yml
codesign --sign "$(security find-identity -v -p codesigning | awk '/Developer ID Application/{print $2; exit}')" --timestamp "$dmg"
if [ ${#notary[@]} -gt 0 ]; then
  xcrun notarytool submit "$dmg" "${notary[@]}" --wait
  xcrun stapler staple "$dmg"
  spctl --assess --type execute --verbose "$app"
fi
# latest-mac.yml describes the zip, which installed copies use. The disk image has changed since it was written.
node -e '
const fs = require("fs"), file = "release/latest-mac.yml", crypto = require("crypto"), [dmg] = process.argv.slice(1), name = dmg.split("/").pop(), data = fs.readFileSync(dmg)
const hash = crypto.createHash("sha512").update(data).digest("base64")
fs.writeFileSync(file, fs.readFileSync(file, "utf8").replace(new RegExp(`(url: ${name.replaceAll(".", "\\.")}\\n\\s+sha512: )\\S+(\\n\\s+size: )\\d+`), (_, a, b) => a + hash + b + data.length))' "$dmg"
(cd release && shasum -a 256 Zap-*.dmg Zap-*.zip | tee SHA256SUMS.txt)
ls -lh release | awk 'NR>1{print $5, $9}'
