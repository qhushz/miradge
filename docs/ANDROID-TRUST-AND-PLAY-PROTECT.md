# MIRADGE Android trust, Play Protect and distribution gate

## What this release engineering change fixes

- Android release builds must use the owner-controlled production keystore.
- Pull requests build a debug APK for CI only; the public release workflow no longer falls back to a debug certificate.
- The Android toolchain targets API 36 (Android 16), using Android Gradle Plugin 8.13.2 and Gradle 8.13.
- Production release jobs require all four signing secrets: `ANDROID_KEYSTORE_B64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, and `ANDROID_KEY_PASSWORD`.

Never commit a keystore or its passwords. Back up the production signing key securely. If an existing published app already has a signing identity, preserve that exact identity or use the Play App Signing upload-key flow; changing the certificate can prevent updates from installing over the existing app.

## Existing published APK migration warning

The GitHub Actions log for the previous production Android release (run 50293854928, Android 1.0.10) explicitly says: "No release keystore secret; the APK will be signed with the debug key." The workflow then published that APK. This means the currently published 1.0.10 artifact was not signed with a stable owner-controlled release key.

A new production signing key will not match that old APK's certificate. Existing installs may therefore be unable to update in place. Before publishing the first production-signed build:
- Decide on a migration window and clearly notify existing testers.
- Expect a clean uninstall/reinstall for users of the debug-signed build unless the exact old signing private key can be recovered.
- Preserve important data in the account/cloud before uninstall; do not assume Android backup is enabled.
- Keep the new production key permanently and back it up securely. Never rotate it casually.

## Important Play policy limitation

MIRADGE is a general-purpose assistant, not a disability-support product. Do not set `android:isAccessibilityTool="true"` unless the product is genuinely redesigned and researched primarily to assist people with disabilities.

Google Play's current AccessibilityService policy says general-purpose automation apps may not use AccessibilityService to autonomously initiate, plan and execute actions. Non-accessibility apps using the API need a Play Console declaration, prominent in-app disclosure and affirmative consent; those requirements do not override the prohibition on autonomous agent behavior.

Therefore, a fully autonomous Skydive-style mobile agent cannot simply be submitted to Google Play by adding a disclosure or changing the target SDK. Before a Play Store release, the Android product needs a policy-compliant capability split:
- Play-distributed mode: use supported Android intents, AppFunctions where available, app-owned integrations and deterministic user-directed actions; do not run an autonomous AccessibilityService planner.
- Advanced companion mode: keep the capability scope and distribution method under separate review; do not promise Play Protect will never warn or tell users to disable it.
- Never bypass Play Protect, conceal accessibility use, or misrepresent MIRADGE as a disability tool.

## Why a signed APK may still show a warning

Signing establishes publisher continuity and protects updates; it does not guarantee Play Protect approval or eliminate warnings for sideloaded apps. Google Play distribution, developer verification, accurate disclosures, policy review and Google's malware/false-positive process are separate requirements.

## Release checklist

1. Confirm whether an existing MIRADGE Android build has already shipped and record its certificate fingerprint.
2. If it has shipped, preserve the same signing key. Do not generate a replacement casually.
3. Add the four GitHub Actions secrets listed above; keep them out of the repository and logs.
4. Verify release APK signing certificate and SHA-256 after every build.
5. Complete Play Console developer verification, app content declarations and the Accessibility API declaration if the Play build uses that API.
6. Obtain policy review before enabling agent-driven cross-app actions in the Play-distributed build.
7. Test installation/update on clean devices with Play Protect left enabled.

## Official policy references

- Google Play AccessibilityService policy: https://support.google.com/googleplay/android-developer/answer/10964491
- Google Play target API requirements: https://developer.android.com/google/play/requirements/target-sdk
- Android Gradle Plugin 8.13 compatibility: https://developer.android.com/build/releases/agp-8-13-0-release-notes
