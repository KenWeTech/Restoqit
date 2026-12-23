const express = require('express');
const session = require('express-session');
const bodyParser = require('body-parser');
const path = require('path');
const http = require('http');
const crypto = require('node:crypto');
const security = require('./services/security');

require('dotenv').config();

const app = express();
const PORT = process.env.PORT || 8686;

app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));

                                                                                    
try {
    app.set('trust proxy', security.trustProxyHops(process.env.TRUST_PROXY_HOPS, process.env.SECURE_COOKIE));
} catch (error) {
    console.error('[Configuration] ' + error.message);
    process.exit(1);
}
const bonjour = require('bonjour')();
const { initializeDB } = require('./database.js');
app.disable('x-powered-by');
app.use(security.responseHeaders);
const configuredSecret = process.env.SESSION_SECRET;
const sessionSecret = configuredSecret && configuredSecret.length >= 32 && configuredSecret !== 'a_very_secret_key_for_restoqit' ? configuredSecret : crypto.randomBytes(48).toString('hex');
if (sessionSecret !== configuredSecret) console.warn('[Security] Set a strong SESSION_SECRET; using a random process-local secret.');

app.locals.timezone = process.env.APP_TIMEZONE || Intl.DateTimeFormat().resolvedOptions().timeZone;
try { new Intl.DateTimeFormat('en-US',{timeZone:app.locals.timezone}); } catch { console.warn('[Settings] Invalid APP_TIMEZONE; using system timezone.'); app.locals.timezone=Intl.DateTimeFormat().resolvedOptions().timeZone; }

app.use(express.static(path.join(__dirname, 'public')));
app.use(bodyParser.urlencoded({ extended: false, limit: '64kb', parameterLimit: 100 }));
app.use(bodyParser.json({limit: '64kb'}));

app.use(session({
    secret: sessionSecret,
    resave: false,
    saveUninitialized: false,
    cookie: security.sessionCookieOptions(process.env.SECURE_COOKIE) 

}));

app.get('/offline.html', (req, res) => {
    res.render('offline');
});

let serverInstance;

async function startServer() {
    try {

        await initializeDB();

        const routes = require('./routes/index.js');
        app.use('/', routes);
        app.use((err, req, res, next) => {
            if (res.headersSent) return next(err);
            res.set('Cache-Control','no-store');
            console.error('[Request error]', err.name);
            const code = err.status === 413 ? 413 : err.status === 400 ? 400 : 500;
            if (req.path.startsWith('/api/')) return res.status(code).json({error:'Request could not be completed.'});
            res.status(code).render('request-error', {error:'Request could not be completed.'});
        });

        serverInstance = http.createServer(app).listen(PORT, () => {
            console.log(`HTTP server running on port ${PORT}`);
            if (process.send) {
                process.send('server-ready');
            }
            try {
                const service = bonjour.publish({
                    name: 'Restoqit Web Server',
                    type: 'http',
                    port: PORT,
                    protocol: 'tcp',
                    host: 'restoqit.local'
                });
                service.on('up', () => {
                    console.log(`[mDNS] HTTP service 'Restoqit Web Server' is up and discoverable at http://restoqit.local:${PORT}`);
                });
                service.on('error', (err) => {
                    console.error(`[mDNS Error] Failed to publish HTTP service: ${err.message}`);
                });
            } catch (e) {
                console.error(`[mDNS Error] Exception while trying to publish HTTP service: ${e.message}`);
            }
        });
    } catch (error) {
        console.error('Failed to start the server due to a database error:', error);
        process.exit(1);
    }
}

startServer();

process.on('SIGTERM', () => {
    console.log('[Server Shutdown] Stopping mDNS service...');
    bonjour.unpublishAll();
    bonjour.destroy();
    serverInstance.close(() => {
        console.log('Server closed.');
        process.exit(0);
    });
});

process.on('SIGINT', () => {
    console.log('[Server Shutdown] Stopping mDNS service...');
    bonjour.unpublishAll();
    bonjour.destroy();
    serverInstance.close(() => {
        console.log('Server closed.');
        process.exit(0);
    });
});

