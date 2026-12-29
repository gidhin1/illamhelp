# IllamHelp for Android and iPhone

The Expo app uses React Native Paper with [shared design tokens](../packages/ui-tokens/README.md). [App.tsx](App.tsx) manages authentication, renewal and the current screen. [MobileShell](src/navigation/MobileShell.tsx) renders the header, drawer and bottom tabs from the [navigation registry](src/navigation/registry.ts). See the [screen matrix](../docs/brd/screens.md) for member journeys and platform differences.

## Run locally

Complete [workspace setup](../README.md) first. Run `make backend-start` in a separate terminal if the local API is down. From the repository root, choose the command for your target.

| Command | Result |
|---|---|
| `make dev-mobile` | Start Metro in localhost mode for an existing client |
| `make dev-mobile-android` | Run Expo’s native Android build with an Android SDK and emulator or device |
| `make dev-mobile-ios` | Run Expo’s native iOS build on macOS with Xcode and CocoaPods |
| `make dev-mobile-web` | Run the React Native screens in a browser through Expo Web |
| `make dev-mobile-clear` | Restart Metro with a cleared cache |
| `make dev-mobile-reset` | Remove local `mobile/.expo` state and restart with a cleared cache |

## Paired simulators on Mac

Use an existing Android virtual device and an available iPhone with IllamHelp debug builds. From the repository root choose one command.

| Command | Behaviour |
|---|---|
| `make dev-simulators` | Bring both devices forward. Also works with an existing Metro process. |
| `make dev-mobile-ui` | Open the pair and start Metro without starting or checking the API. Useful for signed-out screens. |
| `make dev-mobile-live` | Require a healthy local IllamHelp API on port 4000 before opening the pair and starting Metro. Run [`make backend-lite`](../README.md#lightweight-development-on-mac) separately on a provisioned stack. |

The launcher reuses running devices. Otherwise it boots Android first, waits for startup and then opens the iPhone. It prefers an iPhone with the debug client. To specify devices, use `ANDROID_AVD` from `emulator -list-avds` and `IOS_UDID` from `xcrun simctl list devices available`. Leave one simulator per platform visible in portrait. Move overlapping windows apart and retry if the visibility check stops. The check runs at startup and leaves you in control of the desktop.

New Android sessions use a read-only AVD with two cores, host graphics and a 2048 MiB RAM request. Some system images allocate more. Changes inside these sessions are temporary. Start the AVD normally first if you need persistence. Reused sessions and iPhones keep their usual storage. No command installs, erases or rebuilds an app.

When Metro is ready, open IllamHelp in both windows. The paired modes serve native debug bundles on `127.0.0.1:8081` with one worker and use the app's local API and media defaults. They ignore inherited Expo public overrides and dotenv files. **UI mode uses the real app.** An already running API can receive requests. Use `make dev-mobile` for configured hosted login or a different server. Stop Metro before changing modes.

The paired launcher accepts native development connections on `/message` and `/inspector/device` so the clients do not keep reconnecting. It does not forward commands or inspector traffic. Use `make dev-mobile` for a debugging session.

If memory pressure stays elevated for 30 seconds, startup stops before adding another device or Metro. Leave existing sessions open, finish any builds and retry. Run native builds, full test suites and local Kubernetes checks separately.

For a low-memory live session, let both apps load in UI mode before starting `make backend-lite` separately. Keep a single Metro process. The mobile clients use the same local API defaults in both modes.

### iPhone Keychain access

Keep simulator signing and base entitlements enabled. A Debug build made with `CODE_SIGNING_ALLOWED=NO` can render normally while secure storage fails with `-34018`. If this happens, rebuild with Xcode's default signing and install over the existing app with the same bundle identifier. Preserve the simulator and its data. With existing native dependencies and `IOS_UDID` set, run from the repository root:

```sh
build_dir="$(mktemp -d)"
xcodebuild -workspace mobile/ios/IllamHelp.xcworkspace -scheme IllamHelp -configuration Debug \
  -destination "platform=iOS Simulator,id=$IOS_UDID" -derivedDataPath "$build_dir" \
  -disableAutomaticPackageResolution -jobs 2 ONLY_ACTIVE_ARCH=YES \
  CODE_SIGNING_ALLOWED=YES CODE_SIGN_INJECT_BASE_ENTITLEMENTS=YES build &&
xcrun simctl install "$IOS_UDID" "$build_dir/Build/Products/Debug-iphonesimulator/IllamHelp.app"
```

Open the app twice with Metro running. A saved choice should survive both launches. When the Keychain cannot be read, analytics stays off. **Check again** retries the read after unlocking. **Keep analytics off** records a refusal. **Retry saving** is for an outstanding refusal.

## API, media and sign-in

The [API client](src/api.ts) reads both public settings when bundled.

| Setting | Android emulator | iPhone simulator and Expo Web |
|---|---|---|
| `EXPO_PUBLIC_API_BASE_URL` | `http://10.0.2.2:4000/api` | `http://localhost:4000/api` |
| `EXPO_PUBLIC_MEDIA_GRPC_WEB_URL` | `http://10.0.2.2:9091` | `http://localhost:9091` |

For a physical device, set both URLs to reachable services. Check that the object storage URLs used for upload and playback are also reachable. `make dev-mobile EXPO_HOST_MODE=lan` changes Metro connectivity only. Use the debug build with local HTTP on the Android emulator. Bundle release builds with approved HTTPS endpoints. Never put secrets in public Expo variables.

Username or email and password are available on both phones. [Hosted sign-in](src/hosted-auth.ts) is Android-specific. Configure `EXPO_PUBLIC_ANDROID_AUTH_ISSUER` and `EXPO_PUBLIC_ANDROID_AUTH_REDIRECT_URI` before building. The verified HTTPS App Link must end at `/auth/android/callback`. Configure Google, Facebook and password reset separately through the [identity guide](../docs/IDENTITY.md). The hosted session stores refresh credentials in SecureStore.

Android removes the saved refresh token before exchanging it and saves the replacement after checking the member’s identity. If the provider temporarily refuses the exchange during startup or renewal, Android keeps the unused token for the next launch unless a sign-out or newer login has taken its place. Direct registration and hosted profile setup clear any previous login before the new member enters the app. Unfinished profile setup stays in memory only.

Both phone apps retry confirmed temporary refusals during an active session only while the current access token remains valid. A lost renewal reply ends local access because the old refresh token may already have been used. Sign-out clears local access immediately. Remote revocation is best effort, including when a rotated token arrives late.

## Native build compatibility

Use the dependency set in [package.json](package.json) and the workspace lockfile. [Metro](metro.config.js) resolves React and its JSX runtimes through this app. Native projects are generated locally. Apply changes to [Expo configuration](app.json), [App Links](app.config.js) or [plugins](plugins/) through Expo prebuild before rebuilding. Review local native edits before regenerating.

- The [Podfile hook](plugins/withFmtAppleClangFix.js) handles the Apple Clang workaround for fmt and the SVG resource bundle’s deployment target. It fails on unexpected header changes. The [UIKit plugin](plugins/withUIKitScenes.js) attaches the window to its scene.
- For Android release checks, build both Gradle targets `:app:assembleRelease` and `:app:bundleRelease`. Verify the APK with `zipalign -c -P 16 -v 4`, inspect packaged arm64-v8a and x86_64 library alignment, confirm `PAGE_ALIGNMENT_16K` in the AAB configuration and test a 16 KiB runtime. See the [release cases](../docs/qa/cases/service-quality.md).
- Confirm final application identifiers, signing and device associations before distribution. The package’s `build` script prints guidance only.

## Check changes

```bash
corepack pnpm --filter @illamhelp/mobile lint
corepack pnpm --filter @illamhelp/mobile typecheck
corepack pnpm --filter @illamhelp/mobile test
make ui-install
make ui-test-mobile
```

Vitest exercises the client and helpers. Install Chromium once. [Playwright](../tests/playwright/README.md) runs Expo Web at a phone viewport. Review the [recorded media checks](../docs/SEARCH_MODERATION.md#media-evidence) and check [native release behavior](../docs/UI_STANDARD.md#release-validation) separately on signed devices, including sign-in, keyboard and text scaling, permissions, upload, playback and recovery.
