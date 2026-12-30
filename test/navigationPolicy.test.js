const test = require("node:test");
const assert = require("node:assert/strict");
const { resolveLink, getChatDeepLink, createInternalMatcher } = require("../src/navigationPolicy");

test("preserves escaping, parameters and fragments and unwraps only Google redirect links", () => {
    const target = "https://example.test/a%2Fb?x=a%26b%3Dc&source=chat&uct=keep&usg=a+b#p%23q";
    const encoded = encodeURIComponent(target);
    for (const link of [
        target,
        "https://www.google.com/url?q=" + encoded + "&source=chat&usg=extra",
        "https://www.google.com/url?sa=D&url=" + encoded + "&uct=extra"
    ]) assert.equal(resolveLink(link).href, target);
    for (const link of [
        "https://www.google.com/url/other?q=" + encoded,
        "https://www.google.com.example.test/url?q=" + encoded,
        "http://www.google.com/url?q=" + encoded
    ]) assert.equal(resolveLink(link).href, link);
});

test("rejects ambiguous or non-web destinations, including wrapped values", () => {
    const wrapper = "https://www.google.com/url?";
    for (const value of [
        "", "about:blank", "data:text/plain,plain", "javascript:void(0)", "file:///tmp/test",
        "gchat://chat.google.com/", "mailto:name@example.test", "https:example.test", "//example.test",
        "https://user@example.test/", "https://@example.test/", "https://bad\nhost.test/",
        "https://example.test:bad/", "https:///example.test/", "https:\\example.test",
        wrapper + "q=relative", wrapper + "q=https://example.test&url=https://other.test",
        wrapper + "q=https://example.test&q=https://example.test"
    ]) {
        assert.equal(resolveLink(value), null, value);
        assert.equal(resolveLink(wrapper + "q=" + encodeURIComponent(value)), null, value);
    }
    for (const value of [null, undefined, {}, ["https://example.test/"]]) assert.equal(resolveLink(value), null);
});

test("recognizes Chat, Google sign-in and both generations of Workspace SAML callbacks", () => {
    const internal = createInternalMatcher();
    for (const url of [
        "https://chat.google.com/room/1", "https://mail.google.com/chat", "https://mail.google.com/chat/u/0#dm",
        "https://accounts.google.com/ServiceLogin", "https://accounts.youtube.com/accounts/SetSID",
        "https://mail.google.com/ServiceLogin?service=dynamite",
        "https://mail.google.com/accounts/SetOSID?authuser=1&continue=https%3A%2F%2Fchat.google.com",
        "https://accounts.google.com/samlrp/acs?rpid=sample", "https://accounts.google.com/samlrp/sample/acs",
        "https://accounts.google.com/oidcrp/sample/cb", "https://www.google.com/acs",
        "https://www.google.com/a/example.test/acs", "https://www.google.com/a/example.test/ServiceLogin"
    ]) assert.ok(internal(new URL(url)), url);
    for (const url of [
        "http://chat.google.com/", "https://chat.google.com:8080/", "https://mail.google.com/chatty",
        "https://accounts.google.com.example.test/", "https://example.test/?to=accounts.youtube.com",
        "https://example.test/accounts/SetOSID?authuser=0&continue=https%3A%2F%2Fchat.google.com",
        "https://mail.google.com/accounts/SetOSID?continue=https://chat.google.com.example.test/",
        "https://mail.google.com/ServiceLoginOther", "https://www.google.com/a/example.test/acs/other",
        "https://meet.google.com/abc-defg-hij", "https://www.google.com/search"
    ]) assert.equal(internal(new URL(url)), false, url);
});

test("NO_REDIRECT_URL matches exact origins and path segments across a provider chain", () => {
    const internal = createInternalMatcher(" , idp.example.test, https://MFA.example.test:8443/login/," +
        "sso.example.test/cas,http://localhost:9000,*.example.test,https://user@ignored.test," +
        "https://ignored.test/?a=1,ftp://ignored.test,https://ignored.test/#a," +
        "ignored.test/signin/..,ignored.test/login/%2e%2e,");
    for (const url of [
        "https://idp.example.test/start", "https://mfa.example.test:8443/login",
        "https://mfa.example.test:8443/login/more?next=x#step", "https://sso.example.test/cas",
        "http://localhost:9000/auth"
    ]) assert.ok(internal(new URL(url)), url);
    for (const url of [
        "http://idp.example.test/", "https://sub.idp.example.test/", "https://idp.example.test.other.test/",
        "https://other.test/?next=idp.example.test", "https://mfa.example.test/login",
        "https://mfa.example.test:8443/login-old", "https://sso.example.test/cas/../elsewhere",
        "https://ignored.test/", "https://other.example.test/"
    ]) assert.equal(internal(new URL(url)), false, url);
});

test("gchat accepts only Chat deep links and preserves destination data", () => {
    const target = "mail.google.com/chat/u/1?x=a%26b#room/one";
    assert.equal(getChatDeepLink(["app", "--flag", "gchat://" + target]), "https://" + target);
    assert.equal(getChatDeepLink(["gchat://chat.google.com/dm/1"]), "https://chat.google.com/dm/1");
    for (const value of [
        null, "https://chat.google.com/", "gchat:/chat.google.com/", "gchat:///chat.google.com/",
        "gchat://mail.google.com/mail", "gchat://mail.google.com/chatty", "gchat://accounts.google.com/",
        "gchat://chat.google.com.example.test/", "gchat://user@chat.google.com/", "gchat://chat.google.com:444/",
        "gchat://mail.google.com/chat/../mail", "gchat://example.test/?to=https://chat.google.com"
    ]) assert.equal(getChatDeepLink(["app", value]), null, value);
});
