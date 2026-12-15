# PI Coffee Desktop Runner · Windows companion

This is the device half of the **Codex** desktop plugin. It is published with
the Coffee packages, but is not a Pi extension. It does not require Pi, a
second model account, OpenSSH, WSL, or an inbound port on the desktop.

Use 0.1.1 with protocol v2. If you used the 0.1.0 preview, stop it, forget
the earlier pairing on both ends, install in a new directory and pair again.

## Pair a computer

1. Use Windows 11 x64 with a logged-in, unlocked desktop and Node ≥22.19.
   In this directory run `npm ci`, or verify the supplied SHA-256 and run
   `npm install --global ./pi-coffee-desktop-runner-0.1.1.tgz`.
   [Configure the matching Server plugin](https://github.com/awangs1986/pi-coffee-server/blob/main/docs/spec/desktop-runner.md)
   on the Linux host. Keep this workflow on a trusted private network.
2. From PI Coffee's top-left menu choose **桌面设备 → 生成配对码**.
   Run `node device.mjs pair` (installed command: `coffee-desktop pair`).
   Type the displayed WSS address, certificate fingerprint and single-use
   code at the prompts. Never paste them into a model prompt. Check the
   fingerprint against the Host operator's trusted copy.
3. Run `node device.mjs` or `coffee-desktop`. In the visible picker, select
   the application's main window. Leave input unchecked to share read-only.
   Keep the picker and console open. The title of the selected window is
   shared with your account. No other windows are listed to the model.
4. In an idle Codex conversation enter `/desktop`, refresh devices and choose
   the window. To perform actions, both the picker and Web must allow them.
   Ask Codex to inspect the shared window. Use a disposable project copy
   for the first write. Keep the PI Coffee tab visible during control.
5. Stop from the Web badge, use Ctrl+Alt+F9 on Windows, or close the picker.
   Use **解除配对** in Web to revoke the device and `coffee-desktop forget`
   on the computer to remove its local key before re-pairing. Closing Web
   alone does not log you out of the paired device.

## Scope and limitations

- The picker and the driver are fixed local Windows PowerShell scripts, run
  as your normal desktop user. Managed script restrictions and lock screens
  are respected. No automatically installed background service.
- The assistant reads standard Windows UI Automation controls in one visible,
  non-minimized window. Custom canvases, nested windows and independently
  elevated programs may not expose controls. Some WinForms controls report
  only a generic pane. The companion can then use [Microsoft Active
  Accessibility](https://learn.microsoft.com/en-us/windows/win32/winauto/edit-control)
  for native child controls. Password controls are excluded from semantic
  reads. Custom apps, images and OCR may still contain private text.
  The desktop protocol does not support global
  input, arbitrary scripts, file access, or arbitrary shell commands through
  this connection. A selected app may itself perform sensitive actions;
  choose a safe window and use a test copy. Content in screenshots is visible
  to the authorized conversation. The assistant never captures the monitor.
- Optional: set `COFFEE_DESKTOP_V4` to the absolute path of the locally
  installed Computer Use Pro v4 `computer-use/server.ts` with Bun and its
  WGC sidecar installed. It supplies observation-only window images or
  text-only OCR on request. It never supplies click coordinates. Unsupported
  images leave semantic controls available when the same window is still valid.
- Desktop calls use at most 12 steps per batch. Prefer stable, unique controls
  over pointer clicks. Wait for a specific application state. A delivered
  input is not proof of success; never blindly repeat an unknown result.
- A view lists up to 60 controls with a byte budget. Use its `nextOffset`
  to continue reading. `set`, `select`, `expand` and `scroll` require local
  readback. After `invoke` or `click`, wait for a state that was absent before
  the input. Without that proof the device will not perform a second input.
  Application-side effects already submitted cannot be undone by Stop.
- Reports omit images unless requested. Control grants expire if the browser
  stops renewing. Device keys and bounded receipt digests stay in the current
  Windows profile. Each batch records a durable reservation and a final
  outcome. A crash in between leaves an unknown effect and prevents replay.
  Stop acknowledges cancellation after the pending call and image transfer
  have exited. If a blocked Windows worker exits, share the window again.
- Run `npm run check` for the device fixture suite. In an interactive
  Windows test session run `node test/windows-smoke.mjs` against a transient
  fixture, not a production document.
