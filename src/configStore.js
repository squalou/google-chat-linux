const fs = require("node:fs");
const path = require("node:path");
const { randomUUID } = require("node:crypto");
const { normalizeNotificationLanguage } = require("./notificationMessages");
const { normalizeNotificationDuration } = require("./notificationDuration");

const BOOLEAN_DEFAULTS = {
    wasMaximized: false,
    keepMinimized: true,
    startHidden: false,
    enableKeyboardShortcuts: true,
    openUrlInside: false,
    useXdgOpen: false,
    thirdPartyAuthLoginMode: false,
    useOldUrl: false,
    useTray: true,
    enableNativeNotifications: true,
    showNotificationPreview: true
};

const isRecord = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const isCoordinate = (value) => Number.isInteger(value) && value >= -2147483648 && value <= 2147483647;

const normalizeBounds = (bounds) => {
    const { x, y, width, height } = isRecord(bounds) ? bounds : {};
    // These are merged directly into BrowserWindow options. Never forward other keys.
    return {
        x: isCoordinate(x) ? x : 456,
        y: isCoordinate(y) ? y : 229,
        width: isCoordinate(width) && width > 0 ? width : 1105,
        height: isCoordinate(height) && height > 0 ? height : 757
    };
};

const normalizeConfig = (data, { platform = process.platform, supportedLanguages } = {}) => {
    const config = { ...data };
    for (const [key, fallback] of Object.entries(BOOLEAN_DEFAULTS)) {
        if (typeof config[key] !== "boolean") config[key] = fallback;
    }
    if (platform === "win32") config.keepMinimized = true;
    config.bounds = normalizeBounds(config.bounds);
    if (!["default", "colored", "mono"].includes(config.iconTheme)) config.iconTheme = "default";
    config.notificationLanguage = normalizeNotificationLanguage(config.notificationLanguage);
    config.notificationPreviewDurationSeconds = normalizeNotificationDuration(config.notificationPreviewDurationSeconds);
    config.notificationGenericDurationSeconds = normalizeNotificationDuration(config.notificationGenericDurationSeconds);

    const { languages } = config;
    if (Array.isArray(languages)) {
        config.languages = languages.filter((code) =>
            typeof code === "string" && code.trim() && (!supportedLanguages || supportedLanguages.includes(code)));
        if (languages.length && !config.languages.length) delete config.languages;
    } else {
        delete config.languages;
    }
    return config;
};

const writeAtomic = (io, file, contents) => {
    io.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    const temp = `${file}.${randomUUID()}.tmp`;
    const fd = io.openSync(temp, "wx", 0o600);
    try {
        try {
            io.writeFileSync(fd, contents);
            io.fsyncSync(fd);
        } finally {
            io.closeSync(fd);
        }
        io.renameSync(temp, file);
    } catch (error) {
        try {
            io.unlinkSync(temp);
        } catch {
            // Preserve the original write error. Orphaned temp files are never loaded.
        }
        throw error;
    }
};

const createConfigStore = (file, { io = fs, report = console.error } = {}) => {
    let readOnly = false;

    const read = () => {
        try {
            const stat = io.lstatSync(file, { throwIfNoEntry: false });
            if (!stat) return { target: file, data: {} };
            // Replace the target of an existing symlink, never the link itself.
            const target = stat.isSymbolicLink() ? io.realpathSync(file) : file;
            const bytes = io.readFileSync(target);
            const data = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
            if (isRecord(data)) return { target, data };
            report("Settings must be a JSON object. File unchanged.");
        } catch (error) {
            const reason = error instanceof SyntaxError ? "invalid JSON" : error.code || "read error";
            report(`Cannot read settings (${reason}). File unchanged.`);
        }
        return null;
    };

    const loadConfigs = (supportedLanguages) => {
        const current = read();
        // Window close sends a full snapshot. Never persist fallback values over
        // a real profile, even if a transient read error has since cleared.
        if (!current) {
            readOnly = true;
            report("Using defaults. Settings changes will not be saved until restart.");
        }
        return normalizeConfig(current?.data, { supportedLanguages });
    };

    const saveConfigs = (changes) => {
        if (readOnly) {
            report("Settings not saved. Fix the profile and restart the app.");
            return false;
        }
        if (!isRecord(changes)) {
            report("Settings not saved. Expected a settings object.");
            return false;
        }
        const current = read();
        if (!current) return false;

        try {
            // Re-read on each update so menu changes keep unrelated profile fields.
            const merged = { ...current.data, ...changes };
            if (isRecord(changes.bounds) && isRecord(current.data.bounds)) {
                merged.bounds = { ...current.data.bounds, ...changes.bounds };
            }
            const config = normalizeConfig(merged);
            writeAtomic(io, current.target, JSON.stringify(config));
            return true;
        } catch (error) {
            report(`Cannot save settings (${error.code || "write error"}). File unchanged.`);
            return false;
        }
    };

    return { loadConfigs, saveConfigs, updateConfigs: saveConfigs };
};

module.exports = { createConfigStore, normalizeConfig };
