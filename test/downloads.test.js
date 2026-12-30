const test = require("node:test");
const assert = require("node:assert/strict");
const {
    isAttachmentDownloadUrl,
    startAttachmentDownload
} = require("../src/downloads");

const attachmentUrl = "https://chat.google.com/get_attachment_url?url_type=DOWNLOAD_URL&attachment_id=123";

test("recognizes Google Chat attachment download URLs", () => {
    assert.equal(isAttachmentDownloadUrl(attachmentUrl), true);
    assert.equal(isAttachmentDownloadUrl("https://chat.google.com/room/abc"), false);
    assert.equal(isAttachmentDownloadUrl(), false);
});

test("starts an attachment download in the existing web contents", () => {
    const downloadedUrls = [];
    const webContents = {
        downloadURL: (url) => downloadedUrls.push(url)
    };

    assert.equal(startAttachmentDownload(webContents, attachmentUrl), true);
    assert.deepEqual(downloadedUrls, [attachmentUrl]);
});

test("does not start a download for a regular Chat URL", () => {
    const webContents = {
        downloadURL: () => assert.fail("downloadURL should not be called")
    };

    assert.equal(startAttachmentDownload(webContents, "https://chat.google.com/room/abc"), false);
});

test("matches the attachment endpoint and a single download type, independent of order", () => {
    assert.ok(isAttachmentDownloadUrl("https://chat.google.com/u/0/api/get_attachment_url?id=1&url_type=DOWNLOAD_URL"));
    for (const url of [
        "https://chat.google.com/room?next=get_attachment_url?url_type=DOWNLOAD_URL",
        "https://chat.google.com/not_get_attachment_url?url_type=DOWNLOAD_URL",
        "https://chat.google.com/get_attachment_url?url_type=DOWNLOAD_URL_OTHER",
        attachmentUrl + "&url_type=VIEW", attachmentUrl.replace(".com/", ".com.example.test/"),
        attachmentUrl.replace("https:", "http:")
    ]) assert.equal(isAttachmentDownloadUrl(url), false, url);
});
