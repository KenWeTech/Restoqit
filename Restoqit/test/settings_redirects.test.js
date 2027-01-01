const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const path = require('node:path');
const fs = require('node:fs');
const express = require('express');
const session = require('express-session');
const bodyParser = require('body-parser');

const dataDir = path.join(__dirname, '..', 'data');
const dbFile = path.join(dataDir, 'restoqit.db');
if (fs.existsSync(dbFile)) fs.unlinkSync(dbFile);

const { db, initializeDB } = require('../database.js');
const routes = require('../routes/index.js');

function extractCsrf(html) {
    const m =
        html.match(/name="(?:_csrf|csrf)"[^>]*value="([^"]+)"/) ||
        html.match(/value="([^"]+)"[^>]*name="(?:_csrf|csrf)"/);
    return m ? m[1] : null;
}

class CookieClient {
    constructor(baseUrl) {
        this.baseUrl = baseUrl;
        this.cookies = new Map();
    }

    cookieHeader() {
        return Array.from(this.cookies.entries())
            .map(([k, v]) => `${k}=${v}`)
            .join('; ');
    }

    storeCookies(headers) {
        const setCookies = headers.getSetCookie ? headers.getSetCookie() : [];
        for (const sc of setCookies) {
            const pair = sc.split(';')[0];
            const idx = pair.indexOf('=');
            if (idx > 0) {
                this.cookies.set(pair.slice(0, idx).trim(), pair.slice(idx + 1).trim());
            }
        }
    }

    async request(method, reqPath, formData = null) {
        const headers = {};
        const cookie = this.cookieHeader();
        if (cookie) headers.Cookie = cookie;
        let body;
        if (formData) {
            headers['Content-Type'] = 'application/x-www-form-urlencoded';
            body = new URLSearchParams(formData).toString();
        }
        const res = await fetch(`${this.baseUrl}${reqPath}`, {
            method,
            headers,
            body,
            redirect: 'manual',
        });
        this.storeCookies(res.headers);
        const text = await res.text();
        return { status: res.status, location: res.headers.get('location'), text };
    }

    async login(username, password) {
        const page = await this.request('GET', '/login');
        const csrf = extractCsrf(page.text);
        assert.ok(csrf, 'expected CSRF token on /login');
        return this.request('POST', '/login', { _csrf: csrf, username, password });
    }
}

let server;
let baseUrl;
const unhandledRejections = [];
const uncaughtExceptions = [];

function onUnhandledRejection(err) {
    unhandledRejections.push(err);
}

function onUncaughtException(err) {
    uncaughtExceptions.push(err);
}

test.before(async () => {
    process.on('unhandledRejection', onUnhandledRejection);
    process.on('uncaughtException', onUncaughtException);

    await initializeDB();

    const app = express();
    app.set('view engine', 'ejs');
    app.set('views', path.join(__dirname, '..', 'views'));
    app.use(bodyParser.urlencoded({ extended: false }));
    app.use(bodyParser.json());
    app.use(
        session({
            secret: 'test-session-secret-with-more-than-32-chars',
            resave: false,
            saveUninitialized: false,
        })
    );
    app.use('/', routes);

    server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address();
    baseUrl = `http://127.0.0.1:${addr.port}`;
});

test.after(async () => {
    process.off('unhandledRejection', onUnhandledRejection);
    process.off('uncaughtException', onUncaughtException);
    if (server) {
        await new Promise((resolve) => server.close(resolve));
    }
    await new Promise((resolve) => db.close(() => resolve()));
    if (fs.existsSync(dbFile)) fs.unlinkSync(dbFile);
});

test('POST /settings/user/change-password with wrong current_password does not double-redirect or crash', async () => {
    const admin = new CookieClient(baseUrl);
    const loginAdmin = await admin.login('admin', 'password');
    assert.equal(loginAdmin.status, 302);

    const adminSettings = await admin.request('GET', '/settings');
    const adminCsrf = extractCsrf(adminSettings.text);
    const addRes = await admin.request('POST', '/settings/user/add', {
        _csrf: adminCsrf,
        username: 'bob',
        password: 'bobpassword123',
    });
    assert.equal(addRes.status, 302);
    assert.equal(addRes.location, '/settings');

    const bob = new CookieClient(baseUrl);
    const loginBob = await bob.login('bob', 'bobpassword123');
    assert.equal(loginBob.status, 302);

    const bobSettings = await bob.request('GET', '/settings');
    assert.equal(bobSettings.status, 200);
    const bobCsrf = extractCsrf(bobSettings.text);
    assert.ok(bobCsrf);

    const wrongPwRes = await bob.request('POST', '/settings/user/change-password', {
        _csrf: bobCsrf,
        current_password: 'wrong-current-password',
        new_password: 'newpassword123',
        confirm_password: 'newpassword123',
    });
    assert.equal(wrongPwRes.status, 302);
    assert.equal(wrongPwRes.location, '/settings');

    // Allow any async unhandled rejection from Express 4 to surface.
    await new Promise((r) => setTimeout(r, 50));
    assert.equal(unhandledRejections.length, 0, `unexpected unhandledRejection: ${unhandledRejections[0]}`);
    assert.equal(uncaughtExceptions.length, 0, `unexpected uncaughtException: ${uncaughtExceptions[0]}`);

    const afterSettings = await bob.request('GET', '/settings');
    assert.equal(afterSettings.status, 200);
    assert.match(afterSettings.text, /Incorrect current password\./);
});

test('POST /settings/user/change-password succeeds with valid current_password', async () => {
    const bob = new CookieClient(baseUrl);
    const loginBob = await bob.login('bob', 'bobpassword123');
    assert.equal(loginBob.status, 302);

    const settingsPage = await bob.request('GET', '/settings');
    const csrf = extractCsrf(settingsPage.text);

    const okRes = await bob.request('POST', '/settings/user/change-password', {
        _csrf: csrf,
        current_password: 'bobpassword123',
        new_password: 'bobnewpassword456',
        confirm_password: 'bobnewpassword456',
    });
    assert.equal(okRes.status, 302);
    assert.equal(okRes.location, '/settings');

    await new Promise((r) => setTimeout(r, 50));
    assert.equal(unhandledRejections.length, 0);

    const after = await bob.request('GET', '/settings');
    assert.match(after.text, /Password changed successfully!/);

    const bobRelogin = new CookieClient(baseUrl);
    const reloginRes = await bobRelogin.login('bob', 'bobnewpassword456');
    assert.equal(reloginRes.status, 302);
    assert.notEqual(reloginRes.location, '/login');
});

test('POST /settings/user/change-password handles missing user row cleanly without crashing', async () => {
    const bob = new CookieClient(baseUrl);
    await bob.login('bob', 'bobnewpassword456');
    const settingsPage = await bob.request('GET', '/settings');
    const csrf = extractCsrf(settingsPage.text);

    const origGet = db.get.bind(db);
    let selectUserCalls = 0;
    db.get = async (sql, params) => {
        if (typeof sql === 'string' && sql.includes('SELECT * FROM users WHERE id = ?')) {
            selectUserCalls += 1;
            return undefined;
        }
        return origGet(sql, params);
    };

    try {
        const res = await bob.request('POST', '/settings/user/change-password', {
            _csrf: csrf,
            current_password: 'bobnewpassword456',
            new_password: 'anotherpassword789',
            confirm_password: 'anotherpassword789',
        });
        assert.equal(res.status, 302);
        assert.equal(res.location, '/settings');
        assert.equal(selectUserCalls, 1);
    } finally {
        db.get = origGet;
    }

    await new Promise((r) => setTimeout(r, 50));
    assert.equal(unhandledRejections.length, 0);
    assert.equal(uncaughtExceptions.length, 0);
});

test('POST /settings/user/delete/:id rejecting deletion of last admin does not double-redirect or crash', async () => {
    const admin = new CookieClient(baseUrl);
    await admin.login('admin', 'password');
    const settingsPage = await admin.request('GET', '/settings');
    const csrf = extractCsrf(settingsPage.text);

    const origGet = db.get.bind(db);
    db.get = async (sql, params) => {
        if (typeof sql === 'string' && sql.includes('COUNT(*) as adminCount')) {
            return { adminCount: 1 };
        }
        if (typeof sql === 'string' && sql.includes('SELECT * FROM users WHERE id = ?')) {
            return { id: 999, username: 'sole-admin', isAdmin: 1 };
        }
        return origGet(sql, params);
    };

    try {
        const res = await admin.request('POST', '/settings/user/delete/999', {
            _csrf: csrf,
        });
        assert.equal(res.status, 302);
        assert.equal(res.location, '/settings');
    } finally {
        db.get = origGet;
    }

    await new Promise((r) => setTimeout(r, 50));
    assert.equal(unhandledRejections.length, 0);
    assert.equal(uncaughtExceptions.length, 0);

    const after = await admin.request('GET', '/settings');
    assert.equal(after.status, 200);
    assert.match(after.text, /Cannot delete the last admin user\./);
});
