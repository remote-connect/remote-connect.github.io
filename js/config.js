// Where the connection broker (Cloudflare Worker) lives.
// The Worker serves this site too, so there it's the same address; anywhere else (GitHub Pages)
// the site talks to the Worker directly. Connections are end-to-end authenticated with your key,
// so the broker never needs to be trusted.
const WORKER = "https://remoteconnect.remoteconnect-cloud.workers.dev";

const sameOrigin = location.hostname === "localhost" || location.hostname === "127.0.0.1" ||
  location.hostname.endsWith(".workers.dev") || /^\d+\.\d+\.\d+\.\d+$/.test(location.hostname);

export const BROKER = sameOrigin ? location.origin : WORKER;
