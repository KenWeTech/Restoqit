const crypto = require('node:crypto');
const token = () => crypto.randomBytes(32).toString('hex');
function csrf(req,res,next) {
    if (!req.session.csrfToken) req.session.csrfToken = token();
    res.locals.csrfToken = req.session.csrfToken;
    res.set('Cache-Control','no-store');
    if (['GET','HEAD','OPTIONS'].includes(req.method)) return next();
    const supplied = req.get('X-Restoqit-CSRF') || req.body?._csrf;
    const expected = req.session.csrfToken;
    if (typeof supplied === 'string' && Buffer.byteLength(supplied,'utf8') === Buffer.byteLength(expected,'utf8') && crypto.timingSafeEqual(Buffer.from(supplied,'utf8'),Buffer.from(expected,'utf8'))) return next();
    if (req.path.startsWith('/api/')) return res.status(403).json({error:'Invalid request token. Reload Restoqit and try again.'});
    return res.status(403).render('request-error',{error:'Invalid request token. Reload Restoqit and try again.'});
}
function validPassword(value) { return typeof value === 'string' && value.length > 0 && Buffer.byteLength(value,'utf8') <= 72; }
function validGrocyUrl(value) {
    try { const u=new URL(value); return ['http:','https:'].includes(u.protocol) && !u.username && !u.password && !u.search && !u.hash; } catch { return false; }
}
function trustProxyHops(value, secureCookie) {
    if (value === undefined) return secureCookie === 'true' ? 1 : 0;
    if (typeof value !== 'string' || !/^\d+$/.test(value) || !Number.isSafeInteger(Number(value))) {
        throw new Error('TRUST_PROXY_HOPS must be a non-negative safe integer.');
    }
    return Number(value);
}
const attempts=new Map();
function loginLimit(req,res,next) {
    const now=Date.now(), ip=req.ip;
    for(const [key,row] of attempts) if(row.until<=now) attempts.delete(key);
    let row=attempts.get(ip);
    if(!row) { if(attempts.size>=10000) return res.status(429).render('login',{error:'Too many login attempts. Try again later.'}); row={count:0,until:now+15*60*1000}; attempts.set(ip,row); }
    if(row.count>=15) return res.status(429).render('login',{error:'Too many login attempts. Try again in 15 minutes.'});
    row.count++; next();
}
                                                                            
                                                                          
function responseHeaders(req,res,next) {
    res.set({'X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer','Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; img-src 'self' data: https://openweathermap.org; connect-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'"});
    next();
}
function sessionCookieOptions(secureCookie) {
    const secure=secureCookie==='true';
                                                                               
                                                                                
    return {secure,httpOnly:true,sameSite:secure?'none':'lax'};
}
module.exports={csrf,token,validPassword,validGrocyUrl,loginLimit,trustProxyHops,responseHeaders,sessionCookieOptions};
