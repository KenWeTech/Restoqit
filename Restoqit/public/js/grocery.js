(() => {
    'use strict';
    const $=id=>document.getElementById(id);
    const list=$('shopping-list-select'), container=$('grocery-list-items'), controls=$('shopping-controls');
    if(!list||!container||!controls)return;
    let worker; try { worker=navigator.serviceWorker; } catch {}
    const framed=window.self!==window.top;
    const allowed=controls.dataset.allowed==='1', target=controls.dataset.target, prefix=`restoqit-shopping-v1:${controls.dataset.user}:${target}:`;
    const read=(key,fallback)=>{try{return JSON.parse(localStorage.getItem(key))??fallback;}catch{return fallback;}};
    const save=(key,value)=>{try{localStorage.setItem(key,JSON.stringify(value));return true;}catch{status('Unable to save on this device. Free browser storage before continuing.');return false;}};
    const state=read(prefix+'state',{queue:[],drafts:{},store:'',enabled:false});
    let catalog=read(prefix+'catalog',null), items=[], history=allowed?read(prefix+'history',[]):[], selected=new Set(), busy=false, editing=null, draftKey=null, view='queue', loadId=0;
    let connected=false, syncing=false, locked=false, preparing=false, lastPrepared=0, currentListSaved=false, pageReady=snapshotReady();
    function snapshotReady(){return !!document.querySelector('meta[name="restoqit-offline"]');}
    async function checkPageReady(){try{if(!framed&&worker?.controller&&await caches.has('restoqit-pages-2.0.7'))pageReady=!!(await (await caches.open('restoqit-pages-2.0.7')).match('/grocery-list'));}catch{}connectivity();}
    const snapshot=!!document.querySelector('meta[name="restoqit-offline"]');
    const pageScope=document.querySelector('meta[name="restoqit-scope"]')?.content;
                                                                                                   
    function purgeLists(keep=[]){try{const keys=[];for(let i=0;i<localStorage.length;i++)keys.push(localStorage.key(i));for(const k of keys){if(!k?.startsWith(prefix))continue;const m=/^(?:list:|list-saved:|tapped-list-)(.+)$/.exec(k.slice(prefix.length));if(m&&!keep.includes(m[1]))localStorage.removeItem(k);}}catch{}}
    if(!snapshot)purgeLists([...list.options].map(o=>o.value));
    function accessChanged(){locked=true;setConnected(false);purgeLists();try{worker?.controller?.postMessage({type:'CLEAR_PRIVATE'});}catch{}items=[];currentListSaved=false;render();location.reload();}
    const canSubmit=()=>allowed&&connected&&!locked&&!syncing&&navigator.onLine!==false;
    const listCache=id=>prefix+'list:'+id;
    const listStamp=id=>prefix+'list-saved:'+id;
    const validItems=data=>Array.isArray(data?.groceryList);
    const ready=()=>Array.from(list.options).filter(o=>o.value).every(o=>Array.isArray(read(listCache(o.value),null)))&&(!allowed||!!read(prefix+'catalog',null));
    function connectivity(){const el=$('grocery-offline-status');const saved=read(listStamp(list.value),null);el.hidden=false;el.textContent=locked?'Account, connection or permissions changed. Reconnect and reload. Saved purchases are retained.':!connected?'Offline or unavailable · '+(currentListSaved?'Showing saved list'+(saved?' from '+new Date(saved).toLocaleString():'')+'. ':'No saved copy of this list. ')+(allowed?'Purchases can be queued; submission requires a connection.':''):ready()&&pageReady?'Offline ready · Grocery lists'+(allowed?' and purchase details':'')+' saved on this device.':ready()&&(!worker||framed)?'List data saved · Open Restoqit directly in a secure browser context for offline reopening.':ready()?'List data saved · Preparing offline page…':'Preparing offline grocery data…';if(allowed){$('purchase-submit-now').disabled=!canSubmit();if($('queue-dialog').open)updateSelection();}}
    function setConnected(value){connected=value;connectivity();}
    const persist=()=>save(prefix+'state',state);
    const mode=()=>allowed&&!locked&&$('shopping-mode').checked;
    const eq=(a,b)=>String(a)===String(b), n=x=>Number(x), fmt=x=>Number(x.toFixed(6)).toString(), money=x=>Number(x).toFixed(2);
    const make=(tag,text,cls)=>{const node=document.createElement(tag);if(text!==undefined)node.textContent=text;if(cls)node.className=cls;return node;};
    const button=(text,fn,cls='shopping-secondary')=>{const b=make('button',text,cls);b.type='button';b.addEventListener('click',fn);return b;};
    function status(text,where='shopping-status'){const el=$(where);if(el){el.textContent=text;el.hidden=!text;}}
    async function api(path,body){
        const controller=new AbortController(),timer=body?null:setTimeout(()=>controller.abort(),18000);
        try {
            const response=await fetch(path,{cache:'no-store',signal:controller.signal,headers:{'Accept':'application/json','X-Restoqit-Shopping':'1','X-Restoqit-CSRF':document.querySelector('meta[name="restoqit-csrf"]')?.content||'','X-Restoqit-Shopping-User':controls.dataset.user,'X-Restoqit-Shopping-Target':target,...(body?{'Content-Type':'application/json'}:{})},...(body?{method:'POST',body:JSON.stringify(body)}:{})});
            if([401,403,409].includes(response.status)){locked=true;setConnected(false);if(response.status===401 || (pageScope && response.headers.get('X-Restoqit-Offline-Scope') && response.headers.get('X-Restoqit-Offline-Scope')!==pageScope))accessChanged();}
            const data=await response.json();if(!response.ok)throw new Error(data.error||'Request failed');return data;
        } finally {if(timer)clearTimeout(timer);}
    }
    function product(id){return catalog?.products.find(p=>eq(p.id,id));}
    function factor(p,unit){if(eq(unit,p.qu_id_stock))return 1;const matches=catalog.conversions.filter(x=>eq(x.from_qu_id,unit)&&eq(x.to_qu_id,p.qu_id_stock));const m=matches.find(x=>eq(x.product_id,p.id))||matches.find(x=>x.product_id===null);if(m&&n(m.factor)>0)return n(m.factor);if(eq(unit,p.qu_id_purchase)&&n(p.qu_factor_purchase_to_stock)>0)return n(p.qu_factor_purchase_to_stock);return null;}
    function nameOf(rows,id,fallback='Not specified'){return rows?.find(x=>eq(x.id,id))?.name||fallback;}
    function fill(el,rows,value,blank){el.replaceChildren();if(blank!==undefined)el.add(new Option(blank,''));rows.forEach(x=>el.add(new Option(x.name,x.id)));if(value!==undefined&&value!==null){if(Array.from(el.options).some(o=>eq(o.value,value)))el.value=value;else if(value!==''&&blank!==undefined){el.add(new Option('Unavailable — select another',value));el.value=value;}}}
    function storeOptions(){if(!catalog)return;fill($('shopping-store'),catalog.stores,state.store,'Not specified');}
    function count(){if(!allowed)return;const q=state.queue.filter(x=>x.state!=='completed');$('shopping-count').textContent=q.length?`${q.length} queued${mode()?'':' · saved'}`:'';$('shopping-review').textContent=`Review purchases (${q.length})`;}
    function tap(item,li){const key=prefix+`tapped-list-${list.value}`,tapped=read(key,{});tapped[item.id]=!li.classList.contains('tapped');save(key,tapped);li.classList.toggle('tapped',tapped[item.id]);}
    function render(){container.replaceChildren();$('no-items-message').classList.toggle('hidden',items.length>0||!currentListSaved);const tapped=read(prefix+`tapped-list-${list.value}`,{});
        for(const item of items){const li=make('li',undefined,'grocery-item');li.dataset.id=item.id;const info=make('div',undefined,'item-info');const p=product(item.product_id);info.append(make('span',item.note||item.product_name||'Unknown Item','item-name'));let detail=`Quantity: ${item.amount||1}`;if(mode()&&p)detail+=` ${nameOf(catalog.units,p.qu_id_stock,'stock units')}`;const q=state.queue.filter(x=>eq(x.data.itemId,item.id)&&eq(x.data.listId,list.value)&&x.state!=='completed');if(mode()&&q.length)detail+=` · ${q.length} queued`;info.append(make('span',detail,'item-detail'));li.append(info);if(tapped[item.id])li.classList.add('tapped');
            if(mode()&&p&&n(p.no_own_stock)!==1&&n(p.enable_tare_weight_handling)!==1){const b=button('Purchase',()=>openPurchase(item),'');li.append(b);li.addEventListener('click',e=>{if(!e.target.closest('button'))openPurchase(item);});}else {li.addEventListener('click',()=>tap(item,li));if(mode())info.append(make('small','Checklist only'));}container.append(li);}
        count();
    }
    async function fetchList(cachedOnly=false){
        const id=list.value,token=++loadId;
        if(!id){items=[];currentListSaved=false;render();connectivity();return;}
        const cached=read(listCache(id),null);currentListSaved=Array.isArray(cached);items=currentListSaved?cached:[];render();connectivity();
        if(cachedOnly||navigator.onLine===false||locked){if(!currentListSaved)container.append(make('li','No saved copy of this grocery list.'));return;}
        try {const data=await api(`/api/grocery-list-items?list_id=${encodeURIComponent(id)}`);if(!validItems(data))throw new Error('Invalid list response');if(locked)return;save(listCache(id),data.groceryList);save(listStamp(id),new Date().toISOString());if(token!==loadId)return;items=data.groceryList;currentListSaved=true;render();if(!allowed&&!syncing)setConnected(true);else connectivity();}
        catch(e){if(token!==loadId)return;setConnected(false);if(!currentListSaved){$('no-items-message').classList.add('hidden');container.append(make('li','No saved copy of this grocery list.'));}}
    }
    async function prepareLists(){
        if(preparing||locked||navigator.onLine===false||Date.now()-lastPrepared<300000)return;
        preparing=true;let complete=true;
        try {for(const option of Array.from(list.options)){
            const id=option.value;if(!id||id===list.value&&currentListSaved||Date.now()-Date.parse(read(listStamp(id),0))<300000)continue;
            try{const data=await api(`/api/grocery-list-items?list_id=${encodeURIComponent(id)}`);if(!validItems(data)||locked)throw new Error('List unavailable');if(!save(listCache(id),data.groceryList)||!save(listStamp(id),new Date().toISOString()))complete=false;}
            catch{complete=false;break;}
        }} finally{preparing=false;if(complete)lastPrepared=Date.now();connectivity();}
    }
    async function sync(){
        if(busy||syncing||navigator.onLine===false)return;
        syncing=true;connectivity();
        let identityVerified=false;
        try{
            const identity=await api('/api/offline/status');
            if(pageScope && identity.scope!==pageScope){accessChanged();return;}
            if(!eq(identity.userId,controls.dataset.user)||identity.target!==target||identity.shoppingAllowed!==allowed){locked=true;setConnected(false);worker?.controller?.postMessage({type:'CLEAR_PRIVATE'});if(allowed){$('shopping-mode').disabled=true;$('shopping-panel').hidden=true;}items=[];currentListSaved=false;render();return;}
            locked=false;identityVerified=true;if(allowed){$('shopping-mode').disabled=false;$('shopping-panel').hidden=!mode();}
            if(allowed){
                const c=await api('/api/shopping/catalog');if(c.target!==target)throw new Error('Grocy connection changed. Reload the page.');
                                                                                            
                if(!$('purchase-dialog').open){catalog=c;save(prefix+'catalog',c);storeOptions();}
                const result=await api('/api/shopping/history');history=result.rows.filter(x=>x.target===target);save(prefix+'history',history);
                for(const h of history){const q=state.queue.find(x=>x.id===h.id);if(h.state==='sending')h.state='uncertain';if(h.state==='completed'){state.queue=state.queue.filter(x=>x.id!==h.id);}else if(q){if(!['queued','failed'].includes(q.state)||!['failed'].includes(h.state)){q.state=h.state;q.message=h.message;}}else if(['sending','uncertain','list_pending'].includes(h.state)){state.queue.push({id:h.id,data:h.data,state:h.state,message:h.message});}}
                for(const q of state.queue){if(q.state==='sending'&&!history.some(h=>h.id===q.id)){q.state='checking';q.message='Retry checks the original purchase ID before sending.';}}
                persist();render();if($('queue-dialog').open)renderQueue();status('');
            }
            setConnected(true);
            if(snapshot) $('offline-page-status')?.setAttribute('hidden','');
                                                                                                   
            await fetchList();
        }catch(e){setConnected(false);if(allowed)status(catalog?'Using saved product and store details.':'Connect to load shopping details.');if(identityVerified&&!locked){await fetchList();prepareLists();}}
        finally{syncing=false;connectivity();if(connected){prepareLists();checkPageReady();}}
    }
    function dateDefault(p){const days=n(p.default_best_before_days);if(days===-1)return '2999-12-31';const d=new Date();d.setDate(d.getDate()+(Number.isFinite(days)&&days>=0?days:0));return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;}
    const removable=q=>!!q&&['queued','failed'].includes(q.state);
    const entriesFor=item=>state.queue.filter(q=>eq(q.data.itemId,item.id)&&eq(q.data.listId,list.value)&&removable(q));
    let modalItem=null;
    function openPurchase(item,entry,forceNew=false){if(!catalog||busy||locked)return;
        modalItem=item||null;
        if(item&&!entry&&!forceNew){const saved=entriesFor(item);if(saved.length&&!state.drafts[`${list.value}:${item.id}`])entry=saved[0];}
        if(entry&&!removable(state.queue.find(q=>q.id===entry.id)))return status('Check this purchase in Review purchases before changing it.');
        const choices=item?entriesFor(item):[];
        const chooser=$('purchase-saved-entry');chooser.replaceChildren();
        for(const q of choices)chooser.add(new Option(`${q.data.quantity} ${q.data.unitName||''} · ${q.data.storeName||nameOf(catalog.stores,q.data.storeId)} · ${total(q.data)===null?'No price':money(total(q.data))}`,q.id));
        if(item)chooser.add(new Option('New purchase',''));
        chooser.value=entry?.id||'';$('purchase-saved-choice').hidden=!choices.length;
        $('purchase-queue').textContent=entry?'Save purchase details':'Add to Purchase Queue';
        $('purchase-clear-details').textContent='Clear purchase details';const p=product(entry?entry.data.productId:item.product_id);if(!p)return status('Product details unavailable.');editing=entry||null;draftKey=entry?'edit:'+entry.id:`${list.value}:${item.id}`;const d=state.drafts[draftKey]||entry?.data||{target,productId:p.id,itemId:item.id,listId:list.value,productName:p.name,listName:list.selectedOptions[0]?.textContent,requested:n(item.amount),unitId:p.qu_id_stock,quantity:fmt(Math.max(0,n(item.amount)-state.queue.filter(q=>eq(q.data.itemId,item.id)&&eq(q.data.listId,list.value)).reduce((a,q)=>a+n(q.data.quantity)*n(q.data.factor),0)))||'1',price:'',priceType:'unit',storeId:state.store||p.shopping_location_id||'',locationId:p.location_id,purchasedDate:dateDefault({default_best_before_days:0}),expiry:dateDefault(p),clearRemainder:false};
        if(!entry&&!state.drafts[draftKey]&&item.qu_id&&factor(p,item.qu_id)>0){d.unitId=item.qu_id;d.quantity=fmt(n(d.quantity)/factor(p,item.qu_id));}if(!state.drafts[draftKey]&&n(d.quantity)<=0)d.quantity='1';$('purchase-title').textContent=p.name;$('purchase-request').textContent=`Requested: ${d.requested} ${nameOf(catalog.units,p.qu_id_stock,'stock units')}`;
        const units=catalog.units.filter(u=>factor(p,u.id)>0);if(d.unitId&&!units.some(u=>eq(u.id,d.unitId)))return status('Saved unit is no longer available. Check Grocy conversion settings.');fill($('purchase-unit'),units,d.unitId);fill($('purchase-store'),catalog.stores,d.storeId,'Not specified');fill($('purchase-location'),catalog.locations,d.locationId,'Select location');$('purchase-quantity').value=d.quantity;$('purchase-price').value=d.price??'';$('purchase-price-type').value=d.priceType;$('purchase-date').value=d.purchasedDate||dateDefault({default_best_before_days:0});$('purchase-expiry').value=d.expiry;$('purchase-never').checked=d.expiry==='2999-12-31';$('purchase-expiry').disabled=$('purchase-never').checked;$('purchase-clear').checked=!!d.clearRemainder;state.drafts[draftKey]=d;persist();status('','purchase-error');preview();if(!$('purchase-dialog').open)$('purchase-dialog').showModal();$('purchase-dialog').querySelector('.shopping-dialog-body').scrollTop=0;
        const priceRef=$('purchase-last-price');priceRef.hidden=true;const openedKey=draftKey,showPrice=r=>{if(r&&draftKey===openedKey&&$('purchase-dialog').open&&r.lastPrice!==null){priceRef.textContent=`${canSubmit()?'Last Grocy price':'Last saved Grocy price'}: ${money(r.lastPrice)} / ${r.priceUnit||'unit'}`;priceRef.hidden=false;}};showPrice(read(prefix+'price:'+p.id,null));if(canSubmit())api('/api/shopping/product/'+p.id).then(r=>{save(prefix+'price:'+p.id,r);showPrice(r);}).catch(()=>{});
    }
    function clearPurchaseDetails(){
        if(busy||locked||!draftKey)return;
        const id=editing?.id, savedKey=draftKey;
        if(id&&!removable(state.queue.find(q=>q.id===id)))return status('Purchase status changed. Review it before clearing.','purchase-error');
        confirmAction('Clear purchase details',id?'Clear these details and remove this unsubmitted purchase from the queue? No Grocy stock will be changed.':'Clear the entered details for this item?',()=>{
            if(busy||locked||(id&&!removable(state.queue.find(q=>q.id===id))))return status('Purchase status changed. Review it before clearing.','purchase-error');
            const priorQueue=state.queue,priorDrafts={...state.drafts};
            if(id)state.queue=state.queue.filter(q=>q.id!==id);
            delete state.drafts[savedKey];
            if(!persist()){state.queue=priorQueue;state.drafts=priorDrafts;return status('Could not clear saved details on this device.','purchase-error');}
            if(id)selected.delete(id);
            editing=null;draftKey=null;modalItem=null;
            $('purchase-dialog').close();render();if($('queue-dialog').open)renderQueue();
        });
    }
    function fields(){const base=state.drafts[draftKey],p=product(base.productId);return {...base,quantity:$('purchase-quantity').value,unitId:$('purchase-unit').value,factor:factor(p,$('purchase-unit').value),price:$('purchase-price').value,priceType:$('purchase-price-type').value,storeId:$('purchase-store').value,locationId:$('purchase-location').value,purchasedDate:$('purchase-date').value,expiry:$('purchase-never').checked?'2999-12-31':$('purchase-expiry').value,clearRemainder:$('purchase-clear').checked,unitName:nameOf(catalog.units,$('purchase-unit').value),storeName:nameOf(catalog.stores,$('purchase-store').value),locationName:nameOf(catalog.locations,$('purchase-location').value)};}
    function total(d){return d.price===''||d.price==null?null:n(d.price)*(d.priceType==='unit'?n(d.quantity):1);}
    function preview(){const d=fields(),p=product(d.productId),a=n(d.quantity)*n(d.factor);$('purchase-preview').textContent=`Adds ${Number.isFinite(a)?fmt(a):'—'} ${nameOf(catalog.units,p.qu_id_stock,'stock units')} · Total: ${total(d)===null?'Not entered':money(total(d))}`;}
    function draft(){if(!draftKey)return;state.drafts[draftKey]=fields();persist();preview();}
    function key(){return globalThis.crypto?.randomUUID?.()||Array.from(crypto.getRandomValues(new Uint8Array(24)),x=>x.toString(16).padStart(2,'0')).join('');}
    function confirmAction(title,text,fn){$('shopping-confirm-title').textContent=title;$('shopping-confirm-text').textContent=text;$('shopping-confirm-yes').onclick=()=>{$('shopping-confirm').close();fn();};$('shopping-confirm').showModal();}
    function queueOpen(which){view=which;selected=new Set(state.queue.filter(x=>['queued','failed','list_pending','checking'].includes(x.state)).map(x=>x.id));renderQueue();$('queue-dialog').showModal();$('queue-dialog').querySelector('.shopping-dialog-body').scrollTop=0;}
    function renderQueue(){const rows=view==='history'?history.filter(x=>x.state==='completed'):state.queue;const root=$('queue-items');root.replaceChildren();$('queue-title').textContent=view==='history'?'Purchase history':'Review purchases';$('queue-actions').hidden=view==='history';$('queue-submit').hidden=view==='history';$('queue-remove').disabled=busy;$('queue-submit').disabled=busy;$('queue-all').disabled=busy;const groups=new Map();for(const q of rows){const store=q.data.storeName||nameOf(catalog?.stores,q.data.storeId);if(!groups.has(store))groups.set(store,[]);groups.get(store).push(q);}let sum=0,unknown=0;for(const [store,group] of groups){const head=make('div',undefined,'shopping-group');head.append(make('strong',store+' · '+money(group.reduce((a,q)=>a+(total(q.data)||0),0))));if(view!=='history'){const eligible=group.filter(q=>['queued','failed','list_pending','checking'].includes(q.state));head.append(button('Select store',()=>{eligible.forEach(q=>selected.add(q.id));renderQueue();}));}root.append(head);for(const q of group){const d=q.data,t=total(d);if(t===null)unknown++;else sum+=t;const row=make('div',undefined,'shopping-queue-row');if(view!=='history'&&['queued','failed','list_pending','checking'].includes(q.state)){const check=make('input');check.type='checkbox';check.checked=selected.has(q.id);check.disabled=busy;check.setAttribute('aria-label',`Select ${d.productName}`);check.onchange=()=>{check.checked?selected.add(q.id):selected.delete(q.id);updateSelection();};row.append(check);}const info=make('div',undefined,'shopping-queue-info');info.append(make('strong',d.productName),make('small',`${d.quantity} ${d.unitName||''} · ${t===null?'No price':money(t)} · ${d.listName||'List '+d.listId}`),make('small',`${q.state==='list_pending'?'Stock added — list update pending':q.state==='checking'?'Check submission':q.state==='sending'||q.state==='uncertain'?'Stock result needs verification':q.state==='completed'?'Imported':q.state==='failed'?'Failed':'Queued'}${q.message?' · '+q.message:''}`));row.append(info);if(view!=='history'&&!busy){const actions=make('div',undefined,'shopping-queue-actions');if(['queued','failed'].includes(q.state)){actions.append(button('Edit',()=>openPurchase(null,q)),button('Remove',()=>confirmAction('Remove purchase','Remove these saved purchase details? No Grocy stock will be changed.',()=>{state.queue=state.queue.filter(x=>x.id!==q.id);delete state.drafts['edit:'+q.id];persist();renderQueue();render();})));}if(['uncertain','sending'].includes(q.state)){actions.append(button('Resolve',()=>resolveDialog(q)));}if(q.state==='list_pending'){actions.append(button('List verified',()=>confirmAction('Verify list','Confirm only after checking and correcting the original shopping list in Grocy. Stock has already been added.',()=>resolve(q,'list-verified'))));}if(actions.childElementCount)row.append(actions);}root.append(row);}}
        $('queue-summary').textContent=`${rows.length} purchase${rows.length===1?'':'s'} · ${money(sum)}${unknown?` · ${unknown} without price`:''}`;if(!rows.length)root.append(make('p',view==='history'?'No imported purchases yet.':'No queued purchases.'));updateSelection();}
    function updateSelection(){const eligible=state.queue.filter(q=>['queued','failed','list_pending','checking'].includes(q.state));$('queue-all').checked=eligible.length>0&&eligible.every(q=>selected.has(q.id));$('queue-submit').textContent=`Submit selected purchases (${eligible.filter(q=>selected.has(q.id)).length})`;$('queue-submit').disabled=busy||!canSubmit()||!eligible.some(q=>selected.has(q.id));$('queue-remove').disabled=busy||!state.queue.some(q=>selected.has(q.id)&&['queued','failed'].includes(q.state));}
    function resolveDialog(q){confirmAction('Verify stock in Grocy','Check the Grocy stock journal for this purchase. If it was added, confirm here. If it was NOT added, use the separate Not added option.',()=>resolve(q,'stock-added'));const b=button('Verified: not added',()=>{$('shopping-confirm').close();confirmAction('Confirm no stock added','Only continue if you verified the purchase was not imported. Retrying an already imported purchase would duplicate stock.',()=>resolve(q,'not-added'));});b.id='resolve-not-added';$('shopping-confirm').querySelector('.shopping-actions').prepend(b);$('shopping-confirm').addEventListener('close',()=>b.remove(),{once:true});}
    async function resolve(q,decision){if(!canSubmit())return status('Reconnect before resolving purchases.','queue-status');try{const r=await api('/api/shopping/resolve',{key:q.id,decision});applyResult(q,r);persist();renderQueue();render();}catch(e){status(e.message,'queue-status');}}
    function applyResult(q,r,prior){if(r.state==='denied'){q.state=prior||q.state;q.message=r.message||'Permission denied.';return;}q.state=r.state||'uncertain';q.message=r.message||'';if(r.state==='completed'){state.queue=state.queue.filter(x=>x.id!==q.id);history=history.filter(x=>x.id!==q.id);history.unshift({...r,data:r.data||q.data});save(prefix+'history',history);try{localStorage.removeItem(listStamp(q.data.listId));}catch{}lastPrepared=0;selected.delete(q.id);}}
    async function submit(ids){if(busy||!mode()||!canSubmit())return status('Reconnect to submit saved purchases.','queue-status');busy=true;let done=0;renderQueue();for(const id of ids){if(!canSubmit())break;const q=state.queue.find(x=>x.id===id);if(!q||!['queued','failed','list_pending','checking'].includes(q.state))continue;const prior=q.state;status(`Submitting ${++done} of ${ids.length}…`,'queue-status');q.state=prior==='list_pending'?'list_pending':'sending';if(!persist()){q.state=prior;break;}try{const r=await api('/api/shopping/submit',{key:q.id,data:q.data});applyResult(q,r,prior);}catch(e){setConnected(false);q.state=prior==='list_pending'?'list_pending':'checking';q.message='Connection interrupted. Check purchase history before retrying.';persist();break;}persist();renderQueue();render();}busy=false;status('Submission finished. Review any remaining purchases.','queue-status'); if (window.restoDialog) window.restoDialog('Submission finished','Review any remaining purchases. Only confirmed imports have been removed from the queue.');renderQueue();await fetchList();await sync();}
    let wakeLock=null;async function wake(){if(wakeLock){await wakeLock.release().catch(()=>{});wakeLock=null;}if(allowed&&mode()&&$('shopping-awake').checked&&navigator.wakeLock&&document.visibilityState==='visible'){try{wakeLock=await navigator.wakeLock.request('screen');}catch{status('Screen wake lock unavailable.');}}}
    if(allowed){if(navigator.wakeLock){$('shopping-awake-row').hidden=false;$('shopping-awake').checked=!!state.awake;$('shopping-awake').onchange=()=>{state.awake=$('shopping-awake').checked;persist();wake();};document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible')wake();});}$('shopping-mode').checked=!!state.enabled;$('shopping-panel').hidden=!mode();$('shopping-mode').onchange=()=>{state.enabled=mode();persist();$('shopping-panel').hidden=!mode();render();wake();if(mode())sync();};$('shopping-store').onchange=()=>{state.store=$('shopping-store').value;persist();};storeOptions();$('shopping-review').onclick=()=>queueOpen('queue');$('shopping-history').onclick=()=>queueOpen('history');$('purchase-clear-details').onclick=clearPurchaseDetails;$('purchase-saved-entry').onchange=()=>{const item=modalItem,id=$('purchase-saved-entry').value;if(item)openPurchase(item,id?state.queue.find(q=>q.id===id):null,true);};$('purchase-form').oninput=e=>{if(e.target.id==='purchase-saved-entry')return;if($('purchase-never').checked){$('purchase-expiry').value='2999-12-31';$('purchase-expiry').disabled=true;}else {$('purchase-expiry').disabled=false;if($('purchase-expiry').value==='2999-12-31')$('purchase-expiry').value=dateDefault(product(state.drafts[draftKey].productId))==='2999-12-31'?'':dateDefault(product(state.drafts[draftKey].productId));}draft();};$('purchase-form').onsubmit=e=>{e.preventDefault();if(locked||busy)return status('Reconnect and reload to restore Shopping Mode access.','purchase-error');if(editing&&!removable(state.queue.find(q=>q.id===editing.id)))return status('Purchase status changed. Review it before saving.','purchase-error');const data=fields();if(!(n(data.quantity)>0)||!data.factor||!data.locationId||!data.expiry)return status('Enter valid purchase details.','purchase-error');const q={id:editing?.id||key(),data,state:'queued'};const previous=state.queue.slice();state.queue=state.queue.filter(x=>x.id!==q.id);state.queue.push(q);delete state.drafts[draftKey];if(!persist()){state.queue=previous;state.drafts[draftKey]=data;return status('Purchase could not be saved.','purchase-error');}$('purchase-dialog').close();render();if($('queue-dialog').open)renderQueue();if($('queue-dialog').open){selected.add(q.id);renderQueue();}if(e.submitter?.value==='now'&&canSubmit()){if(!$('queue-dialog').open)queueOpen('queue');submit([q.id]);}};$('queue-all').onchange=()=>{selected=new Set($('queue-all').checked?state.queue.filter(q=>['queued','failed','list_pending','checking'].includes(q.state)).map(q=>q.id):[]);renderQueue();};$('queue-remove').onclick=()=>confirmAction('Remove selected purchases','Remove selected unsubmitted purchase details? Imported stock is not changed.',()=>{state.queue=state.queue.filter(q=>!selected.has(q.id)||!['queued','failed'].includes(q.state));persist();renderQueue();render();});$('queue-submit').onclick=()=>submit([...selected]);document.querySelectorAll('[data-close]').forEach(b=>b.onclick=()=>$(b.dataset.close).close());window.addEventListener('storage',e=>{if(e.key===prefix+'state'&&!busy&&!$('purchase-dialog').open){Object.assign(state,read(prefix+'state',state));render();if($('queue-dialog').open)renderQueue();}});wake();}
    list.onchange=()=>{try{localStorage.setItem(prefix+'selectedListId',list.value);}catch{}fetchList();};let saved=list.dataset.default;try{saved=localStorage.getItem(prefix+'selectedListId')||saved;}catch{}if([...list.options].some(o=>eq(o.value,saved)))list.value=saved;
                                                                                                                                                  
    window.addEventListener('online',()=>sync());
    window.addEventListener('offline',()=>setConnected(false));
    document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible'&&!busy)sync();});
    let accessProbing=false;
    async function probeAccess(){
        if(!connected){sync();return;}
        if(accessProbing||busy||syncing||navigator.onLine===false)return;
        accessProbing=true;
        try {
            const identity=await api('/api/offline/status');
            if((pageScope && identity.scope!==pageScope)||!eq(identity.userId,controls.dataset.user)||identity.target!==target||identity.shoppingAllowed!==allowed){accessChanged();return;}
            if(!ready())prepareLists();if(!pageReady)checkPageReady();
        }catch{setConnected(false);}finally{accessProbing=false;}
    }
    setInterval(()=>{if(document.visibilityState==='visible')probeAccess();},15000);
    try { if(!framed)worker?.addEventListener('controllerchange',checkPageReady); } catch {}
    window.addEventListener('restoqit-offline-prepared',checkPageReady);
    fetchList(true);sync();
})();
