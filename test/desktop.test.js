const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const fs = require("node:fs");
const vm = require("node:vm");

function load(name, mocks, platform = "linux") {
    const module = { exports: {} };
    const source = fs.readFileSync(require.resolve("../src/" + name), "utf8");
    vm.runInNewContext(source, {
        module, process: { platform, env: {} }, console: { log() {} },
        require: (id) => mocks[id] ?? require(id)
    }, { filename: name + ".js" });
    return module.exports;
}

function fixture() {
    const calls = [];
    const contents = Object.assign(new EventEmitter(), {
        isDestroyed: () => false, isFocused: () => true,
        navigationHistory: {
            canGoBack: () => true, canGoForward: () => true,
            goBack: () => calls.push("back"), goForward: () => calls.push("forward")
        },
        zoom: 1,
        getZoomFactor() { return this.zoom; },
        setZoomFactor(value) { calls.push(value); this.zoom = value; }
    });
    const win = Object.assign(new EventEmitter(), {
        webContents: contents, isDestroyed: () => false, isFocused: () => true,
        isVisible: () => true, isMinimized: () => false,
        show: () => calls.push("show"), hide: () => calls.push("hide")
    });
    function press(key, options) {
        let prevented = 0;
        contents.emit("before-input-event", { preventDefault() { prevented++; } },
            { type: "keyDown", key, ...options });
        return prevented;
    }
    return { win, contents, calls, press };
}

test("local Alt+arrows use only the focused Chat window's available history", () => {
    const { registerKeyboardShortcuts } = load("keyboard", { electron: {} });
    const { win, contents, calls, press } = fixture();
    registerKeyboardShortcuts(win);
    registerKeyboardShortcuts(win);
    assert.equal(contents.listenerCount("before-input-event"), 1);
    assert.equal(press("ArrowLeft", { alt: true }), 1);
    assert.equal(press("ArrowRight", { alt: true }), 1);
    contents.navigationHistory.canGoBack = contents.navigationHistory.canGoForward = () => false;
    assert.equal(press("ArrowLeft", { alt: true }), 0);
    assert.equal(press("ArrowRight", { alt: true }), 0);
    win.isFocused = () => false;
    assert.equal(press("+", { control: true }), 0);
    win.isFocused = () => true;
    contents.isFocused = () => false;
    assert.equal(press("-", { control: true }), 0);
    assert.deepEqual(calls, ["back", "forward"]);
});

test("typing, editing, IME composition, repeats, key releases and extra modifiers pass through", () => {
    const { win, calls, press } = fixture();
    load("keyboard", { electron: {} }).registerKeyboardShortcuts(win);
    for (const options of [{ isAutoRepeat: true }, { isComposing: true }, { type: "keyUp" }, { type: "char" }]) {
        assert.equal(press("ArrowLeft", { alt: true, ...options }), 0);
        assert.equal(press("+", { control: true, ...options }), 0);
    }
    for (const options of [{ control: true }, { shift: true }, { meta: true }]) {
        assert.equal(press("ArrowRight", { alt: true, ...options }), 0);
    }
    for (const key of ["+", "-", "=", "ArrowLeft", "ArrowRight"]) assert.equal(press(key), 0);
    assert.equal(press("ArrowLeft", { control: true }), 0);
    assert.equal(press("=", { control: true, alt: true }), 0);
    assert.equal(press("-", { control: true, meta: true }), 0);
    assert.equal(press("ß", { control: true, code: "Minus" }), 0);
    assert.equal(press("_", { control: true, shift: true, code: "Minus" }), 0);
    assert.deepEqual(calls, []);
});

test("zoom follows the layout and keypad and clamps without drift or redundant writes", () => {
    const { win, contents, calls, press } = fixture();
    load("keyboard", { electron: {} }).registerKeyboardShortcuts(win);
    const ctrl = { control: true };
    assert.equal(press("+", { ...ctrl, code: "BracketRight" }), 1);
    assert.equal(press("-", { ...ctrl, code: "Slash" }), 1);
    assert.equal(press("=", ctrl), 1);
    assert.equal(press("+", { ...ctrl, shift: true, code: "Equal" }), 1);
    assert.equal(press("Unidentified", { ...ctrl, code: "NumpadAdd" }), 1);
    assert.equal(press("", { ...ctrl, code: "NumpadSubtract" }), 1);
    assert.deepEqual(calls, [1.1, 1, 1.1, 1.2, 1.3, 1.2]);
    contents.zoom = 2.95;
    calls.length = 0;
    for (let i = 0; i < 40; i++) press("+", ctrl);
    assert.deepEqual(calls, [3]);
    for (let i = 0; i < 40; i++) press("-", ctrl);
    assert.equal(contents.zoom, 0.5);
    assert.equal(calls.length, 26);
    for (let i = 0; i < 5; i++) press("+", ctrl);
    assert.equal(contents.zoom, 1);
});

test("macOS zoom still uses Command", () => {
    const { win, calls, press } = fixture();
    load("keyboard", { electron: {} }, "darwin").registerKeyboardShortcuts(win);
    assert.equal(press("=", { control: true }), 0);
    assert.equal(press("+", { meta: true }), 1);
    assert.equal(press("-", { meta: true }), 1);
    assert.deepEqual(calls, [1.1, 1]);
});

test("teardown removes only Chat's own binding and a fresh window can register", () => {
    const { registerKeyboardShortcuts } = load("keyboard", { electron: {} });
    const { win, contents } = fixture();
    const unrelated = () => {};
    contents.on("before-input-event", unrelated);
    registerKeyboardShortcuts(win);
    contents.isDestroyed = () => true;
    contents.emit("destroyed");
    registerKeyboardShortcuts(win);
    assert.deepEqual(contents.listeners("before-input-event"), [unrelated]);
    const replacement = fixture();
    registerKeyboardShortcuts(replacement.win);
    assert.equal(replacement.press("ArrowRight", { alt: true }), 1);
    assert.deepEqual(replacement.calls, ["forward"]);
});

test("ready and repeated activate respect the shortcut and tray settings", () => {
    for (const enabled of [false, true]) {
        const { win, contents } = fixture();
        const app = new EventEmitter();
        let trays = 0;
        let menus = 0;
        load("index", {
            electron: { app }, "./../package.json": { version: "test" },
            "./window": { initializeWindow: () => win, getEnableKeyboardShortcuts: () => enabled },
            "./configs": { loadConfigs: () => ({ useTray: enabled }) },
            "./tray": { initializeTray() { trays++; } },
            "./contextmenu": { initializeContextMenu() { menus++; } },
            "./keyboard": load("keyboard", { electron: {} })
        });
        app.emit("ready");
        app.emit("activate");
        app.emit("activate");
        assert.equal(contents.listenerCount("before-input-event"), Number(enabled));
        assert.equal(trays, Number(enabled));
        assert.equal(menus, 1);
    }
});

test("tray menu rebuilds keep one click action and preserve Show/Hide behavior", () => {
    const { win, calls } = fixture();
    let auth = false;
    class Tray extends EventEmitter {
        setContextMenu(menu) { this.menu = menu; }
        setToolTip() {}
        setTitle() {}
        destroy() { calls.push("destroy"); }
    }
    const { initializeTray } = load("tray", {
        electron: { Tray, Menu: { buildFromTemplate: (items) => items }, ipcMain: new EventEmitter() },
        "./paths": { offline: () => "offline" },
        "./window": { getThirdPartyAuthLoginMode: () => auth, onToggleThirdPartyAuthLoginMode() { auth = !auth; } },
        "./faviconState": {}, "./notificationPolicy": {}
    });
    const tray = initializeTray(win);
    for (let i = 0; i < 5; i++) tray.menu.find((item) => item.label?.includes("auth")).click();
    assert.ok(tray.menu.some((item) => item.label?.startsWith("Regular mode")));
    assert.equal(tray.listenerCount("click"), 1);
    tray.emit("click");
    win.isFocused = () => false;
    tray.emit("click");
    tray.menu.find((item) => item.label === "Show/Hide").click();
    win.isFocused = () => true;
    win.isMinimized = () => true;
    tray.emit("click");
    win.isMinimized = () => false;
    win.isVisible = () => false;
    tray.emit("click");
    win.emit("closed");
    assert.equal(tray.listenerCount("click"), 0);
    assert.deepEqual(calls, ["hide", "show", "hide", "show", "show", "destroy"]);
});
