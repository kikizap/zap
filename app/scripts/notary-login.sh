#!/bin/bash
# Run once, by yourself, in the Terminal. It keeps the sign-in for Apple's notary service in your keychain, under the name "zap".
# You need an app-specific password from account.apple.com (Sign-In and Security > App-Specific Passwords).
set -euo pipefail
team=$(security find-certificate -c "Developer ID Application" -p | openssl x509 -noout -subject -nameopt multiline | sed -n 's/ *organizationalUnitName *= //p')
[ -n "$team" ] || { echo "There is no Developer ID Application certificate in the keychain."; exit 1; }
read -r -p "Apple ID (email): " apple
# It asks for the password itself, so that it is never on the command line.
xcrun notarytool store-credentials zap --apple-id "$apple" --team-id "$team"
