const { parseWebUrl } = require("./navigationPolicy");

const isAttachmentDownloadUrl = (value) => {
    const url = parseWebUrl(value);
    return url?.origin === "https://chat.google.com" &&
        url.pathname.endsWith("/get_attachment_url") &&
        url.searchParams.getAll("url_type").length === 1 &&
        url.searchParams.get("url_type") === "DOWNLOAD_URL";
};

const startAttachmentDownload = (webContents, url) => {
    if (!isAttachmentDownloadUrl(url)) {
        return false;
    }

    webContents.downloadURL(url);
    return true;
};

module.exports = {
    isAttachmentDownloadUrl,
    startAttachmentDownload
};
