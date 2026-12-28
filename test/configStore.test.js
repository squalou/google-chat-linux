const test = require("node:test");
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createConfigStore, normalizeConfig } = require("../src/configStore");

const setup = (t, contents) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gchat-config-"));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    const file = path.join(dir, "profile.json");
    if (contents !== undefined) fs.writeFileSync(file, contents);
    const messages = [];
    const io = Object.create(fs);
    const store = createConfigStore(file, { io, report: (message) => messages.push(message) });
    return { dir, file, store, io, messages };
};

test("first run uses fresh defaults and creates a private profile on first save", (t) => {
    const { file, store, messages } = setup(t);
    const config = store.loadConfigs();
    assert.deepEqual(config, {
        bounds: { x: 456, y: 229, width: 1105, height: 757 },
        wasMaximized: false, keepMinimized: true, startHidden: false,
        enableKeyboardShortcuts: true, openUrlInside: false, useXdgOpen: false,
        thirdPartyAuthLoginMode: false, useOldUrl: false, useTray: true, iconTheme: "default",
        enableNativeNotifications: true, showNotificationPreview: true, notificationLanguage: "en",
        notificationPreviewDurationSeconds: 0, notificationGenericDurationSeconds: 0
    });
    assert.equal(fs.existsSync(file), false);
    config.bounds.x = 0;
    assert.equal(store.loadConfigs().bounds.x, 456);
    assert.equal(store.saveConfigs(config), true);
    assert.deepEqual(createConfigStore(file).loadConfigs(), config);
    if (process.platform !== "win32") assert.equal(fs.statSync(file).mode & 0o077, 0);
    assert.deepEqual(messages, []);
});

test("menu and close updates keep existing preferences and unknown profile data", (t) => {
    const profile = {
        bounds: { x: -1600, y: 0, width: 1280, height: 720 },
        wasMaximized: true, startHidden: true, useTray: false, enableKeyboardShortcuts: false,
        thirdPartyAuthLoginMode: true, openUrlInside: true, useXdgOpen: false, useOldUrl: true,
        iconTheme: "colored", notificationLanguage: "pl", enableNativeNotifications: false,
        showNotificationPreview: false, notificationPreviewDurationSeconds: -1,
        notificationGenericDurationSeconds: 47, languages: ["fr", "en-US", "future-code"],
        extension: { items: [1, null, false] }, ["__proto__"]: { injected: true }
    };
    const original = JSON.stringify(profile);
    const { file, store, messages } = setup(t, original);
    const loaded = store.loadConfigs(["fr", "en-US"]);
    assert.deepEqual(loaded.languages, ["fr", "en-US"]);
    assert.equal(loaded.injected, undefined);
    assert.equal(fs.readFileSync(file, "utf8"), original);
    fs.writeFileSync(file, JSON.stringify({ ...profile, anotherKey: "added later" }));
    assert.equal(store.updateConfigs({ notificationLanguage: "de" }), true);
    assert.equal(store.updateConfigs({ iconTheme: "mono", bounds: { width: 900 } }), true);
    const saved = JSON.parse(fs.readFileSync(file, "utf8"));
    assert.deepEqual(saved, {
        ...profile, anotherKey: "added later", notificationLanguage: "de", iconTheme: "mono", keepMinimized: true,
        bounds: { ...profile.bounds, width: 900 }
    });
    assert.deepEqual(messages, []);
});

test("invalid settings fall back independently without forwarding arbitrary window options", () => {
    const invalid = {
        bounds: { x: -8, y: 2.5, width: 0, height: 2 ** 32, webPreferences: { sandbox: false }, show: true },
        wasMaximized: 1, keepMinimized: false, useTray: "false", startHidden: "true",
        openUrlInside: [], useXdgOpen: null, thirdPartyAuthLoginMode: "false", useOldUrl: {},
        enableKeyboardShortcuts: 0, enableNativeNotifications: "false", showNotificationPreview: 0,
        languages: [true, "pl", null, " "], iconTheme: "../mono", notificationLanguage: ["pl"],
        notificationPreviewDurationSeconds: 3601, notificationGenericDurationSeconds: "3"
    };
    assert.deepEqual(normalizeConfig(invalid, { platform: "linux" }), {
        ...normalizeConfig({}), bounds: { x: -8, y: 229, width: 1105, height: 757 },
        keepMinimized: false, languages: ["pl"]
    });
    assert.equal(normalizeConfig(invalid, { platform: "win32" }).keepMinimized, true);
    assert.equal(normalizeConfig({ languages: "fr" }).languages, undefined);
    assert.deepEqual(normalizeConfig({ languages: [] }).languages, []);
    assert.equal(normalizeConfig({ languages: ["zz"] }, { supportedLanguages: ["pl"] }).languages, undefined);
    for (const language of ["__proto__", "constructor", { toString: null }]) {
        assert.equal(normalizeConfig({ notificationLanguage: language }).notificationLanguage, "en");
    }
});

test("broken JSON, invalid UTF-8 and non-object roots survive startup and quit byte for byte", (t) => {
    for (const original of ['{"key":"private-marker",', "", "null", "[]", "false", "123", '"private-marker"',
        Buffer.from([123, 34, 255, 34, 58, 49, 125])]) {
        const { file, store, messages } = setup(t, original);
        const fallback = store.loadConfigs();
        assert.deepEqual(fallback, normalizeConfig({}));
        assert.equal(store.updateConfigs({ useTray: false }), false);
        assert.equal(store.saveConfigs(fallback), false);
        assert.deepEqual(fs.readFileSync(file), Buffer.from(original));
        assert.match(messages.join(" "), /restart/);
        assert.doesNotMatch(messages.join(" "), /private-marker|profile\.json/);
    }
});

test("transient read failure on startup cannot overwrite a real profile on quit", (t) => {
    const original = '{"showNotificationPreview":false,"token":"private-marker"}';
    const { file, store, messages, io } = setup(t, original);
    io.readFileSync = () => { throw Object.assign(new Error("private-marker"), { code: "EACCES" }); };
    const fallback = store.loadConfigs();
    delete io.readFileSync;
    assert.equal(store.updateConfigs(fallback), false);
    assert.equal(fs.readFileSync(file, "utf8"), original);
    assert.match(messages.join(" "), /EACCES/);
    assert.doesNotMatch(messages.join(" "), /private-marker/);
    assert.equal(createConfigStore(file).loadConfigs().showNotificationPreview, false);
});

test("failed re-read or serialization never replaces a profile", (t) => {
    const { file, store, messages } = setup(t, "{}");
    const config = store.loadConfigs();
    fs.writeFileSync(file, "invalid");
    assert.equal(store.updateConfigs(config), false);
    assert.equal(fs.readFileSync(file, "utf8"), "invalid");
    fs.writeFileSync(file, "{}");
    for (const data of [null, [], false, { "private-marker": 1n }]) {
        assert.equal(store.saveConfigs(data), false);
        assert.equal(fs.readFileSync(file, "utf8"), "{}");
    }
    assert.doesNotMatch(messages.join(" "), /private-marker/);
});

for (const [operation, code] of [
    ["openSync", "EACCES"], ["writeFileSync", "ENOSPC"], ["fsyncSync", "EIO"], ["renameSync", "EPERM"]
]) {
    test(`failed ${operation} preserves the original and allows a retry`, (t) => {
        const original = '{"useTray":true}';
        const { file, dir, store, messages, io } = setup(t, original);
        io[operation] = (arg) => {
            if (operation === "writeFileSync") fs.writeFileSync(arg, '{"partial":');
            throw Object.assign(new Error("private-marker"), { code });
        };
        assert.equal(store.updateConfigs({ useTray: false }), false);
        assert.equal(fs.readFileSync(file, "utf8"), original);
        assert.deepEqual(fs.readdirSync(dir), ["profile.json"]);
        assert.match(messages.join(" "), new RegExp(code));
        assert.doesNotMatch(messages.join(" "), /private-marker/);
        delete io[operation];
        assert.equal(store.updateConfigs({ useTray: false }), true);
        assert.equal(store.loadConfigs().useTray, false);
    });
}

test("only complete, synced JSON replaces the target via a same-directory rename", (t) => {
    const { file, dir, store, io } = setup(t, "{}");
    let synced = false;
    io.fsyncSync = (fd) => {
        fs.fsyncSync(fd);
        synced = true;
    };
    io.renameSync = (temp, target) => {
        assert.equal(synced, true);
        assert.equal(path.dirname(temp), dir);
        assert.equal(target, file);
        assert.notEqual(temp, file);
        assert.equal(fs.readFileSync(file, "utf8"), "{}");
        assert.equal(JSON.parse(fs.readFileSync(temp, "utf8")).useTray, false);
        fs.renameSync(temp, target);
    };
    assert.equal(store.saveConfigs({ useTray: false }), true);
    assert.equal(store.loadConfigs().useTray, false);
});

test("a process exiting before rename leaves the previous profile usable", (t) => {
    const original = '{"showNotificationPreview":false}';
    const { file, dir, store } = setup(t, original);
    const child = spawnSync(process.execPath, ["-e", `
        const { createConfigStore } = require(process.argv[1]);
        const io = Object.create(require("node:fs"));
        io.renameSync = () => process.exit(42);
        createConfigStore(process.argv[2], { io }).saveConfigs({ showNotificationPreview: true });
    `, require.resolve("../src/configStore"), file], { timeout: 5000 });
    assert.equal(child.status, 42, child.stderr?.toString());
    assert.ok(fs.readdirSync(dir).some((name) => name.endsWith(".tmp")));
    assert.equal(fs.readFileSync(file, "utf8"), original);
    assert.equal(store.loadConfigs().showNotificationPreview, false);
    assert.equal(store.updateConfigs({ useTray: false }), true);
    assert.equal(store.loadConfigs().showNotificationPreview, false);
});

test("saving through a symlink keeps the link and refuses a missing target", { skip: process.platform === "win32" }, (t) => {
    const { dir, file, store } = setup(t);
    const target = path.join(dir, "linked.json");
    fs.symlinkSync(target, file);
    assert.equal(store.updateConfigs({ startHidden: true }), false);
    assert.ok(fs.lstatSync(file).isSymbolicLink());
    fs.writeFileSync(target, "{}");
    assert.equal(store.updateConfigs({ startHidden: true }), true);
    assert.ok(fs.lstatSync(file).isSymbolicLink());
    assert.equal(JSON.parse(fs.readFileSync(target, "utf8")).startHidden, true);
});
