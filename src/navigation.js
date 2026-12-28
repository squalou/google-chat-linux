const childProcess = require("node:child_process");
const { isChatNavigation } = require("./notificationPolicy");
const { startAttachmentDownload } = require("./downloads");
const { createInternalMatcher, parseWebUrl, resolveLink } = require("./navigationPolicy");

const trustedChatFrame = (frame) => {
    if (!frame || frame.detached) return false;
    const url = parseWebUrl(frame.url);
    return url && frame.origin === url.origin && isChatNavigation(url.href);
};

const openExternal = async (href, useXdgOpen, shell) => {
    const failed = () => console.warn("Could not open web link");
    try {
        if (process.platform === "linux" && useXdgOpen) {
            childProcess.execFile("xdg-open", [href], { shell: false }, (error) => { if (error) failed(); });
        } else {
            await shell.openExternal(href);
        }
    } catch {
        failed();
    }
};

const initializeNavigation = (window, {
    openInside, useXdgOpen, showChat, shell, providers = process.env.NO_REDIRECT_URL
}) => {
    const main = window.webContents;
    const isInternal = createInternalMatcher(providers);
    const load = (href) => { void window.loadURL(href).catch(() => {}); };

    // Return true only when Chromium should continue the original request.
    const route = (contents, value, source, initiator) => {
        const url = resolveLink(value);
        if (!url) return false;
        const href = url.href;
        const fromChat = contents === main && trustedChatFrame(main.mainFrame) &&
            (!initiator || trustedChatFrame(initiator));
        if (fromChat && startAttachmentDownload(main, href)) return false;
        // A wrapped Chat link should load the conversation directly, even
        // when it targeted the current tab. Leave direct requests untouched.
        if (fromChat && isChatNavigation(href) && (source === "popup" || !isChatNavigation(value))) {
            if (source === "popup") showChat();
            load(href);
            return false;
        }
        if (openInside() || isInternal(url)) {
            if (source !== "ipc") return true;
            load(href);
        } else if (fromChat) {
            void openExternal(href, useXdgOpen(), shell);
        }
        return false;
    };

    main.ipc.on("open-link", (event, href) => {
        if (event.sender !== main || main.isDestroyed() || event.senderFrame !== main.mainFrame ||
            !trustedChatFrame(event.senderFrame)) return;
        route(main, href, "ipc");
    });

    const bind = (contents) => {
        contents.on("will-navigate", (event) => {
            if (!route(contents, event.url, "navigate", event.initiator)) event.preventDefault();
        });
        contents.on("will-redirect", (event) => {
            if (!event.isMainFrame) return;
            // Do not hand a server redirect (possibly part of a login) to the OS.
            const url = resolveLink(event.url);
            if (!url || (!openInside() && !isInternal(url))) event.preventDefault();
        });
        contents.setWindowOpenHandler(({ url }) => ({
            action: route(contents, url, "popup") ? "allow" : "deny"
        }));
        contents.on("did-create-window", (child) => bind(child.webContents));
    };
    bind(main);
};

module.exports = { initializeNavigation };
