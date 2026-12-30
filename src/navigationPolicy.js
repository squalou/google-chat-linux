const { isChatNavigation } = require("./notificationPolicy");

// Reject ambiguous input before URL can strip control characters or repair a
// missing authority. Only the serialized web address may leave the app.
const parseWebUrl = (value) => {
    if (typeof value !== "string" || !/^https?:\/\/[^/?#\\@]+(?:[/?#]|$)/i.test(value) ||
        /[\x00-\x1f\x7f\\]/.test(value) || value !== value.trim()) return null;

    const url = URL.parse(value);
    return url && !url.username && !url.password ? url : null;
};

const isGoogleWrapper = (url) => url.origin === "https://www.google.com" && url.pathname === "/url";

const resolveLink = (value) => {
    const url = parseWebUrl(value);
    if (!url || !isGoogleWrapper(url)) return url;

    // URLSearchParams decodes the target once. Leave the destination's own
    // escaping, query parameters and fragment alone.
    const targets = [...url.searchParams.getAll("q"), ...url.searchParams.getAll("url")];
    if (targets.length !== 1) return null;
    const target = parseWebUrl(targets[0]);
    return target && !isGoogleWrapper(target) ? target : null;
};

const getChatDeepLink = (argv) => {
    const arg = argv.find((item) => typeof item === "string" && /^gchat:\/\//i.test(item));
    if (!arg) return null;
    const url = parseWebUrl("https://" + arg.slice("gchat://".length));
    return url && isChatNavigation(url.href) ? url.href : null;
};

const isGoogleSignIn = (url) => {
    const { origin, pathname } = url;
    if (origin === "https://accounts.google.com" || origin === "https://accounts.youtube.com") return true;
    if (origin === "https://mail.google.com" && pathname === "/ServiceLogin") return true;

    // Workspace SAML profiles use accounts.google.com. Older tenants POST
    // to the Google ACS instead. Keep Chromium's original form submission.
    if (origin === "https://www.google.com" &&
        (pathname === "/acs" || /^\/a\/[\w.-]+\/(acs|ServiceLogin)$/.test(pathname))) return true;

    return (origin === "https://mail.google.com" || origin === "https://www.google.com") &&
        pathname === "/accounts/SetOSID" && isChatNavigation(url.searchParams.get("continue"));
};

const parseProvider = (entry) => {
    const value = entry.trim();
    if (!value || /[?#*@\s\\]/.test(value)) return null;
    // Never let a mistyped path broaden a provider rule to its whole origin.
    if (/(?:^|\/)(?:\.|%2e){1,2}(?:\/|$)/i.test(value)) return null;
    const url = parseWebUrl(/^[a-z][\w+.-]*:\//i.test(value) ? value : "https://" + value);
    if (!url || url.hostname.startsWith(".") || url.hostname.includes("..")) return null;
    return { origin: url.origin, path: url.pathname.replace(/\/$/, "") };
};

const createInternalMatcher = (providers = "") => {
    const rules = providers.split(",").map(parseProvider).filter(Boolean);
    return (url) => isChatNavigation(url.href) || isGoogleSignIn(url) ||
        rules.some(({ origin, path }) => url.origin === origin &&
            (url.pathname === path || url.pathname.startsWith(path + "/")));
};

module.exports = { parseWebUrl, resolveLink, getChatDeepLink, createInternalMatcher };
