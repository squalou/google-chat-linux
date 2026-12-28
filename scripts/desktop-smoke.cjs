// Run with node scripts/desktop-smoke.cjs in a graphical session or under Xvfb.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

if (!process.versions.electron) {
    const { spawnSync } = require("node:child_process");
    for (const enabled of [true, false]) {
        const profile = fs.mkdtempSync(path.join(os.tmpdir(), "gchat-desktop-"));
        const env = { ...process.env, XDG_CONFIG_HOME: profile, XDG_CACHE_HOME: profile };
        delete env.ELECTRON_RUN_AS_NODE;
        delete env.ELECTRON_DISABLE_SANDBOX;
        const result = spawnSync(require("electron"), [__filename, profile, String(enabled)], {
            env, stdio: "inherit", timeout: 30000
        });
        fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5 });
        if (result.status !== 0) process.exit(1);
    }
    process.exit(0);
}

const { app, BrowserWindow, globalShortcut, session } = require("electron");
const profile = process.argv[2];
const enabled = process.argv[3] === "true";
app.setPath("appData", profile);
app.setPath("userData", profile);
app.commandLine.appendSwitch("disable-gpu");
app.commandLine.appendSwitch("host-resolver-rules", "MAP * ~NOTFOUND");
fs.writeFileSync(path.join(profile, "google-hangouts-chat-linux.json"), JSON.stringify({
    enableKeyboardShortcuts: enabled, startHidden: false, useTray: true, languages: []
}));

// Use the source tree's icons when running without an installed bundle.
const paths = require("../src/paths");
for (const name of ["normal", "offline"]) {
    paths[name] = () => path.resolve(__dirname, "../assets/icon/default", name + "-64.png");
}
const trayManager = require("../src/tray");
const createTray = trayManager.initializeTray;
let tray;
trayManager.initializeTray = (win) => (tray = createTray(win));

app.once("ready", () => {
    session.defaultSession.protocol.handle("https", () => new Response(
        "<!doctype html><title>Fixture</title><input id='message'>",
        { headers: { "Content-Type": "text/html" } }
    ));
});
require(".."); // Run the same package entry point as electron .

async function waitFor(condition) {
    for (let i = 0; i < 250; i++) {
        if (await condition()) return;
        await new Promise((resolve) => setTimeout(resolve, 20));
    }
    throw new Error("Timed out waiting for " + condition);
}

app.whenReady().then(async () => {
    const [win] = BrowserWindow.getAllWindows();
    const wc = win.webContents;
    await waitFor(() => wc.getTitle() === "Fixture" && win.isVisible());
    win.focus();
    await waitFor(() => win.isFocused());
    app.emit("activate");
    app.emit("activate");
    assert.equal(BrowserWindow.getAllWindows().length, 1);
    assert.equal(wc.listenerCount("before-input-event"), Number(enabled));
    assert.equal(globalShortcut.isRegistered("Alt+Left"), false);
    assert.equal(globalShortcut.isRegistered("Alt+Right"), false);

    function press(keyCode, ...modifiers) {
        for (const type of ["keyDown", "keyUp"]) wc.sendInputEvent({ type, keyCode, modifiers });
    }
    // Chromium can discard input while a newly shown window is still activating.
    await wc.executeJavaScript("document.querySelector('input').focus(); window.addEventListener('keydown', () => window.readyForKeys = true)");
    await waitFor(() => {
        press("Shift");
        return wc.executeJavaScript("window.readyForKeys");
    });
    for (const keyCode of ["a", "+", "-", "="]) {
        for (const type of ["keyDown", "char", "keyUp"]) wc.sendInputEvent({ type, keyCode });
    }
    press("Left");
    await waitFor(() => wc.executeJavaScript("document.activeElement.selectionStart === 3 && document.activeElement.value === 'a+-='"));
    assert.equal(wc.getZoomFactor(), 1);

    const first = wc.getURL();
    const second = "https://mail.google.com/chat/fixture";
    await wc.loadURL(second);
    press("Left", "alt");
    if (enabled) {
        await waitFor(() => wc.getURL() === first && !wc.isLoading());
        press("Right", "alt");
        await waitFor(() => wc.getURL() === second && !wc.isLoading());
    }
    const ctrl = process.platform === "darwin" ? "meta" : "control";
    const zoom = () => Math.round(wc.getZoomFactor() * 100);
    press("=", ctrl, "shift");
    assert.equal(zoom(), enabled ? 110 : 100);
    press("numadd", ctrl);
    assert.equal(zoom(), enabled ? 120 : 100);
    press("numsub", ctrl);
    press("-", ctrl);
    assert.equal(zoom(), 100);
    assert.equal(wc.getURL(), second);

    const other = new BrowserWindow({ show: true });
    await other.loadURL("data:text/html,<title>Other window</title>");
    await waitFor(() => other.isFocused() && !win.isFocused());
    other.webContents.sendInputEvent({ type: "keyDown", keyCode: "Left", modifiers: ["alt"] });
    press("=", ctrl);
    assert.equal(zoom(), 100);
    assert.equal(wc.getURL(), second);
    other.destroy();
    win.focus();
    await waitFor(() => win.isFocused());
    tray.emit("click");
    await waitFor(() => !win.isVisible());
    tray.emit("click");
    await waitFor(() => win.isVisible());
    const destroyed = new Promise((resolve) => wc.once("destroyed", resolve));
    win.destroy();
    await destroyed;
    assert.equal(tray.isDestroyed(), true);
    assert.equal(wc.listenerCount("before-input-event"), 0);
    console.log(`PASS Electron ${process.versions.electron} desktop, shortcuts enabled=${enabled}`);
    app.quit();
}).catch((error) => { console.error(error); app.exit(1); });
