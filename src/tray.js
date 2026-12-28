const { Tray, Menu, ipcMain } = require("electron");
//const path = require("path");
const pathsManifest = require("./paths");
const WindowManager = require('./window');
const { ICON_TYPES, classifyFavicon } = require("./faviconState");
const { isChatOrigin } = require("./notificationPolicy");
let mainWindow;
let systemTrayIcon;
const onShowEntryClicked = () => {
    (!mainWindow.isVisible() || mainWindow.isMinimized()) ? mainWindow.show() : mainWindow.hide();
}

const onSystemTrayIconClicked = () => {
    (!mainWindow.isVisible() || mainWindow.isMinimized() || !mainWindow.isFocused()) ? mainWindow.show() : mainWindow.hide();
}

const buildContextMenu = () => {
    const template = [
        {
            "label": "Show/Hide",
            "click": () => {
                onShowEntryClicked();
            },
        }, {
            label: 'Force reload', click: function () {
                WindowManager.onForceReloadClicked();
            }
        }, {
            type: 'separator'
        }, {
            type: 'separator'
        }, {
            "label": WindowManager.getThirdPartyAuthLoginMode() ? "Regular mode after auth (restart)" : "Use third party auth mode (restart)",
            "click": () => {
                WindowManager.onToggleThirdPartyAuthLoginMode();
                buildContextMenu();
            }
        }, {
            type: 'separator'
        }, {
            "label": "Quit",
            "click": () => {
                WindowManager.onQuitEntryClicked();
            }
        }
    ]

    const contextMenu = Menu.buildFromTemplate(template);
    systemTrayIcon.setContextMenu(contextMenu);
    systemTrayIcon.setToolTip(process.title);
    systemTrayIcon.setTitle(process.title);

    return systemTrayIcon;
}

const initializeTray = (windowObj) => {
    // pb : favicon object changes so the observer .... cannot observe ! or even be initialized
    // -> moved things to ipcRenderer preload mechanism in faviconChange.js - thank you ankurk91 :-)
    // see https://github.com/ankurk91/google-chat-electron.git
    try {
        systemTrayIcon = new Tray(pathsManifest.offline());
    } catch (e) {
        console.log(e)
        console.log("set Tray icon failed !")
        systemTrayIcon = new Tray(null);
    }
    mainWindow = windowObj;
    const tray = systemTrayIcon;
    tray.on("click", onSystemTrayIconClicked);
    windowObj.once("closed", () => {
        tray.off("click", onSystemTrayIconClicked);
        tray.destroy();
    });
    return buildContextMenu();

};

ipcMain.on('favicon-changed', (evt, href) => {
    if (!isChatOrigin(evt.senderFrame?.url) || evt.senderFrame !== evt.sender.mainFrame || typeof href !== 'string') return;
    const iconType = classifyFavicon(href);
    setIcon(iconType);
});

function iconForType(iconType) {
    if (iconType == ICON_TYPES.NORMAL) {
        return pathsManifest.normal();
    } else if (iconType == ICON_TYPES.ATTENTION) {
        return pathsManifest.badge();
    } else {
        return pathsManifest.offline();
    }
}

const setIcon = (iconType) => {
    const i = iconForType(iconType)
    try {
        systemTrayIcon?.setImage(i);
    } catch (e) {
        //do nothing ... fails on some distribs / OS / window managers
        console.log("Failed to update window icon :-(")
        console.log(e)
    }
    WindowManager.updateIcon(i);

    if (iconType == ICON_TYPES.ATTENTION) {
        WindowManager.setOverlayIcon();
    } else {
        WindowManager.cleanOverlayIcon();
    }
}


module.exports = {
    initializeTray: initializeTray
};
