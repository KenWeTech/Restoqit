const fetch = require('node-fetch');
const crypto = require('crypto');
const target = settings => crypto.createHash('sha256').update(String(settings.grocy_url || '').replace(/\/+$/, '')).digest('hex');
const same = (a,b) => String(a) === String(b);
const numeric = n => (typeof n==='number' || (typeof n==='string' && n.trim()!=='')) && Number.isFinite(Number(n));
const positive = n => numeric(n) && Number(n) > 0;
const id = n => numeric(n) && Number.isSafeInteger(Number(n)) && Number(n)>0;
const round = n => Number(n.toFixed(9));
const active = x => x.active === undefined || Number(x.active) === 1;
async function api(settings, endpoint, method='GET', body) {
    const response = await fetch(`${settings.grocy_url.replace(/\/+$/, '')}/api/${endpoint}`, {
        method, timeout: 15000, redirect: 'error', headers: {'GROCY-API-KEY': settings.grocy_api_key, Accept:'application/json', 'Content-Type':'application/json'},
        ...(body === undefined ? {} : {body: JSON.stringify(body)})
    });
    if (!response.ok) { const error = new Error(`Grocy returned HTTP ${response.status}`); error.status = response.status; throw error; }
    if (response.status === 204) return null;
    const text = await response.text();
    return text ? JSON.parse(text) : null;
}
async function array(settings, endpoint) {
    const value = await api(settings, endpoint);
    if (!Array.isArray(value)) throw new Error('Unexpected Grocy response.');
    return value;
}
async function catalog(settings) {
    const [products, units, stores, locations, conversions] = await Promise.all([
        array(settings,'objects/products'), array(settings,'objects/quantity_units'), array(settings,'objects/shopping_locations'), array(settings,'objects/locations'),
        array(settings,'objects/quantity_unit_conversions_resolved').catch(()=>[])
    ]);
    return {target:target(settings), products:products.filter(active).map(p=>({id:p.id,name:p.name,qu_id_stock:p.qu_id_stock,qu_id_purchase:p.qu_id_purchase,qu_factor_purchase_to_stock:p.qu_factor_purchase_to_stock,location_id:p.location_id,shopping_location_id:p.shopping_location_id,default_best_before_days:p.default_best_before_days,no_own_stock:p.no_own_stock,enable_tare_weight_handling:p.enable_tare_weight_handling})), units:units.map(({id,name})=>({id,name})), stores:stores.filter(active).map(({id,name})=>({id,name})), locations:locations.filter(active).map(({id,name})=>({id,name})), conversions:conversions.map(({product_id,from_qu_id,to_qu_id,factor})=>({product_id,from_qu_id,to_qu_id,factor}))};
}
function factorFor(c,p,unit) {
    if (same(unit,p.qu_id_stock)) return 1;
    const matches = c.conversions.filter(x=>same(x.from_qu_id,unit)&&same(x.to_qu_id,p.qu_id_stock));
    const match = matches.find(x=>same(x.product_id,p.id)) || matches.find(x=>x.product_id===null);
    if (match && positive(match.factor)) return Number(match.factor);
    if (same(unit,p.qu_id_purchase)&&positive(p.qu_factor_purchase_to_stock)) return Number(p.qu_factor_purchase_to_stock);
    return null;
}
function validate(c,d) {
    if (!d || !id(d.productId)||!id(d.listId)||!id(d.itemId)||!id(d.unitId)||!positive(d.quantity)) throw new Error('Invalid product, list, unit or quantity.');
    const p=c.products.find(x=>same(x.id,d.productId));
    if (!p || Number(p.no_own_stock)===1 || Number(p.enable_tare_weight_handling)===1) throw new Error('This product requires Grocy’s own purchase workflow.');
    const f=factorFor(c,p,d.unitId);
    if (!f || !positive(d.factor) || Math.abs(f-Number(d.factor))>1e-9) throw new Error('Quantity conversion changed or is unavailable. Refresh purchase details.');
    const amount=round(Number(d.quantity)*f);
    if (!positive(amount)) throw new Error('Invalid stock amount.');
    const price=d.price===''||d.price===null?null:Number(d.price);
    if (price!==null&&(!numeric(d.price)||!Number.isFinite(price)||price<0)) throw new Error('Invalid price.');
    if (!['unit','total'].includes(d.priceType)) throw new Error('Invalid price type.');
    if (d.storeId && !c.stores.some(x=>same(x.id,d.storeId))) throw new Error('Store no longer exists.');
    if (!c.locations.some(x=>same(x.id,d.locationId))) throw new Error('Select a valid storage location.');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d.expiry||'') || !Number.isFinite(Date.parse(d.expiry)) || new Date(d.expiry).toISOString().slice(0,10)!==d.expiry) throw new Error('Select a valid best before date.');
    const body={amount,best_before_date:d.expiry,location_id:Number(d.locationId),transaction_type:'purchase'};
    if(d.purchasedDate) {
        if(!/^\d{4}-\d{2}-\d{2}$/.test(d.purchasedDate)||!Number.isFinite(Date.parse(d.purchasedDate))||new Date(d.purchasedDate).toISOString().slice(0,10)!==d.purchasedDate) throw new Error('Select a valid purchase date.');
        body.purchased_date=d.purchasedDate;
    }
    if(d.storeId) body.shopping_location_id=Number(d.storeId);
    if(price!==null) body.price=round(d.priceType==='total'?price/amount:price/f);
    return body;
}
async function listRow(settings,d) {
    const rows=await array(settings,`objects/shopping_list?query[]=${encodeURIComponent('id='+Number(d.itemId))}`);
    const row=rows.find(r=>same(r.id,d.itemId));
    if(row&&(!same(row.product_id,d.productId)||!same(row.shopping_list_id,d.listId))) throw new Error('Shopping list entry changed.');
    return row;
}
function planList(row,d,amount) {
    if(!row) return {before:0,after:0};
    const before=Number(row.amount);
    if(!Number.isFinite(before)||before<0) throw new Error('Invalid current list quantity.');
    return {before,after:d.clearRemainder===true?0:Math.max(0,round(before-amount))};
}
async function applyList(settings,d,plan) {
    const row=await listRow(settings,d);
    const now=row?Number(row.amount):0;
    if(Math.abs(now-plan.after)<1e-8) return;
    if(Math.abs(now-plan.before)>1e-8) throw new Error('List quantity changed; check it in Grocy before resolving.');
    if(plan.after===0) await api(settings,`objects/shopping_list/${Number(d.itemId)}`,'DELETE');
    else await api(settings,`objects/shopping_list/${Number(d.itemId)}`,'PUT',{amount:plan.after});
}
module.exports={target,api,catalog,factorFor,validate,listRow,planList,applyList};

                                                                         
module.exports.allowed = (settings, isAdmin, granted) => Boolean(settings?.enable_stock_actions && (settings.enable_shopping_mode ?? 1) && (isAdmin || granted));
