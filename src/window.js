const { app, BrowserWindow, shell, Menu, powerMonitor } = require("electron");
const path = require("path");
const pathsManifest = require("./paths");
const { platform } = require("process");
const { execFileSync } = require("child_process");
const ConfigManager = require("./configs");
const NotificationManager = require("./notifications");
const { initializeNotificationSession } = require("./notificationSession");
const { initializeNavigation } = require("./navigation");
const { getChatDeepLink } = require("./navigationPolicy");
const { NOTIFICATION_DURATION_OPTIONS, normalizeNotificationDuration } = require("./notificationDuration");
const {
    NOTIFICATION_LANGUAGES,
    NOTIFICATION_LANGUAGE_OPTIONS,
    normalizeNotificationLanguage
} = require("./notificationMessages");
const { shouldQuitOnWindowClose } = require("./windowClosePolicy");

const DEFAULT_ICONS = 'default'
const COLORED_ICONS = 'colored'
const MONO_ICONS = 'mono'

let mainWindow;
let isQuitting = false;
let keepMinimized = true;
let startHidden = true;
let enableKeyboardShortcuts = true;
let openUrlInside = false;
let useXdgOpen = false;
let thirdPartyAuthLoginMode = false;
let notificationLanguage = NOTIFICATION_LANGUAGES.ENGLISH;
let enableNativeNotifications = true;
let showNotificationPreview = true;
let notificationPreviewDurationSeconds = 0;
let notificationGenericDurationSeconds = 0;

const setIsQuitting = (b) => {
    isQuitting = b;
};

const getOpenUrlInside = () => {
    return openUrlInside;
};

const setOpenUrlInside = (b) => {
    openUrlInside = b;
};

const getUseXdgOpen = () => {
    return useXdgOpen;
};

const setUseXdgOpen = (b) => {
    useXdgOpen = b;
};

const getEnableKeyboardShortcuts = () => {
    return enableKeyboardShortcuts;
};

const setEnableKeyboardShortcuts = (b) => {
    enableKeyboardShortcuts = b;
};

const getThirdPartyAuthLoginMode = () => {
    return thirdPartyAuthLoginMode;
};

const setThirdPartyAuthLoginMode = (b) => {
    thirdPartyAuthLoginMode = b;
};

const onKeepMinimizedClicked = (keep) => {
    if (keep !== keepMinimized) {
        keepMinimized = keep;
        app.relaunch();
        onQuitEntryClicked();
    }
}

const onStartHiddenClicked = () => {
    startHidden = !startHidden;
    app.relaunch();
    onQuitEntryClicked();
}

const onUseTrayIconClicked = () => {
    useTray = !useTray;
    app.relaunch();
    onQuitEntryClicked();
}

const onQuitEntryClicked = () => {
    setIsQuitting(true);
    app.quit();
}

const isKdeSessionShuttingDown = () => {
    if (platform !== 'linux') {
        return false;
    }

    try {
        const result = execFileSync('busctl', [
            '--user',
            'call',
            'org.kde.ksmserver',
            '/KSMServer',
            'org.kde.KSMServerInterface',
            'isShuttingDown'
        ], {
            encoding: 'utf8',
            stdio: ['ignore', 'pipe', 'ignore'],
            timeout: 250
        });
        return result.trim() === 'b true';
    } catch (e) {
        return false;
    }
}

const onSetIconThemeClicked = (theme) => {
    iconTheme = theme;
    app.relaunch();
    onQuitEntryClicked();
}

const onToggleThirdPartyAuthLoginMode = () => {
    setThirdPartyAuthLoginMode(!getThirdPartyAuthLoginMode());
    if (getThirdPartyAuthLoginMode()) {
        setOpenUrlInside(true);
    } else {
        setOpenUrlInside(false);
    }
    app.relaunch();
    onQuitEntryClicked();
}

const onToggleOpenUrlInside = () => {
    setOpenUrlInside(!getOpenUrlInside());
    buildMenu();
}

const onToggleUseXdgOpen = () => {
    setUseXdgOpen(!getUseXdgOpen());
    if (getUseXdgOpen()) {
        setOpenUrlInside(false);
    }
    buildMenu();
}

const onToggleKeyboardShortcuts = () => {
    setEnableKeyboardShortcuts(!getEnableKeyboardShortcuts());
    app.relaunch();
    onQuitEntryClicked();
}

const onForceReloadClicked = () => {
    mainWindow.webContents.reload();
}

const onSetNotificationLanguageClicked = (language) => {
    notificationLanguage = normalizeNotificationLanguage(language);
    NotificationManager.setNotificationLanguage(notificationLanguage);
    ConfigManager.updateConfigs({ notificationLanguage });
    buildMenu();
};

const onSetNativeNotificationsEnabled = (enabled) => {
    enableNativeNotifications = Boolean(enabled);
    NotificationManager.setNativeNotificationsEnabled(enableNativeNotifications);
    ConfigManager.updateConfigs({ enableNativeNotifications });
    buildMenu();
};

const onSetShowNotificationPreview = (enabled) => {
    showNotificationPreview = Boolean(enabled);
    NotificationManager.setShowNotificationPreview(showNotificationPreview);
    ConfigManager.updateConfigs({ showNotificationPreview });
    buildMenu();
};

const onSetNotificationDuration = (withPreview, seconds) => {
    if (withPreview) notificationPreviewDurationSeconds = normalizeNotificationDuration(seconds);
    else notificationGenericDurationSeconds = normalizeNotificationDuration(seconds);
    NotificationManager.setNotificationDurations(notificationPreviewDurationSeconds, notificationGenericDurationSeconds);
    ConfigManager.updateConfigs({ notificationPreviewDurationSeconds, notificationGenericDurationSeconds });
    buildMenu();
};

const notificationDurationSubMenu = (withPreview) => {
    const current = withPreview ? notificationPreviewDurationSeconds : notificationGenericDurationSeconds;
    const options = [...NOTIFICATION_DURATION_OPTIONS];
    if (!options.some(({ seconds }) => seconds === current)) {
        options.push({ seconds: current, label: `${current} seconds (custom)` });
    }
    return options.map(({ seconds, label }) => ({
        label, type: 'radio', checked: current === seconds,
        click: () => onSetNotificationDuration(withPreview, seconds)
    }));
};

const updateIcon = (icon) => {
    try {
        mainWindow.setIcon(icon);
    } catch (e) {
        //do nothing ... fails on some distribs / OS / window managers
        console.log("Failed to update window icon :-(")
        console.log(e)
    }
}

const setOverlayIcon = () => {
    try {
        mainWindow.setOverlayIcon(pathsManifest.OVERLAY_NEW_NOTIF, "!");
    } catch (e) {
        //do nothing ... fails on some distribs / OS / window managers
        //console.log(e)
    }
}

const cleanOverlayIcon = () => {
    try {
        mainWindow.setOverlayIcon(null, "");
    } catch (e) {
        //do nothing ... fails on some distribs / OS / window managers
        //console.log(e)
    }
}

const getBrowserWindowOptions = () => {
    // Worker preloads require the sandbox. Subframes get only sandboxed preload
    // APIs; Node.js remains disabled in every page and iframe.
    return {
        "title": process.title,
        "autoHideMenuBar": true,
        "webPreferences": {
            "nodeIntegration": false,
            "nodeIntegrationInSubFrames": true,
            "contextIsolation": true,
            "sandbox": true,
            "spellcheck": true,
            "preload": path.join(__dirname, 'faviconChanged.js'),
        },
        "show": false,
        "backgroundColor": "#262727",
        "icon": pathsManifest.normal(),
    }
}

const getExtraOptions = () => {
    return {
        "name": "Google Hangouts Chat for Linux",
        "url": "https://mail.google.com/chat/u/0",
        "openLocally": true
    };
}

const initializeWindow = (config) => {
    const gotTheLock = app.requestSingleInstanceLock(undefined)
    if (!gotTheLock) {
        console.log("Another instance is already running ! aborting");
        app.quit()
    } else {
        app.on('second-instance', (event, commandLine, workingDirectory, additionalData) => {
             if (mainWindow) {
                if (mainWindow.isMinimized()) { mainWindow.restore() }
                mainWindow.show()
                mainWindow.focus()
                const url = getChatDeepLink(commandLine)
                if (url) {
                    void mainWindow.loadURL(url).catch(() => {});
                }
            }
        })
    }
    const bwOptions = (config && config.bounds) ? Object.assign(getBrowserWindowOptions(config), config.bounds) : getBrowserWindowOptions()
    const extraOptions = getExtraOptions();
    keepMinimized = (config && config.keepMinimized);
    startHidden = (config && config.startHidden);
    enableKeyboardShortcuts = (config && config.enableKeyboardShortcuts);
    openUrlInside = (config && config.openUrlInside);
    useXdgOpen = (config && config.useXdgOpen);
    thirdPartyAuthLoginMode = (config && config.thirdPartyAuthLoginMode);
    iconTheme = (config && config.iconTheme)
    useTray = (config && config.useTray)
    notificationLanguage = normalizeNotificationLanguage(config && config.notificationLanguage);
    enableNativeNotifications = (config && config.enableNativeNotifications) !== false;
    showNotificationPreview = (config && config.showNotificationPreview) !== false;
    notificationPreviewDurationSeconds = normalizeNotificationDuration(config && config.notificationPreviewDurationSeconds);
    notificationGenericDurationSeconds = normalizeNotificationDuration(config && config.notificationGenericDurationSeconds);
    mainWindow = new BrowserWindow(bwOptions);
    NotificationManager.setMainWindow(mainWindow);
    NotificationManager.setNotificationLanguage(notificationLanguage);
    NotificationManager.setNativeNotificationsEnabled(enableNativeNotifications);
    NotificationManager.setShowNotificationPreview(showNotificationPreview);
    NotificationManager.setNotificationDurations(notificationPreviewDurationSeconds, notificationGenericDurationSeconds);
    initializeNotificationSession(mainWindow, NotificationManager);

    // Normal window closes stay in the tray; let system shutdown quit cleanly.
    powerMonitor.once('shutdown', onQuitEntryClicked);

    //mainWindow.webContents.openDevTools();
    // if(process.platform === "linux" && ! config.keepMinimized){
    //     console.log("yeah really ?")
    //     mainWindow?.hide() //This is enough to hide the dock icon on `linux`
    //     if (! config.startHidden) mainWindow.show()
    // }
    initializeNavigation(mainWindow, {
        openInside: getOpenUrlInside,
        useXdgOpen: getUseXdgOpen,
        showChat: () => NotificationManager.showMainWindow(),
        shell
    });
    void mainWindow.loadURL(getChatDeepLink(process.argv) || extraOptions.url).catch(() => {});

    if (config.languages !== undefined) {
        const ses = mainWindow.webContents.session
        ses.setSpellCheckerLanguages(config.languages)
    }
    mainWindow.once('ready-to-show', () => {
        if (!startHidden) {
            mainWindow.show();
        }

        const customCss = ConfigManager.loadCustomCss();
        if (customCss === '') {
            console.log('No custom CSS found');
        }
        else {
            mainWindow.webContents.insertCSS(customCss, {
                cssOrigin: 'author'
            }).then(result => {
                console.log('Custom CSS injected', result);
            });
        }
    });

    mainWindow.on('close', (e) => {
        const isSessionShuttingDown = !isQuitting && useTray && isKdeSessionShuttingDown();
        if (shouldQuitOnWindowClose({
            isQuitting,
            useTray,
            isSessionShuttingDown
        })) {
            setIsQuitting(true);
        }

        if (isQuitting) {
            let isMaximized = mainWindow.isMaximized();
            configsData = {};
            configsData.bounds = mainWindow.getBounds();
            configsData.wasMaximized = isMaximized;
            configsData.keepMinimized = keepMinimized;
            configsData.startHidden = startHidden;
            configsData.enableKeyboardShortcuts = enableKeyboardShortcuts;
            configsData.openUrlInside = openUrlInside;
            configsData.useXdgOpen = useXdgOpen;
            configsData.thirdPartyAuthLoginMode = thirdPartyAuthLoginMode;
            configsData.iconTheme = iconTheme;
            configsData.useTray = useTray;
            configsData.notificationLanguage = notificationLanguage;
            configsData.enableNativeNotifications = enableNativeNotifications;
            configsData.showNotificationPreview = showNotificationPreview;
            configsData.notificationPreviewDurationSeconds = notificationPreviewDurationSeconds;
            configsData.notificationGenericDurationSeconds = notificationGenericDurationSeconds;
            ConfigManager.updateConfigs(configsData);
        } else {
            e.preventDefault();
            if (keepMinimized) {
                mainWindow.minimize()
            } else {
                mainWindow.hide();
            }
        }
    });

    buildMenu();

    return mainWindow;
}


const getHideTick = () => {
    return keepMinimized ? '☐' : '☑';
}

const getShowTick = () => {
    return keepMinimized ? '☑' : '☐';
}

const getStartHiddenTick = () => {
    return startHidden ? '☑' : '☐';
}

const getUseTrayIconTick = () => {
    return useTray ? '☑' : '☐';
}

const getOpenUrlInsideTick = () => {
    return getOpenUrlInside() ? '☐' : '☑';
}

const getUseXdgOpenTick = () => {
    return getUseXdgOpen() ? '☑' : '☐';
}

const getIconThemeTick = (theme) => {
    return iconTheme === theme ? '☑' : '☐';
}

const menuSubMenu = () => {

    return [
        {
            label: 'Force reload',
            click: () => {
                onForceReloadClicked();
            }
        }, {
            label: 'Enable native notifications',
            type: 'checkbox',
            checked: enableNativeNotifications,
            click: (menuItem) => {
                onSetNativeNotificationsEnabled(menuItem.checked);
            }
        }, {
            label: 'Show sender and message preview',
            type: 'checkbox',
            checked: showNotificationPreview,
            enabled: enableNativeNotifications,
            click: (menuItem) => onSetShowNotificationPreview(menuItem.checked)
        }, {
            label: 'Notification duration',
            enabled: enableNativeNotifications,
            submenu: [
                { label: 'With sender and message preview', submenu: notificationDurationSubMenu(true) },
                { label: 'Without preview', submenu: notificationDurationSubMenu(false) }
            ]
        }, {
            label: 'Test native notification',
            enabled: enableNativeNotifications,
            click: () => {
                NotificationManager.showTestNotification();
            }
        }, {
            label: 'Notification language',
            submenu: NOTIFICATION_LANGUAGE_OPTIONS.map(({ code, label }) => ({
                label,
                type: 'radio',
                checked: notificationLanguage === code,
                click: () => {
                    onSetNotificationLanguageClicked(code);
                }
            }))
        }, {
            label: getEnableKeyboardShortcuts() ? "Disable alt left/right shortcuts (restart)" : "Enable alt left/right shortcuts (restart)",
            click: () => {
                onToggleKeyboardShortcuts();
            }
        }, {
            type: 'separator'
        }, {
            label: getThirdPartyAuthLoginMode() ? "Back to regular mode after auth (restart)" : "Use third party auth mode (restart)",
            click: () => {
                onToggleThirdPartyAuthLoginMode();
            }
        }, {
            type: 'separator'
        }, {
            label: "Quit",
            accelerator: 'CommandOrControl+Q',
            click: () => {
                onQuitEntryClicked();
            }
        }
    ];
}

const viewSubMenu = () => {
    if (platform === 'win32') {
        return [
            {
                label: getStartHiddenTick() + ' Start hidden (restart)',
                click: () => {
                    onStartHiddenClicked();
                }
            }
        ]
    } else {
        return [
            {
                label: getHideTick() + ' Hide from windows list when minimized (restart)',
                click: () => {
                    onKeepMinimizedClicked(false);
                }
            }, {
                label: getShowTick() + ' Show in windows list when minimized (restart)',
                click: () => {
                    onKeepMinimizedClicked(true);
                }
            }, {
                label: getStartHiddenTick() + ' Start hidden (restart)',
                click: () => {
                    onStartHiddenClicked();
                }
            }, {
                type: 'separator'
            }, {
                label: getUseTrayIconTick() + ' Use Tray icon (restart)',
                click: () => {
                    onUseTrayIconClicked();
                }
            }, {
                label: 'Tray icon theme (restart)',
            }, {
                label: getIconThemeTick(DEFAULT_ICONS) + ' ' + DEFAULT_ICONS,
                click: () => {
                    onSetIconThemeClicked(DEFAULT_ICONS);
                }
            }, {
                label: getIconThemeTick(COLORED_ICONS) + ' ' + COLORED_ICONS,
                click: () => {
                    onSetIconThemeClicked(COLORED_ICONS);
                }
            }, {
                label: getIconThemeTick(MONO_ICONS) + ' ' + MONO_ICONS,
                click: () => {
                    onSetIconThemeClicked(MONO_ICONS);
                }
            }
        ]
    }
}

const advancedSubMenu = () => {
    let mn = []
    mn.push({
        label: 'You should probably not tweak things here :-)',
    });
    mn.push({
        type: 'separator'
    });
    mn.push({
        label: getOpenUrlInsideTick() + " Open URLs in external default browser",
        click: () => {
            onToggleOpenUrlInside();
        }
    });
    if (process.platform === 'linux') {
        mn.push({
            label: getUseXdgOpenTick() + " Open URLs using xdg-open rather than default method",
            click: () => {
                onToggleUseXdgOpen();
            }
        });
    }
    return mn;
}

const buildMenu = () => {
    const template = [
        {
            label: 'Menu',
            submenu: menuSubMenu()
        }, {
            label: 'View',
            submenu: viewSubMenu()
        }, {
            label: 'Advanced',
            submenu: advancedSubMenu()
        }, {
            label: 'About',
            submenu: [
                {
                    label: app.name + ' ' + app.getVersion()
                }, {
                    label: 'electron ' + process.versions.electron
                }

            ]
        }, {
            label: 'DevTools',
            accelerator: 'CommandOrControl+Shift+I',
            click: () => {
                mainWindow.webContents.openDevTools();
            }

        }
    ]
    const menu = Menu.buildFromTemplate(template);
    Menu.setApplicationMenu(menu);
}

module.exports = {
    initializeWindow: initializeWindow,
    getEnableKeyboardShortcuts: getEnableKeyboardShortcuts,
    onToggleKeyboardShortcuts: onToggleKeyboardShortcuts,
    onForceReloadClicked: onForceReloadClicked,
    onQuitEntryClicked: onQuitEntryClicked,
    onToggleThirdPartyAuthLoginMode: onToggleThirdPartyAuthLoginMode,
    getThirdPartyAuthLoginMode: getThirdPartyAuthLoginMode,
    updateIcon: updateIcon,
    setOverlayIcon: setOverlayIcon,
    cleanOverlayIcon: cleanOverlayIcon
}
