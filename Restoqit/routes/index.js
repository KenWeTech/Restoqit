const express = require('express');
const router = express.Router();
const bcrypt = require('bcrypt');
const crypto = require('node:crypto');
const security = require('../services/security');
const passwordVersion = hash => crypto.createHash('sha256').update(String(hash)).digest('hex');
const validId = v => (typeof v === 'number' || (typeof v === 'string' && /^\d+$/.test(v))) && Number.isSafeInteger(Number(v)) && Number(v) > 0;
const listAccess = require('../services/list-access');
const shoppingService = require('../services/shopping-service');
const shoppingTarget = shoppingService.target;
function offlineScope(req) { return crypto.createHash('sha256').update(String(req.sessionID) + ':' + req.session.userId + ':' + listAccess.revision(req.account) + ':' + shoppingTarget(req.accessSettings || {}) + ':' + shoppingService.allowed(req.accessSettings,req.account?.isAdmin,req.account?.shopping_mode_allowed)).digest('hex'); }
function markOfflinePage(res) { res.set('X-Restoqit-Offline-Page', '1'); }
const { db } = require('../database.js');
const { getVolatileStock, getWeatherData, getAllShoppingLists, getShoppingListItems, addProductToShoppingList, consumeProduct } = require('../services/grocy-service.js');

async function isAuthenticated(req, res, next) {
    if (!req.session.userId) {
        res.set('X-Restoqit-Offline-Reset', '1');
        return req.path.startsWith('/api/')
            ? res.status(401).json({ error: 'Authentication required.' })
            : res.redirect('/login');
    }
    try {
        const user = await db.get('SELECT id, username, isAdmin, shopping_mode_allowed, grocery_list_access, password FROM users WHERE id = ?', [req.session.userId]);
        if (!user || req.session.passwordVersion !== passwordVersion(user.password)) {
            res.set('X-Restoqit-Offline-Reset', '1');
            return req.session.destroy(() => {
                if (req.path.startsWith('/api/')) return res.status(401).json({ error: 'Authentication required.' });
                res.redirect('/login');
            });
        }
        req.account = user;
        req.accessSettings = await db.get("SELECT * FROM settings WHERE id = 1");
        res.locals.offlineScope = offlineScope(req);
        req.session.username = user.username;
        req.session.isAdmin = Boolean(user.isAdmin);
        req.session.shoppingModeAllowed = Boolean(user.shopping_mode_allowed);
        res.set('Cache-Control', 'no-store');
        res.set('X-Restoqit-Offline-Scope', offlineScope(req));
        return next();
    } catch (err) {
        return next(err);
    }
}

function isAdmin(req, res, next) {
    if (req.session.isAdmin) return next();
    return res.status(403).render('request-error',{error:'Permission denied.'});
}

function handleFlashMessages(req, res, next) {
    res.locals.message = req.session.message;
    delete req.session.message;
    next();
}

async function getGrocySettings(req, res, next) {
    try {
        const settings = await db.get("SELECT * FROM settings WHERE id = 1");
        if (!settings || !settings.grocy_url || !settings.grocy_api_key) {
            if (req.path.startsWith('/api/')) return res.status(409).json({error:'Grocy is not configured.'});
            if (req.path !== '/settings') {
                req.session.message = { type: 'error', text: 'Please configure your Grocy server URL and API key.' };
                return res.redirect('/settings');
            }
        }
        res.locals.settings = settings || {};
        res.locals.formatStockDate = value => {
            const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(value || ''));
            if (!m) return '';
            return settings?.date_format === 'MM-DD-YYYY' ? `${m[2]}-${m[3]}-${m[1]}` : settings?.date_format === 'DD-MM-YYYY' ? `${m[3]}-${m[2]}-${m[1]}` : m[0];
        };
        res.locals.checkInterval = Math.max(0, Number(settings?.check_interval ?? 300) || 0) * 1000;
        res.locals.timezone = req.app.locals.timezone;
        next();
    } catch (err) {
        console.error('Error fetching settings in middleware:', err.message);
        req.session.message = { type: 'error', text: 'Failed to load settings.' };
        res.locals.timezone = req.app.locals.timezone;
        if (req.path.startsWith('/api/')) return res.status(503).json({error:'Settings unavailable.'});
        return res.status(503).render('request-error',{error:'Settings unavailable.'});
    }
}

router.use(handleFlashMessages);
router.use(security.csrf);

router.get('/login', (req, res) => {
    res.set({'Cache-Control':'no-store','X-Restoqit-Offline-Reset':'1'});
    res.render('login', { error: null });
});

router.post('/login', security.loginLimit, async (req, res) => {
    res.set({'Cache-Control':'no-store','X-Restoqit-Offline-Reset':'1'});
    const { username, password } = req.body;
    if (typeof username !== 'string' || !security.validPassword(password)) return res.render('login', {error: 'Invalid username or password.'});
    try {
        const user = await db.get("SELECT * FROM users WHERE username = ?", [username]);
        if (!user) {
            return res.render('login', { error: 'Invalid username or password.' });
        }
        const match = await bcrypt.compare(password, user.password);
        if (match) {
            await new Promise((resolve,reject) => req.session.regenerate(err => err ? reject(err) : resolve()));
            req.session.userId = user.id;
            req.session.passwordVersion = passwordVersion(user.password);
            req.session.csrfToken = security.token();
            req.session.username = user.username;
            req.session.isAdmin = user.isAdmin;
            if (user.username === 'admin' && user.isAdmin && password === 'password' && !user.default_password_warning_suppressed) {
                req.session.showDefaultPasswordWarning = true;
                return res.redirect('/settings');
            }
            res.redirect('/');
        } else {
            res.render('login', { error: 'Invalid username or password.' });
        }
    } catch (err) {
        console.error('Login error:', err.message);
        res.render('login', { error: 'An error occurred during login. Please try again.' });
    }
});

router.get('/logout', (req, res) => {
    res.set({'Cache-Control':'no-store','X-Restoqit-Offline-Reset':'1'});
    req.session.destroy(err => {
        res.redirect('/login');
    });
});

async function renderGrocyPage(req, res, view, pageData = {}) {
    try {
        const settings = res.locals.settings;
        const [data, shoppingLists] = await Promise.all([
            getVolatileStock(settings, req.app.locals.timezone),
            getAllShoppingLists(settings)
        ]);
        
        if (!data) {
            return res.status(503).render('offline', { grocyUnavailable: true });
        }

        const showActions = settings.enable_stock_actions && 
                            (!settings.stock_actions_admin_only || (settings.stock_actions_admin_only && req.session.isAdmin));

        if (Array.isArray(shoppingLists)) markOfflinePage(res);
        res.render(view, { ...data, shoppingLists: listAccess.filter(req.account, settings, Array.isArray(shoppingLists)?shoppingLists:[]), showActions, ...pageData });
    } catch (error) {
        console.error("Error in renderGrocyPage:", error);
        req.session.message = { type: 'error', text: 'An unexpected error occurred while fetching Grocy data.' };
        res.redirect('/settings');
    }
}

router.get('/', isAuthenticated, getGrocySettings, async (req, res) => {
    const settings = res.locals.settings;

    if (!settings.grocy_url || !settings.grocy_api_key) {
        req.session.message = { type: 'error', text: 'Please configure your Grocy server URL and API key in settings.' };
        return res.redirect('/settings');
    }

    try {
        const lists = await getAllShoppingLists(settings);
        const visible = listAccess.filter(req.account, settings, Array.isArray(lists)?lists:[]);
        const chosen = visible.find(l=>Number(l.id)===Number(settings.default_shopping_list_id)) || visible[0];
        const [dashboardData, groceryList, weather] = await Promise.all([
            getVolatileStock(settings, req.app.locals.timezone),
            chosen ? getShoppingListItems(settings, chosen.id, true).catch(() => null) : Array.isArray(lists) ? [] : null,
            getWeatherData(settings.weather_api_key, settings.weather_location, settings.weather_units)
        ]);

        if (!dashboardData) {
            res.locals.message = { type: 'error', text: 'Could not connect to Grocy. The overview content will not be displayed.' };
            return res.status(503).render('overview', {
                expired: [],
                expiring: [],
                lowStock: [],
                groceryList: [],
                weather,
                pageTitle: 'Overview'
            });
        }

        if (Array.isArray(groceryList)) markOfflinePage(res);
        else res.status(503);
        res.render('overview', {
            ...dashboardData,
            groceryList: groceryList || [],
            groceryListAvailable: !!chosen,
            weather,
            pageTitle: 'Overview'
        });
    } catch (error) {
        console.error("Error on overview route:", error);
        req.session.message = { type: 'error', text: 'An unexpected error occurred.' };
        res.redirect('/settings');
    }
});

router.get('/expiring', isAuthenticated, getGrocySettings, (req, res) => {
    renderGrocyPage(req, res, 'expiring');
});

router.get('/expired', isAuthenticated, getGrocySettings, (req, res) => {
    renderGrocyPage(req, res, 'expired');
});

router.get('/low-stock', isAuthenticated, getGrocySettings, (req, res) => {
    renderGrocyPage(req, res, 'low-stock');
});

router.get('/grocery-list', isAuthenticated, getGrocySettings, async (req, res) => {
    const settings = res.locals.settings;
    try {
        const result = await getAllShoppingLists(settings);
        if (!Array.isArray(result)) return res.status(503).render('offline', { grocyUnavailable: true });
        const allLists = listAccess.filter(req.account, settings, result);
        markOfflinePage(res);
        const defaultShoppingListId = (allLists.find(l=>Number(l.id)===Number(settings.default_shopping_list_id)) || allLists[0])?.id || "";

        res.render('grocery-list', {
            shoppingLists: allLists,
            defaultShoppingListId,
            pageTitle: 'Grocery Lists',
            shoppingAllowed: shoppingService.allowed(settings, req.session.isAdmin, req.session.shoppingModeAllowed),
            shoppingUserId: req.session.userId,
            shoppingTarget: shoppingTarget(settings)
        });
    } catch (error) {
        req.session.message = { type: 'error', text: 'Error fetching grocery lists.' };
        res.redirect('/');
    }
});

                                                                       
router.get('/api/offline/status', isAuthenticated, async (req, res, next) => {
    try {
        const settings = await db.get('SELECT * FROM settings WHERE id = 1');
        res.json({ userId: req.session.userId, target: shoppingTarget(settings || {}), scope: offlineScope(req),
            shoppingAllowed: shoppingService.allowed(settings, req.session.isAdmin, req.session.shoppingModeAllowed) });
    } catch (error) { next(error); }
});

router.get('/api/grocery-list-items', isAuthenticated, getGrocySettings, async (req, res) => {
    const settings = res.locals.settings;
    if (req.get('X-Restoqit-Shopping-User') && String(req.session.userId) !== req.get('X-Restoqit-Shopping-User')) return res.status(403).json({ error: 'Account changed. Reload Restoqit.' });
    if (req.get('X-Restoqit-Shopping-Target') && shoppingTarget(settings) !== req.get('X-Restoqit-Shopping-Target')) return res.status(409).json({ error: 'Grocy connection changed. Reload Restoqit.' });
    const listId = Number(req.query.list_id);
    if (!Number.isSafeInteger(listId) || listId <= 0) return res.status(400).json({ error: 'Invalid shopping list.' });
    if (!listAccess.permits(req.account, settings, listId)) return res.status(403).json({error:'Grocery list access denied.'});
    res.set('Cache-Control', 'no-store');
    try {
        const groceryList = await getShoppingListItems(settings, listId, true);
        res.json({ groceryList });
    } catch (error) {
        console.error('API Error fetching grocery list items:', error);
        res.status(500).json({ error: 'Failed to fetch list items' });
    }
});

router.post('/api/stock/add-to-list', isAuthenticated, getGrocySettings, async (req, res) => {
    const settings = res.locals.settings;
    const { productId, listId } = req.body;
    if (!validId(productId) || !validId(listId)) return res.status(400).json({error:'Invalid product or list.'});
    if (!listAccess.permits(req.account,settings,listId)) return res.status(403).json({error:'Grocery list access denied.'});

                        
    const hasPermission = settings.enable_stock_actions && 
                          (!settings.stock_actions_admin_only || (settings.stock_actions_admin_only && req.session.isAdmin));
    
    if (!hasPermission) {
        return res.status(403).json({ error: 'Permission denied.' });
    }

    try {
        const result = await addProductToShoppingList(settings, productId, listId);
        if (result) {
            res.json({ success: true, message: 'Item added to list.' });
        } else {
            throw new Error('Failed to add item to list');
        }
    } catch (error) {
        console.error('API Error adding to shopping list:', error);
        res.status(500).json({ error: 'Failed to add item to list' });
    }
});

router.post('/api/stock/remove-spoiled', isAuthenticated, getGrocySettings, async (req, res) => {
    const settings = res.locals.settings;
    const { productId, amount, stockId, stockBatch } = req.body;

    const hasPermission = settings.enable_stock_actions && 
                          (!settings.stock_actions_admin_only || (settings.stock_actions_admin_only && req.session.isAdmin));
    
    if (!hasPermission) {
        return res.status(403).json({ error: 'Permission denied.' });
    }

    try {
                                                                                   
        const parsedAmount = Number(amount);
        if (!validId(productId) || !Number.isFinite(parsedAmount) || parsedAmount <= 0 || !validId(stockId) || typeof stockBatch !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(stockBatch) || stockBatch === 'default') return res.status(400).json({error:'Invalid stock item or amount.'});
        const parsedProductId = Number(productId);
        const parsedStockId = stockId ? Number(stockId) : null;

        const result = await consumeProduct(settings, parsedProductId, parsedAmount, parsedStockId, true, req.app.locals.timezone, stockBatch);
        
        res.json({ success: true, message: 'Item marked as spoiled.', result });
    } catch (error) {
        console.error('API Error marking item as spoiled:', error.message || error);
        res.status(502).json({ error: 'Could not confirm the stock change. Check Grocy before retrying.' });
    }
});

router.get('/settings', isAuthenticated, getGrocySettings, async (req, res) => {
    res.locals.showDefaultPasswordWarning = Boolean(req.session.isAdmin && req.session.username === 'admin' && req.session.showDefaultPasswordWarning);
    delete req.session.showDefaultPasswordWarning;
    try {
        const settings = await db.get("SELECT * FROM settings WHERE id = 1");

        if (req.session.isAdmin && !req.session.shoppingPermissionToken) req.session.shoppingPermissionToken = require('crypto').randomBytes(32).toString('hex');
        const users = req.session.isAdmin ? await db.all("SELECT id, username, isAdmin, shopping_mode_allowed, grocery_list_access FROM users") : [];

        const shoppingLists = req.session.isAdmin ? await getAllShoppingLists(settings) : [];

        res.render('settings', {
            settings: req.session.isAdmin ? (settings || {}) : {},
            users: users || [],
            shoppingPermissionToken: req.session.shoppingPermissionToken,
            currentUser: { id: req.session.userId, username: req.session.username },
            shoppingLists: Array.isArray(shoppingLists)?shoppingLists:[],
            listAccessAvailable: Array.isArray(shoppingLists),
            listAccessTarget: shoppingTarget(settings||{}),
            listPolicy: user => { const policy=listAccess.policy(user); return {...policy, ids:policy.target===shoppingTarget(settings||{})?policy.ids:[]}; },
            isAdmin: req.session.isAdmin
        });

    } catch (error) {
        console.error('Error on settings route:', error);
        res.render('settings', {
            settings: {},
            users: [],
            shoppingPermissionToken: req.session.shoppingPermissionToken,
            currentUser: { id: req.session.userId, username: req.session.username },
            shoppingLists: [],
            isAdmin: req.session.isAdmin
        });
    }
});

router.post('/settings/grocy', isAuthenticated, isAdmin, async (req, res) => {
    const { grocy_url, grocy_api_key, check_interval, default_shopping_list_id } = req.body;
    try {
        if (!security.validGrocyUrl(grocy_url) || typeof grocy_api_key !== 'string' || !grocy_api_key.trim() || !Number.isInteger(Number(check_interval)) || Number(check_interval)<0 || Number(check_interval)>86400 || (default_shopping_list_id && !validId(default_shopping_list_id))) throw new Error('Invalid Grocy settings');
        await db.run(
            `UPDATE settings SET grocy_url = ?, grocy_api_key = ?, check_interval = ?, default_shopping_list_id = ? WHERE id = 1`,
            [
                (grocy_url || '').trim().replace(/\/$/, ""),
                (grocy_api_key || '').trim(),
                check_interval,
                default_shopping_list_id
            ]
        );
        req.session.message = { type: 'success', text: 'Grocy settings saved successfully!' };
    } catch (err) {
        console.error('Grocy settings save error:', err.message);
        req.session.message = { type: 'error', text: 'Failed to save Grocy settings.' };
    }
    res.redirect('/settings');
});

router.post('/settings/weather', isAuthenticated, isAdmin, async (req, res) => {
    const { weather_api_key, weather_location, weather_units, date_format, time_format } = req.body;

    try {
        await db.run(
            `UPDATE settings SET weather_api_key = ?, weather_location = ?, weather_units = ?, date_format = ?, time_format = ? WHERE id = 1`,
            [
                (weather_api_key || '').trim(),
                (weather_location || '').trim(),
                weather_units,
                date_format,
                time_format
            ]
        );
        req.session.message = { type: 'success', text: 'Weather settings saved successfully!' };
    } catch (err) {
        req.session.message = { type: 'error', text: 'Failed to save Weather settings.' };
        console.error('Database update failed:', err.message);
    }
    res.redirect('/settings');
});

router.post('/settings/stock-actions', isAuthenticated, isAdmin, async (req, res) => {
    const { enable_stock_actions, stock_actions_admin_only } = req.body;
    try {
        await db.run(
            `UPDATE settings SET enable_stock_actions = ?, stock_actions_admin_only = ? WHERE id = 1`,
            [
                enable_stock_actions === 'on' ? 1 : 0,
                stock_actions_admin_only === 'admin' ? 1 : 0
            ]
        );
        req.session.message = { type: 'success', text: 'Stock action settings saved successfully!' };
    } catch (err) {
        console.error('Stock action settings save error:', err.message);
        req.session.message = { type: 'error', text: 'Failed to save stock action settings.' };
    }
    res.redirect('/settings');
});

router.post('/settings/user/list-access', isAuthenticated, isAdmin, async (req,res) => {
    try {
        if (!validId(req.body.user_id)) throw Error('Invalid user.');
        const settings=await db.get('SELECT * FROM settings WHERE id = 1');
        const lists=req.body.mode==='selected'?await getAllShoppingLists(settings):[];
                                                                                                       
        const ids=typeof req.body.list_ids==='string' && req.body.list_ids ? req.body.list_ids.split(',') : [];
                                                                         
        if(req.body.mode==='selected' && req.body.target!==shoppingTarget(settings||{})) throw Error('Grocy connection changed. Reload Settings.');
        const value=listAccess.serialize(req.body.mode,ids,settings,lists);
        const result=await db.run('UPDATE users SET grocery_list_access = ? WHERE id = ? AND isAdmin = 0',[value,Number(req.body.user_id)]);
        if(!result.changes) throw Error('Non-admin account not found.');
        req.session.message={type:'success',text:'Grocery list permissions saved.'};
    } catch(error) {req.session.message={type:'error',text:error.message};}
    res.redirect('/settings');
});

router.post('/settings/user/add', isAuthenticated, isAdmin, async (req, res) => {
    const { username, password, isAdmin } = req.body;
    if (typeof username !== 'string' || !username.trim() || username.length > 128 || !security.validPassword(password)) {
        req.session.message = { type: 'error', text: 'Username and password cannot be empty.' };
        return res.redirect('/settings');
    }
    const hashedPassword = await bcrypt.hash(password, 10);
    try {
        await db.run(
            "INSERT INTO users (username, password, isAdmin) VALUES (?, ?, ?)",
            [username, hashedPassword, isAdmin === 'true' ? 1 : 0]
        );
        req.session.message = { type: 'success', text: `User '${username}' created successfully!` };
    } catch (err) {
        req.session.message = { type: 'error', text: 'Username already exists.' };
    }
    res.redirect('/settings');
});

router.post('/settings/user/delete/:id', isAuthenticated, isAdmin, async (req, res) => {
    const userIdToDelete = parseInt(req.params.id, 10);

    if (userIdToDelete === req.session.userId) {
        req.session.message = { type: 'error', text: 'You cannot delete yourself.' };
        return res.redirect('/settings');
    }

    try {
        const adminCountRow = await db.get("SELECT COUNT(*) as adminCount FROM users WHERE isAdmin = 1");
        const userToDelete = await db.get("SELECT * FROM users WHERE id = ?", [userIdToDelete]);

        if (userToDelete && userToDelete.isAdmin && adminCountRow.adminCount <= 1) {
            req.session.message = { type: 'error', text: 'Cannot delete the last admin user.' };
            return res.redirect('/settings');
        }

        const result = await db.run("DELETE FROM users WHERE id = ?", [userIdToDelete]);
        if (result.changes === 0) {
            req.session.message = { type: 'error', text: 'User not found.' };
        } else {
            req.session.message = { type: 'success', text: 'User deleted successfully.' };
        }
    } catch (err) {
        req.session.message = { type: 'error', text: 'Error deleting user.' };
    }
    res.redirect('/settings');
});

                                                                                             
router.post('/settings/user/suppress-default-password-warning', isAuthenticated, isAdmin, async (req, res) => {
    try {
        const user = await db.get('SELECT * FROM users WHERE id = ?', [req.session.userId]);
        if (!user || user.username !== 'admin' || !user.isAdmin || !(await bcrypt.compare('password', user.password))) {
            return res.status(403).render('request-error', {error: 'No default administrator password warning to suppress.'});
        }
        const result = await db.run('UPDATE users SET default_password_warning_suppressed = 1 WHERE id = ? AND password = ? AND isAdmin = 1 AND username = ?', [user.id, user.password, 'admin']);
        if (!result.changes) return res.status(409).render('request-error', {error: 'Account changed. Sign in again.'});
        delete req.session.showDefaultPasswordWarning;
        res.redirect('/settings');
    } catch (error) {
        console.error('Default password warning preference could not be saved:', error.name);
        res.status(500).render('request-error', {error: 'Could not save your warning preference. Try again.'});
    }
});

router.post('/settings/user/change-password', isAuthenticated, async (req, res) => {
    const { current_password, new_password, confirm_password } = req.body;

    if (!security.validPassword(new_password) || !security.validPassword(current_password) || new_password !== confirm_password) {
        req.session.message = { type: 'error', text: 'New passwords do not match.' };
        return res.redirect('/settings');
    }

    try {
        const user = await db.get("SELECT * FROM users WHERE id = ?", [req.session.userId]);
        if (!user) {
            req.session.message = { type: 'error', text: 'An error occurred. Please try again.' };
            return res.redirect('/settings');
        }
        const match = await bcrypt.compare(current_password, user.password);

        if (!match) {
            req.session.message = { type: 'error', text: 'Incorrect current password.' };
            return res.redirect('/settings');
        }

        const hashedNewPassword = await bcrypt.hash(new_password, 10);
        await db.run("UPDATE users SET password = ?, default_password_warning_suppressed = 0 WHERE id = ?", [hashedNewPassword, req.session.userId]);
        req.session.passwordVersion = passwordVersion(hashedNewPassword);
        delete req.session.showDefaultPasswordWarning;
        req.session.message = { type: 'success', text: 'Password changed successfully!' };
    } catch (err) {
        console.error('Password change error:', err.message);
        req.session.message = { type: 'error', text: 'An error occurred. Please try again.' };
    }
    res.redirect('/settings');
});


router.post('/settings/shopping-mode', isAuthenticated, isAdmin, async (req, res) => {
    try {
        if (!req.session.shoppingPermissionToken || req.body.csrf !== req.session.shoppingPermissionToken) return res.status(403).render('request-error',{error:'Invalid request. Reload Settings.'});
        await db.run('UPDATE settings SET enable_shopping_mode = ? WHERE id = 1', [req.body.enable_shopping_mode === 'on' ? 1 : 0]);
        req.session.message = { type: 'success', text: 'Shopping Mode settings saved successfully!' };
    } catch (err) {
        console.error('Shopping Mode settings save error:', err.message);
        req.session.message = { type: 'error', text: 'Failed to save Shopping Mode settings.' };
    }
    res.redirect('/settings');
});

router.post('/settings/shopping-access', isAuthenticated, isAdmin, async (req, res) => {
    try {
        if (!req.session.shoppingPermissionToken || req.body.csrf !== req.session.shoppingPermissionToken) return res.status(403).render('request-error',{error:'Invalid request. Reload Settings.'});
        const id = Number(req.body.user_id);
        if (!Number.isSafeInteger(id) || id <= 0) return res.status(400).render('request-error',{error:'Invalid user.'});
        const result = await db.run('UPDATE users SET shopping_mode_allowed = ? WHERE id = ? AND isAdmin = 0', [req.body.allowed === 'on' ? 1 : 0, id]);
        if (!result.changes) return res.status(404).render('request-error',{error:'Non-admin account not found.'});
        req.session.message = { type: 'success', text: 'Shopping Mode permission saved.' };
    } catch (err) {
        req.session.message = { type: 'error', text: 'Could not save Shopping Mode permission.' };
    }
    res.redirect('/settings');
});
require('./shopping')(router, isAuthenticated, db);

module.exports = router;
