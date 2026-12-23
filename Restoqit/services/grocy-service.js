const fetch = require('node-fetch');

async function grocyApiRequest(settings, endpoint) {
    if (!settings.grocy_url || !settings.grocy_api_key) {
        throw new Error('Grocy URL or API Key is not configured.');
    }
    const url = `${settings.grocy_url.replace(/\/+$/, '')}/api/${endpoint}`;
    const headers = {
        'GROCY-API-KEY': settings.grocy_api_key,
        'Accept': 'application/json'
    };
    try {
        const response = await fetch(url, { headers, timeout: 6000, redirect: 'error' });
        if (!response.ok) {
            throw new Error(`Grocy API error: ${response.statusText}`);
        }
        return await response.json();
    } catch (error) {
        console.error('Grocy read failed:', error.name);
        return null;
    }
}

async function grocyApiPostRequest(settings, endpoint, body) {
    if (!settings.grocy_url || !settings.grocy_api_key) {
        throw new Error('Grocy URL or API Key is not configured.');
    }
    const url = `${settings.grocy_url.replace(/\/+$/, '')}/api/${endpoint}`;
    const headers = {
        'GROCY-API-KEY': settings.grocy_api_key,
        'Accept': 'application/json',
        'Content-Type': 'application/json'
    };

    const response = await fetch(url, { 
        method: 'POST', timeout: 15000, redirect: 'error',
        headers: headers,
        body: JSON.stringify(body) 
    });

    if (!response.ok) {
        throw new Error(`Grocy API error (${response.status})`);
    }

    if (response.status === 204) {                                
        return { success: true };
    }
    return await response.json();
}

async function getAllShoppingLists(settings) {
    try {
        const shoppingLists = await grocyApiRequest(settings, 'objects/shopping_lists');
        return shoppingLists;
    } catch (error) {
        console.error('Error fetching shopping lists:', error);
        return null;
    }
}

async function getShoppingListItems(settings, shoppingListId, strict = false) {
    if (!shoppingListId) return [];
    try {
        const [items, products] = await Promise.all([
            grocyApiRequest(settings, `objects/shopping_list?query[]=shopping_list_id=${shoppingListId}`),
            grocyApiRequest(settings, 'objects/products')
        ]);

        if (!Array.isArray(items) || !Array.isArray(products)) {
            if (strict) throw new Error("Grocy shopping list unavailable");
            return [];
        }

        const productMap = new Map(products.map(p => [String(p.id), p]));

        return items.filter(item=>String(item.shopping_list_id)===String(shoppingListId)).map(item => ({
            ...item,
            product_name: productMap.get(String(item.product_id))?.name || 'Unknown Product'
        }));
    } catch (error) {
        console.error('Error fetching shopping list items:', error);
        if (strict) throw error;
        return [];
    }
}

function calendarDay(timezone, now = new Date()) {
    const parts = new Intl.DateTimeFormat('en-CA',{timeZone:timezone,year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(now);
    const v = Object.fromEntries(parts.map(p=>[p.type,p.value]));
    return `${v.year}-${v.month}-${v.day}`;
}
async function getVolatileStock(settings, timezone) {
                                                                                         
    const [stock, entries, products, locations] = await Promise.all([
        grocyApiRequest(settings, 'stock'), grocyApiRequest(settings, 'objects/stock'),
        grocyApiRequest(settings, 'objects/products'), grocyApiRequest(settings, 'objects/locations')
    ]);
    if (![stock,entries,products,locations].every(Array.isArray)) return null;
    const productMap = new Map(products.map(p=>[String(p.id),p]));
    const locationMap = new Map(locations.map(l=>[String(l.id),l]));
    const stockMap = new Map(stock.map(item=>[String(item.product_id),item]));
    const today = calendarDay(timezone);
    const soon = new Date(Date.parse(today+'T00:00:00Z')+7*86400000).toISOString().slice(0,10);
    const date = item=>String(item.best_before_date||'').slice(0,10);
    const details = entries.filter(item=>Number(item.amount)>0).map(item=>({ ...item,
        product_name:productMap.get(String(item.product_id))?.name || 'Unknown Product',
        location_name:locationMap.get(String(item.location_id))?.name || 'Unknown Location' }));
    const expired = details.filter(item=>/^\d{4}-\d{2}-\d{2}$/.test(date(item)) && date(item)<today);
    const expiring = details.filter(item=>/^\d{4}-\d{2}-\d{2}$/.test(date(item)) && date(item)>=today && date(item)<=soon);
                                                                                                             
    const lowStock = products.filter(p=>p.active===undefined||Number(p.active)===1).filter(p=>Number(p.no_own_stock)!==1).map(p=>({
        product_id:p.id, product_name:p.name, amount:Number(stockMap.get(String(p.id))?.amount_aggregated ?? stockMap.get(String(p.id))?.amount ?? 0), minimum:Number(p.min_stock_amount||0)
    })).filter(p=>p.amount<p.minimum);
    return {expired,expiring,lowStock};
}

async function addProductToShoppingList(settings, productId, listId) {
    if (!productId || !listId) return null;
    try {
        const parsedProductId = parseInt(productId, 10);
        const parsedListId = parseInt(listId, 10);

        const body = {
            "product_id": parsedProductId,
            "list_id": parsedListId,
            "product_amount": 1
        };
        return await grocyApiPostRequest(settings, 'stock/shoppinglist/add-product', body);
    } catch (error) {
        console.error('Grocy list write failed:', error.name);
        return null;
    }
}

async function consumeProduct(settings, productId, amount, stockId, spoiled = false, timezone, expectedBatch) {
    if (!productId || !Number.isFinite(amount) || amount<=0 || !stockId || !expectedBatch) throw new Error('A specific stock entry is required. Reload the page.');
    const entry = await grocyApiRequest(settings, `stock/entry/${stockId}`);
    if (!entry || String(entry.product_id)!==String(productId) || String(entry.stock_id)!==String(expectedBatch) || Number(entry.amount)!==amount || !entry.stock_id || String(entry.best_before_date||'').slice(0,10)>=calendarDay(timezone) || !/^\d{4}-\d{2}-\d{2}$/.test(String(entry.best_before_date||'').slice(0,10))) throw new Error('The expired stock entry changed. Reload and check Grocy.');
                                                                                              
    const body={amount,spoiled:Boolean(spoiled),stock_entry_id:String(entry.stock_id),location_id:Number(entry.location_id),exact_amount:true};
    const result=await grocyApiPostRequest(settings, `stock/products/${productId}/consume`,body);
                                                                                                    
    const removed=Array.isArray(result)?result.filter(r=>String(r.stock_id)===String(entry.stock_id)&&String(r.product_id)===String(productId)&&Number(r.amount)<0).reduce((a,r)=>a-Number(r.amount),0):0;
    if (Math.abs(removed-amount)>1e-8) throw new Error('Grocy did not confirm the full stock removal.');
    return result;
}

async function getWeatherData(apiKey, location, units) {
    if (!apiKey || !location) return null;
    const encodedLocation = encodeURIComponent(location);
    const url = `https://api.openweathermap.org/data/2.5/weather?q=${encodedLocation}&appid=${apiKey}&units=${units}`;

    try {
        const response = await fetch(url, {timeout:5000, redirect:'error'});
        if (response.ok) {
            const data = await response.json();
            return {
                temp: data.main.temp,
                description: data.weather[0].description,
                icon: `https://openweathermap.org/img/wn/${data.weather[0].icon}.png`
            };
        }
    } catch (error) {
        console.error("Could not fetch current weather data, attempting fallback.");
    }

    const forecastUrl = `https://api.openweathermap.org/data/2.5/forecast?q=${encodedLocation}&appid=${apiKey}&units=${units}`;
    try {
        const response = await fetch(forecastUrl, {timeout:5000, redirect:'error'});
        if (response.ok) {
            const data = await response.json();

            if (data.list && data.list.length > 0) {
                const forecast = data.list[0];
                return {
                    temp: forecast.main.temp,
                    description: forecast.weather[0].description,
                    icon: `https://openweathermap.org/img/wn/${forecast.weather[0].icon}.png`
                };
            }
        }
    } catch (error) {
        console.error("Could not fetch forecast weather data either.");
    }

    return null;
}

module.exports = { getVolatileStock, getWeatherData, getAllShoppingLists, getShoppingListItems, addProductToShoppingList, consumeProduct };
