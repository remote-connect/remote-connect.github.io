<p align="center">
  <img src="icon.svg" width="96" height="96" alt="RemoteConnect logo">
</p>

<h1 align="center">RemoteConnect</h1>

<p align="center">
  Use your phone as a remote control for your Windows 10/11 PC, from anywhere in the world.
</p>

<p align="center">
  <a href="https://github.com/remote-connect/remote-connect.github.io/releases/latest"><b>Download for Windows</b></a>
  &nbsp;·&nbsp;
  <a href="https://remote-connect.github.io/"><b>Open on your phone</b></a>
</p>

---

RemoteConnect is a free project built around one simple idea: your phone becomes the screen, mouse and keyboard of your PC. There's no app to install on the phone, no account to create and no port forwarding. You install it once on the PC, type an 8-character key on your phone, and you're in.

## Get started

1. **On the PC:** download [RemoteConnect-Setup.exe](https://github.com/remote-connect/remote-connect.github.io/releases/latest/download/RemoteConnect-Setup.exe) and run it. Windows asks for administrator permission once. When it finishes it shows your key, which looks like `AB3D-7KQ9`.
2. **On the phone:** open **[remote-connect.github.io](https://remote-connect.github.io/)** in Safari or Chrome and enter the key.
3. Save the page as a bookmark or home-screen icon. The page shows you how on iPhone, Android and desktop.

Your key is always available from the RemoteConnect icon next to the clock.

## Features

**Control**
- See the screen live and control the mouse and keyboard, with sound.
- Hardware H.264 video at up to 60 fps with low latency.
- Two input modes: *touchpad* (drag to move the pointer) and *touch* (tap where you want to click).
- Pinch to zoom; triple-tap anywhere to see the whole screen again.
- Full on-screen keyboard. Tap a modifier (Ctrl, Alt, Shift, Win) to hold it for the next key, or double-tap it to lock it.
- Shortcuts panel with presets plus your own key combinations.

**Always reachable**
- Starts with Windows, before anyone signs in.
- Works on the lock screen, the sign-in screen, Ctrl+Alt+Del and UAC prompts.
- Restarts itself if anything crashes, with a backup watchdog.
- Keeps the PC from going to sleep while it's installed.

**Useful extras**
- Clipboard sync in both directions.
- File transfer in both directions.
- Warning when someone uses the PC's own mouse or keyboard, with *Lock*, *Block input* and *Shut down* buttons. *Ignore* silences it for 10 minutes.
- Automatic updates. Once a day the PC checks this repository for a new release. It installs the release quietly, but only when no phone has been connected for 10 minutes. You can turn this off or check manually from the tray icon.

## How it works

```
 phone browser  ──  remote-connect.github.io  (this repository, static website)
       │
       │  1. both sides meet at a small Cloudflare Worker, which only introduces them
       │
       ▼
 encrypted WebRTC connection  ──  video, sound, input, clipboard, files
       │
       ▼
 your PC  ──  RemoteConnect service (runs as SYSTEM, starts at boot)
              └─ agent in the active session: screen capture, encoding, input
```

- The website is plain HTML and JavaScript, hosted on GitHub Pages from this repository.
- Your key never leaves your devices. The phone and the PC each derive a room name and an authentication key from it. Every connection message is signed with that key, so the Worker can't read or forge them.
- Once connected, everything travels over an encrypted WebRTC connection between your phone and your PC.
- **Relay mode.** On mobile data both sides are often behind the provider's shared addresses (carrier-grade NAT), and no direct route exists. After 5 seconds without one, the session continues through the same Worker instead. Every message is sealed with AES-256-GCM under a key from your login, so the Worker forwards bytes it can't read or change. The phone's browser decodes the picture itself, and the PC only sends a new frame once the previous ones have arrived, so a slow link lowers the frame rate instead of adding delay.
- Screen capture uses Windows Desktop Duplication, and video is encoded on the graphics card.

## Keeping it safe

- **The key is the password.** Anyone who has it can control your PC. To make a new key, open the tray icon and click **New key…**. The old key stops working immediately.
- The settings folder (`C:\ProgramData\RemoteConnect`) is readable only by Windows and administrators.
- You can end a session from the PC at any time with **Disconnect phone** in the tray window.

## Requirements

- **PC:** Windows 10 or 11, 64-bit.
- **Phone:** any recent iPhone or Android phone with Safari or Chrome. A tablet or another computer works too. Relay mode (mobile data without a direct route) needs iOS 16.4+ or Chrome 94+.

## Uninstall

Go to **Settings → Apps → RemoteConnect → Uninstall**. Your key is kept unless you choose to remove it, so reinstalling later works with the same key.

## Troubleshooting

| Problem | What to do |
| --- | --- |
| The phone says the PC is offline | Make sure the PC is on and connected to the internet. The tray icon is blue when the PC is online. |
| On mobile data it takes ~5 seconds to connect | That's relay mode starting: no direct route exists on that network. It then works normally. |
| The picture freezes but the mouse moves | Update to 1.0.1 or newer. The page now asks for a fresh frame automatically. |
| You forgot the key | Click the RemoteConnect icon next to the clock. |
| The icon next to the clock is missing | Open **RemoteConnect** from the Start menu. |

## Releases

See [Releases](https://github.com/remote-connect/remote-connect.github.io/releases) for the changelog. Each release lists the SHA-256 of the installer, and the automatic updater checks it before installing.
