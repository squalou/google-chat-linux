const { app, session } = require("electron");
const fs = require("fs");
const path = require("path");
const pathsManifest = require("./paths");
const { createConfigStore } = require("./configStore");

const store = createConfigStore(pathsManifest.configsPath);

const loadConfigs = () => {
    // Only filter against this machine's dictionaries at runtime.
    const config = store.loadConfigs(session.defaultSession.availableSpellCheckerLanguages);
    pathsManifest.setIconTheme(config.iconTheme);
    return config;
};

const loadCustomCss = () => {
    const file = path.join(app.getPath("userData"), "custom.css");
    try {
        if (fs.existsSync(file)) return fs.readFileSync(file, "utf8");
        fs.writeFileSync(file, "/* Custom CSS for Google Chat */", { flag: "wx" });
    } catch (error) {
        console.error(`Cannot load or create custom.css (${error.code || "I/O error"}).`);
    }
    return "";
};

module.exports = {
    loadConfigs,
    updateConfigs: store.updateConfigs,
    saveConfigs: store.saveConfigs,
    loadCustomCss
};
