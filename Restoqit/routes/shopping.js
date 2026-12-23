const svc=require('../services/shopping-service');
const listAccess=require('../services/list-access');
const validKey=x=>typeof x==='string'&&/^[a-zA-Z0-9_-]{20,100}$/.test(x);
module.exports=function(router, auth, db) {
                                                                                              
    let tail=Promise.resolve();
    const serial=fn=>{const work=tail.then(fn,fn);tail=work.catch(()=>{});return work;};
    const guard=async(req,res,next)=>{
        try {
            const s=await db.get('SELECT * FROM settings WHERE id = 1');
            if(!svc.allowed(s,req.session.isAdmin,req.session.shoppingModeAllowed)) return res.status(403).json({error:'Shopping Mode permission denied.'});
            if(!s.grocy_url||!s.grocy_api_key) return res.status(409).json({error:'Grocy is not configured.'});
            const expectedUser=req.get('X-Restoqit-Shopping-User');
            if((expectedUser && expectedUser!==String(req.session.userId)) || (req.method!=='GET' && expectedUser!==String(req.session.userId))) return res.status(403).json({error:'Account changed. Reload Restoqit.'});
            if(req.get('X-Restoqit-Shopping-Target') && req.get('X-Restoqit-Shopping-Target')!==svc.target(s)) return res.status(409).json({error:'Grocy connection changed. Reload Restoqit.'});
            if(req.method!=='GET'&&req.get('X-Restoqit-Shopping')!=='1') return res.status(403).json({error:'Invalid request.'});
            req.shoppingSettings=s; res.set('Cache-Control','no-store'); next();
        } catch(e){next(e);}
    };
    const wrap=fn=>async(req,res)=>{try{await fn(req,res);}catch(e){console.error('Shopping Mode:',e.message);res.status(502).json({error:'Shopping operation could not be completed. Purchase details have been retained.'});}};
    const read=(key,user)=>db.get('SELECT * FROM shopping_purchases WHERE id = ? AND user_id = ?',[key,user]);
    const output=row=>({id:row.id,target:row.target,state:row.state,message:row.message,data:JSON.parse(row.payload),updatedAt:row.updated_at});
    const update=(key,state,message='',result=null,plan=null)=>db.run('UPDATE shopping_purchases SET state=?, message=?, result=COALESCE(?,result), list_plan=COALESCE(?,list_plan), updated_at=CURRENT_TIMESTAMP WHERE id=?',[state,message,result===null?null:JSON.stringify(result),plan===null?null:JSON.stringify(plan),key]);
    router.get('/api/shopping/catalog',auth,guard,wrap(async(req,res)=>res.json(await svc.catalog(req.shoppingSettings))));
    router.get('/api/shopping/product/:id',auth,guard,wrap(async(req,res)=>{
        const id=Number(req.params.id);if(!Number.isSafeInteger(id)||id<=0)return res.status(400).json({error:'Invalid product.'});
        const data=await svc.api(req.shoppingSettings,`stock/products/${id}`);
        res.json({lastPrice:data?.last_price??null,priceUnit:data?.quantity_unit_price?.name||data?.quantity_unit_stock?.name||''});
    }));
    router.get('/api/shopping/history',auth,guard,wrap(async(req,res)=>{
        const rows=await db.all('SELECT * FROM shopping_purchases WHERE user_id=? ORDER BY updated_at DESC',[req.session.userId]);
        res.json({rows:rows.map(output)});
    }));
    router.post('/api/shopping/submit',auth,guard,wrap(async(req,res)=>{
        const {key,data}=req.body||{};
        if(!validKey(key)||!data||typeof data!=='object') return res.status(400).json({error:'Invalid purchase.'});
        const user=req.session.userId;
        const result=await serial(async()=>{
                                                                                                
            const u=await db.get('SELECT id, isAdmin, shopping_mode_allowed, grocery_list_access FROM users WHERE id=?',[user]);
            const s=await db.get('SELECT * FROM settings WHERE id = 1');
            if(!u||!svc.allowed(s,u.isAdmin,u.shopping_mode_allowed)) return {state:'denied',message:'Shopping Mode permission denied.'};
            const t=svc.target(s);
            let row=await read(key,user);
            if(data.target!==t||(row&&row.target!==t)) return {state:'denied',message:'Grocy connection changed. Purchase not submitted.'};
            const purchaseData=row&&row.state!=='failed'?JSON.parse(row.payload):data;
            if(!listAccess.permits(u,s,purchaseData.listId)) return {state:'denied',message:'Grocery list access denied. Saved purchase retained.'};
            if(row&&['completed','uncertain','sending'].includes(row.state)) return output(row);
            if(row&&row.state==='list_pending') {
                try {await svc.applyList(s,JSON.parse(row.payload),JSON.parse(row.list_plan));await update(key,'completed');}
                catch(e){await update(key,'list_pending',e.message);}
                return output(await read(key,user));
            }
            let body,plan;
            try {
                body=svc.validate(await svc.catalog(s),data);
                const item=await svc.listRow(s,data);
                if(!item && listAccess.policy(u).mode!=='all') {
                    const previous=await db.all('SELECT * FROM shopping_purchases WHERE user_id=? ORDER BY updated_at DESC',[user]);
                    if(!previous.some(r=>{if(r.target!==t||r.state!=='completed')return false;const d=JSON.parse(r.payload);return ['listId','itemId','productId'].every(k=>String(d[k])===String(data[k]));})) throw Error('Shopping list entry no longer exists. Ask an administrator to verify it.');
                }
                                                                                                                                                              
                plan=svc.planList(item,data,body.amount);
            } catch(e){return {state:'failed',message:e.message};}
            if(row) {                                                                          
                const changed=await db.run("UPDATE shopping_purchases SET payload=?, state='sending', message='', list_plan=? WHERE id=? AND user_id=? AND state='failed'",[JSON.stringify(data),JSON.stringify(plan),key,user]);
                if(!changed.changes) return output(await read(key,user));
            } else {
                const claim=await db.run("INSERT OR IGNORE INTO shopping_purchases (id,user_id,target,payload,state,list_plan) VALUES (?,?,?,?, 'sending',?)",[key,user,t,JSON.stringify(data),JSON.stringify(plan)]);
                if(!claim.changes) return {state:'denied',message:'Purchase ID already exists. Refresh purchase history.'};
            }
            try {
                const booking=await svc.api(s,`stock/products/${Number(data.productId)}/add`,'POST',body);
                if (!Array.isArray(booking) || !booking.length || !booking.some(x=>x && x.transaction_id)) throw new Error('Grocy did not return a confirmed stock transaction.');
                await update(key,'list_pending','Stock added; updating list.',booking,plan);
            } catch(e) {
                                                                                                                
                                                                                                                                                                       
                const rejected=[401,403].includes(e.status);
                await update(key,rejected?'failed':'uncertain',rejected?e.message:'Stock result unknown. Verify Grocy stock journal before resolving.');
                return output(await read(key,user));
            }
            try {await svc.applyList(s,data,plan);await update(key,'completed');}
            catch(e){await update(key,'list_pending',e.message);}
            return output(await read(key,user));
        });
        res.json(result);
    }));
    router.post('/api/shopping/resolve',auth,guard,wrap(async(req,res)=>{
        const {key,decision}=req.body||{};
        if(!validKey(key)||!['stock-added','not-added','list-verified'].includes(decision)) return res.status(400).json({error:'Invalid resolution.'});
        const result=await serial(async()=>{
            const row=await read(key,req.session.userId);
            const s=await db.get('SELECT * FROM settings WHERE id = 1');
            const u=await db.get('SELECT id,isAdmin,shopping_mode_allowed,grocery_list_access FROM users WHERE id=?',[req.session.userId]);
            if(!u||!svc.allowed(s,u.isAdmin,u.shopping_mode_allowed)||!row||row.target!==svc.target(s)) return null;
            if(!listAccess.permits(u,s,JSON.parse(row.payload).listId)) return null;
            if(['sending','uncertain'].includes(row.state)&&decision!=='list-verified') await update(key,decision==='stock-added'?'list_pending':'failed',decision==='stock-added'?'Stock verified; retry list update only.':'No stock verified; safe to retry.');
            else if(row.state==='list_pending'&&decision==='list-verified') await update(key,'completed','List manually verified.');
            return output(await read(key,req.session.userId));
        });
        if(!result)return res.status(403).json({error:'Purchase not available.'});res.json(result);
    }));
};
