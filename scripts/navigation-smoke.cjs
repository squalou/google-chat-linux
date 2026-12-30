// Preload the fixture in the Electron main process before the package starts.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const childProcess = require("node:child_process");

if (!process.versions.electron) {
    const profile = fs.mkdtempSync(path.join(os.tmpdir(), "gchat-navigation-"));
    const env = {
        ...process.env, XDG_CONFIG_HOME: profile, GCHAT_TEST_PROFILE: profile,
        NO_REDIRECT_URL: "idp.example.test, https://mfa.example.test/signin",
        NODE_OPTIONS: "--require=" + JSON.stringify(__filename)
    };
    delete env.ELECTRON_RUN_AS_NODE;
    delete env.ELECTRON_DISABLE_SANDBOX;
    const result = childProcess.spawnSync(require("electron"),
        [".", "gchat://mail.google.com/chat/u/0#room/first", "--user-data-dir=" + profile,
            "--disable-gpu", "--disable-background-networking", "--no-proxy-server", "--host-resolver-rules=MAP * ~NOTFOUND"],
        { cwd: path.join(__dirname, ".."), env, stdio: "inherit", timeout: 35000 });
    fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5 });
    process.exit(result.status ?? 1);
}

// Electron's built-in modules become available on the first tick.
if (process.type === "browser") process.nextTick(installFixtures);

function installFixtures() {
    const { app, BrowserWindow, Menu, session, shell } = require("electron");
    const profile = process.env.GCHAT_TEST_PROFILE;
    delete process.env.NODE_OPTIONS;
    app.setPath("userData", profile);
    app.setPath("appData", profile);
    fs.writeFileSync(path.join(profile, "google-hangouts-chat-linux.json"), JSON.stringify({
        bounds: { width: 900, height: 600 }, useTray: false, enableKeyboardShortcuts: false,
        startHidden: true, openUrlInside: false, useXdgOpen: false
    }));

    const opened = [], executed = [], downloads = [], requests = [];
    shell.openExternal = async (url) => { opened.push(url); };
    childProcess.execFile = (file, args, options, done) => {
        executed.push({ file, args, options });
        done(null);
    };
    const fixture = path.join(profile, "link-fixture.js");
    fs.writeFileSync(fixture, `
        const { ipcRenderer } = require("electron");
        window.addEventListener("message", ({ data }) => {
            if (typeof data?.testLink !== "string") return;
            ipcRenderer.send("open-link", data.testLink);
            ipcRenderer.send("fixture-done");
        });
    `);

    const attachment = "https://chat.google.com/u/0/get_attachment_url?id=1&url_type=DOWNLOAD_URL";
    const savePath = path.join(profile, "fixture.txt");
    const idp = "https://idp.example.test/start";
    const mfa = "https://mfa.example.test/signin/step";
    const acs = "https://www.google.com/a/example.test/acs";
    app.on("ready", () => {
        const ses = session.defaultSession;
        ses.registerPreloadScript({ type: "frame", filePath: fixture });
        ses.on("will-download", (_event, item) => {
            const url = item.getURL();
            item.setSavePath(savePath);
            item.once("done", (_event, state) => downloads.push({ url, state }));
        });
        const handle = async (request) => {
            requests.push({ url: request.url, method: request.method, body: await request.text() });
            if (request.url === idp) return Response.redirect(mfa);
            if (request.url === attachment) {
                return new Response("fixture", { headers: { "Content-Disposition": "attachment; filename=fixture.txt" } });
            }
            return new Response("<!doctype html><title>Navigation fixture</title><body></body>",
                { headers: { "Content-Type": "text/html" } });
        };
        ses.protocol.handle("https", handle);
        ses.protocol.handle("http", handle);
    });

    const waitFor = async (description, predicate) => {
        for (let i = 0; i < 250; i++) {
            if (predicate()) return;
            await new Promise((resolve) => setTimeout(resolve, 20));
        }
        throw new Error("Timed out waiting for " + description);
    };

    const check = async () => {
        const [window] = BrowserWindow.getAllWindows();
        const contents = window.webContents;
        const execute = (code) => contents.executeJavaScript(code);
        const loaded = (url) => waitFor(url, () => !contents.isLoading() && contents.getURL() === url);
        const click = (url, target = "_self") => execute(`{
            const a = document.createElement('a');
            a.href = ${JSON.stringify(url)}; a.target = ${JSON.stringify(target)}; a.click();
        }`);
        const sendLink = async (url, frame = "window") => {
            const done = new Promise((resolve) => contents.ipc.once("fixture-done", resolve));
            await execute(`${frame}.postMessage({ testLink: ${JSON.stringify(url)} }, "*")`);
            await done;
        };

        const first = "https://mail.google.com/chat/u/0#room/first";
        await loaded(first);
        const prefs = contents.getLastWebPreferences();
        assert.ok(prefs.sandbox && prefs.contextIsolation && !prefs.nodeIntegration);
        await execute(`new Promise(resolve => {
            const f = document.createElement("iframe"); f.onload = () => resolve(true);
            f.src = "https://chat.google.com/iframe"; document.body.append(f);
        })`);
        const meet = "https://meet.google.com/abc-defg-hij?x=a%26b&uct=keep#join";
        await sendLink(meet, "frames[0]");
        await sendLink("file:///invalid");
        assert.deepEqual(opened, []);
        await sendLink(meet);
        await click("https://www.google.com/url?q=" + encodeURIComponent(meet) + "&source=chat");
        await waitFor("Meet", () => opened.length === 2);
        assert.deepEqual(opened, [meet, meet]);

        await click(attachment, "_blank");
        await waitFor("attachment", () => downloads.length === 1);
        assert.deepEqual(downloads, [{ url: attachment, state: "completed" }]);
        assert.equal(fs.readFileSync(savePath, "utf8"), "fixture");
        assert.equal(BrowserWindow.getAllWindows().length, 1);
        assert.equal(contents.getURL(), first);

        await click("https://chat.google.com/room/next", "_blank");
        await loaded("https://chat.google.com/room/next");
        const wrappedChat = "https://mail.google.com/chat/u/0#room/wrapped";
        await click("https://www.google.com/url?q=" + encodeURIComponent(wrappedChat));
        await loaded(wrappedChat);

        await click(idp, "_blank");
        const popup = () => BrowserWindow.getAllWindows().find((win) => win !== window);
        await waitFor("provider popup", () => popup()?.webContents.getURL() === mfa);
        const childPrefs = popup().webContents.getLastWebPreferences();
        assert.ok(childPrefs.sandbox && childPrefs.contextIsolation && !childPrefs.nodeIntegration);
        popup().destroy();
        assert.equal(contents.getURL(), wrappedChat);

        await click("https://accounts.google.com/ServiceLogin");
        await loaded("https://accounts.google.com/ServiceLogin");
        await click(idp);
        await loaded(mfa);
        await sendLink(meet);
        await execute(`{
            const form = document.createElement("form");
            form.method = "POST"; form.action = "${acs}";
            form.innerHTML = '<input name="fixture" value="preserved">';
            document.body.append(form); form.submit();
        }`);
        await loaded(acs);
        assert.deepEqual(requests.find((r) => r.url === acs), { url: acs, method: "POST", body: "fixture=preserved" });
        await click(first);
        await loaded(first);
        app.emit("second-instance", {}, ["gchat://untrusted.example.test/"]);
        assert.equal(contents.getURL(), first);
        app.emit("second-instance", {}, ["gchat://chat.google.com/room/final?x=a%26b#last"]);
        await loaded("https://chat.google.com/room/final?x=a%26b#last");
        assert.ok(!requests.some(({ url }) => url.includes("untrusted.example.test")));

        const advanced = () => Menu.getApplicationMenu().items.find((item) => item.label === "Advanced").submenu.items;
        if (process.platform === "linux") {
            advanced().find((item) => item.label.includes("xdg-open")).click();
            await click(meet, "_blank");
            await waitFor("xdg-open stub", () => executed.length === 1);
            assert.deepEqual(executed, [{ file: "xdg-open", args: [meet], options: { shell: false } }]);
        }
        advanced().find((item) => item.label.includes("external default browser")).click();
        await click(meet);
        await loaded(meet);
        await sendLink("https://example.test/ignored");
        assert.equal(contents.getURL(), meet);
        assert.deepEqual(opened, [meet, meet]);
        assert.equal(BrowserWindow.getAllWindows().length, 1);
        console.log("PASS: Electron", process.versions.electron, "package entry, deep links, IPC, Meet, Chat, attachment contents, SSO POST, menu routing (synthetic)");
        app.exit(0);
    };
    app.whenReady().then(check).catch((error) => { console.error(error); app.exit(1); });
}
