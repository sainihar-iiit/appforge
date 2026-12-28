# AppForge Expo preview runner

This is a separate, long-running service that starts one Expo Metro tunnel per active project. AppForge talks to it server-to-server; the shared token is never sent to browsers. Expo Go scans the returned `exp://` URL, and AppForge syncs generated files into the running Metro workspace so Fast Refresh can apply edits.

## Build and run

Build this directory as a Docker image and run it on a host with outbound internet access. The service needs persistent writable storage and must be reachable from AppForge over HTTPS. The Expo tunnel is created outbound by the runner, so phones do not need to reach the runner's private address.

Generate one random token of at least 32 characters and configure the same value as `APPFORGE_PREVIEW_TOKEN` on this service and `EXPO_PREVIEW_RUNNER_TOKEN` in AppForge. Set `EXPO_PREVIEW_RUNNER_URL` in AppForge to this service's HTTPS origin.

```powershell
$token = node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
docker build -t appforge-expo-preview-runner .\expo-preview-runner
docker run --detach --name appforge-expo-preview `
  --restart unless-stopped `
  --memory 2g --cpus 2 --pids-limit 256 `
  -p 3001:3001 `
  -e "APPFORGE_PREVIEW_TOKEN=$token" `
  -e APPFORGE_PREVIEW_MAX_SESSIONS=2 `
  -e APPFORGE_PREVIEW_IDLE_MINUTES=30 `
  -v appforge-expo-preview-data:/var/lib/appforge-preview `
  appforge-expo-preview-runner
```

Terminate HTTPS at a reverse proxy/load balancer before exposing the service publicly. Add the same token to AppForge's private `.env` as `EXPO_PREVIEW_RUNNER_TOKEN`, and set `EXPO_PREVIEW_RUNNER_URL` to the public HTTPS origin. Restart AppForge after changing these values. Keep the token secret, restrict access to the runner API, and retain the container resource limits. `GET /health` is unauthenticated and returns only a health indicator. All project routes require the bearer token.

The runner allows only AppForge's generated file paths and the Expo/React Native dependency versions in `lib/generated-app-files.ts`. It does not run project install scripts. Expo Go loads the generated bundle through Expo's public tunnel, so generated app code is sent through that service to the device. By default the runner accepts two active previews and stops previews after 30 minutes without status checks or file updates. Run one persistent runner instance; horizontal scaling requires shared session/process management. Increase capacity only after sizing the host for Metro and tunnel processes.

## Local validation

Run `npm test` in this directory to validate file/path and package-manifest restrictions. The service requires `APPFORGE_PREVIEW_TOKEN` to start.
