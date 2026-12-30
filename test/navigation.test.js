const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const childProcess = require("node:child_process");
const { initializeNavigation } = require("../src/navigation");

const chat = "https://mail.google.com/chat/u/0#room/one";
const meet = "https://meet.google.com/abc-defg-hij?label=a%26b&x=2#join";
const frame = (url) => ({ url, origin: new URL(url).origin });

const fixture = () => {
    const calls = [];
    const settings = { inside: false, xdg: false };
    const contents = Object.assign(new EventEmitter(), {
        ipc: new EventEmitter(), mainFrame: frame(chat), isDestroyed: () => false,
        downloadURL: (url) => calls.push(["download", url]),
        setWindowOpenHandler(handler) { this.popup = (url) => handler({ url }).action; }
    });
    const window = { webContents: contents, loadURL: async (url) => calls.push(["load", url]) };
    initializeNavigation(window, {
        providers: "idp.example.test", openInside: () => settings.inside, useXdgOpen: () => settings.xdg,
        showChat: () => calls.push(["show"]), shell: { openExternal: async (url) => calls.push(["external", url]) }
    });
    const navigate = (url, name = "will-navigate", options = {}) => {
        let allowed = true;
        contents.emit(name, { url, isMainFrame: true, preventDefault: () => { allowed = false; }, ...options });
        return allowed;
    };
    const ipc = (href, event) => contents.ipc.emit("open-link",
        { sender: contents, senderFrame: contents.mainFrame, ...event }, href);
    return { contents, calls, settings, navigate, ipc };
};

test("only the current Chat main frame of the app can use open-link", () => {
    const { contents, calls, ipc } = fixture();
    ipc(meet, { sender: {} });
    ipc(meet, { senderFrame: frame(chat) });
    ipc(meet, { senderFrame: null });
    for (const invalid of [
        frame("https://mail.google.com/mail"), frame("https://idp.example.test/"),
        frame("https://chat.google.com.example.test/"), { ...frame(chat), origin: "null" },
        { ...frame(chat), detached: true }
    ]) {
        contents.mainFrame = invalid;
        ipc(meet);
    }
    assert.deepEqual(calls, []);
    contents.mainFrame = frame(chat);
    ipc("https://www.google.com/url?q=" + encodeURIComponent(meet));
    contents.isDestroyed = () => true;
    ipc(meet);
    assert.deepEqual(calls, [["external", meet]]);
});

test("disallowed schemes never open a window or an external handler, even in internal mode", () => {
    const { contents, calls, settings, navigate, ipc } = fixture();
    for (const inside of [true, false]) {
        settings.inside = inside;
        for (const url of ["about:blank", "data:text/plain,test", "file:///example", "https://www.google.com/url?q=invalid"]) {
            assert.equal(contents.popup(url), "deny");
            assert.equal(navigate(url), false);
            ipc(url);
        }
    }
    assert.deepEqual(calls, []);
});

test("keeps Google and provider form submissions intact and checks server redirects separately", () => {
    const { contents, calls, settings, navigate } = fixture();
    contents.mainFrame = frame("https://idp.example.test/signin");
    for (const url of ["https://accounts.google.com/signin", "https://idp.example.test/mfa",
        "https://www.google.com/a/example.test/acs", chat]) {
        assert.ok(navigate(url));
        assert.ok(navigate(url, "will-redirect"));
    }
    assert.equal(navigate(meet, "will-redirect"), false);
    assert.ok(navigate(meet, "will-redirect", { isMainFrame: false }));
    settings.inside = true;
    assert.ok(navigate(meet, "will-redirect"));
    assert.equal(navigate("file:///example", "will-redirect"), false);
    assert.deepEqual(calls, []);
});

test("Meet follows the current browser preference and Chat popups reuse the main window", () => {
    const { calls, contents, navigate, settings } = fixture();
    assert.equal(navigate(meet, "will-navigate", { initiator: frame("https://other.example.test/") }), false);
    assert.equal(navigate(meet), false);
    assert.equal(contents.popup(chat), "deny");
    assert.equal(contents.popup("https://idp.example.test/signin"), "allow");
    settings.inside = true;
    assert.ok(navigate(meet));
    assert.equal(contents.popup(meet), "allow");
    assert.deepEqual(calls, [["external", meet], ["show"], ["load", chat]]);
});

test("attachment handling precedes Chat popup routing and preserves signed data", () => {
    const { calls, contents, navigate, settings } = fixture();
    const url = "https://chat.google.com/u/0/get_attachment_url?id=a%2Bb&url_type=DOWNLOAD_URL";
    assert.equal(contents.popup("https://www.google.com/url?url=" + encodeURIComponent(url)), "deny");
    settings.inside = true;
    assert.equal(navigate(url), false);
    assert.deepEqual(calls, [["download", url], ["download", url]]);
});

test("xdg-open receives a single argument with shell processing off", { skip: process.platform !== "linux" }, (t) => {
    const { settings, calls, contents } = fixture();
    settings.xdg = true;
    const run = t.mock.method(childProcess, "execFile", () => {});
    const url = "https://example.test/a%20b?x=one&y=$two;three#here";
    assert.equal(contents.popup(url), "deny");
    assert.deepEqual(calls, []);
    assert.equal(run.mock.callCount(), 1);
    assert.deepEqual(run.mock.calls[0].arguments.slice(0, 3), ["xdg-open", [url], { shell: false }]);
});

test("wrapped Chat links navigate directly and raw sign-in requests keep their original method", () => {
    const { calls, navigate } = fixture();
    assert.equal(navigate("https://www.google.com/url?q=" + encodeURIComponent(chat)), false);
    assert.ok(navigate(chat));
    assert.ok(navigate("https://accounts.google.com/ServiceLogin"));
    assert.deepEqual(calls, [["load", chat]]);
});

test("allowed popup windows inherit navigation checks without gaining main window privileges", () => {
    const { contents, calls, settings } = fixture();
    const child = Object.assign(new EventEmitter(), {
        setWindowOpenHandler(handler) { this.open = handler; }
    });
    contents.emit("did-create-window", { webContents: child });
    assert.equal(child.open({ url: meet }).action, "deny");
    assert.equal(child.open({ url: "https://idp.example.test/mfa" }).action, "allow");
    settings.inside = true;
    assert.equal(child.open({ url: "about:blank" }).action, "deny");
    assert.deepEqual(calls, []);
});
