const registered = new WeakSet();
const MIN_ZOOM_PERCENT = 50;
const MAX_ZOOM_PERCENT = 300;
const ZOOM_STEP_PERCENT = 10;

const zoomDirection = (input) => {
    const commandOrControl = process.platform === "darwin"
        ? input.meta && !input.control
        : input.control && !input.meta;
    if (!commandOrControl || input.alt) return 0;

    // Prefer the layout's character. The physical US Minus key can produce e.g. ß.
    const key = input.key && input.key !== "Unidentified" ? input.key : input.code;
    if (["+", "=", "Equal", "NumpadAdd"].includes(key)) return 1;
    if (["-", "Minus", "NumpadSubtract"].includes(key)) return -1;
    return 0;
};

const handleShortcut = (event, input, contents) => {
    if (input.alt && !input.control && !input.meta && !input.shift) {
        const history = contents.navigationHistory;
        if (input.key === "ArrowLeft" && history.canGoBack()) {
            event.preventDefault();
            history.goBack();
        } else if (input.key === "ArrowRight" && history.canGoForward()) {
            event.preventDefault();
            history.goForward();
        }
        return;
    }

    const direction = zoomDirection(input);
    if (!direction) return;
    event.preventDefault();
    // Work in whole percentages to avoid drift across repeated zoom changes.
    const current = Math.round(contents.getZoomFactor() * 100);
    const next = Math.max(MIN_ZOOM_PERCENT, Math.min(MAX_ZOOM_PERCENT, current + direction * ZOOM_STEP_PERCENT));
    if (next !== current) contents.setZoomFactor(next / 100);
};

const registerKeyboardShortcuts = (windowObj) => {
    if (windowObj.isDestroyed()) return;
    const contents = windowObj.webContents;
    if (contents.isDestroyed() || registered.has(contents)) return;

    const onInput = (event, input) => {
        if (input.type !== "keyDown" || input.isAutoRepeat || input.isComposing) return;
        if (!windowObj.isFocused() || !contents.isFocused()) return;
        handleShortcut(event, input, contents);
    };

    registered.add(contents);
    contents.on("before-input-event", onInput);
    contents.once("destroyed", () => {
        contents.off("before-input-event", onInput);
        registered.delete(contents);
    });
};

module.exports = { registerKeyboardShortcuts };
