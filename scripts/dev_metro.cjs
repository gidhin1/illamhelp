// Use Expo's installed Metro and the app's metro.config.js. Expo's --localhost
// changes its advertised URL but still opens the listener on all interfaces.
// Both paired modes use the app's local defaults, including after a staging run.
process.env.EXPO_NO_DOTENV = "1";
for (const key of Object.keys(process.env)) {
  if (key.startsWith("EXPO_PUBLIC_")) delete process.env[key];
}

// Native debug clients probe this endpoint before requesting a bundle.
function status(request, response, next) {
  if (request.url === "/status") return response.end("packager-status:running");
  next();
}

async function start() {
  const expo = require.resolve("expo", { paths: [process.cwd()] });
  const cli = require.resolve("@expo/cli", { paths: [expo] });
  const metro = require(require.resolve("metro", { paths: [cli] }));
  const { WebSocketServer } = require(require.resolve("ws", { paths: [cli] }));
  // Native clients retry rejected upgrades indefinitely. Keep these sockets open
  // without relaying commands or inspector traffic. Metro still handles /hot.
  const nativeSockets = new WebSocketServer({
    noServer: true,
    clientTracking: false,
    maxPayload: 64 * 1024,
  });
  nativeSockets.on("connection", socket => {
    socket.on("error", () => socket.terminate());
  });
  // One worker runs in the Metro process, avoiding a second copy of the JS heap.
  const config = await metro.loadConfig({ cwd: process.cwd(), maxWorkers: 1, port: 8081 });
  await metro.runServer(config, {
    host: "127.0.0.1",
    unstable_extraMiddleware: [status],
    websocketEndpoints: { "/message": nativeSockets, "/inspector/device": nativeSockets },
  });
  console.log("Metro is ready on 127.0.0.1:8081. Open IllamHelp in both simulators.");
}

start().catch(error => {
  console.error(error.message);
  process.exit(1);
});
