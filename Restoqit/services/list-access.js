const crypto = require('node:crypto');
const {target} = require('./shopping-service');
const validId = x => (typeof x === 'number' || (typeof x === 'string' && /^\d+$/.test(x))) && Number.isSafeInteger(Number(x)) && Number(x)>0;
function policy(user) {
    if (user?.isAdmin || user?.grocery_list_access == null) return {mode:'all',ids:[]};
    try {
        const v=JSON.parse(user.grocery_list_access);
        if (v.mode==='selected' && typeof v.target==='string' && Array.isArray(v.ids) && v.ids.every(validId)) return {mode:'selected',target:v.target,ids:[...new Set(v.ids.map(Number))].sort((a,b)=>a-b)};
        if (v.mode==='none') return {mode:'none',ids:[]};
    } catch {}
    return {mode:'none',ids:[]};                                            
}
function permits(user, settings, id) {
    if(!validId(id)) return false;
    const p=policy(user);
    return p.mode==='all' || (p.mode==='selected' && p.target===target(settings) && p.ids.includes(Number(id)));
}
function filter(user,settings,lists) { return lists.filter(l=>permits(user,settings,l.id)); }
function serialize(mode,ids,settings,lists) {
    if(mode==='all') return null;
    if(mode==='none') return JSON.stringify({mode:'none'});
    if(mode!=='selected' || !Array.isArray(lists)) throw Error('Shopping lists unavailable or invalid access mode.');
    if(!Array.isArray(ids)) ids=ids===undefined?[]:[ids];
    if(!ids.length || !ids.every(validId)) throw Error('Select at least one valid grocery list, or choose No grocery list access.');
    const unique=[...new Set(ids.map(Number))].sort((a,b)=>a-b);
    if(!unique.every(id=>lists.some(l=>Number(l.id)===id))) throw Error('A selected grocery list no longer exists. Reload Settings.');
    return JSON.stringify({mode:'selected',target:target(settings),ids:unique});
}
const revision = user => crypto.createHash('sha256').update(JSON.stringify(policy(user))).digest('hex');
module.exports={policy,permits,filter,serialize,revision};
