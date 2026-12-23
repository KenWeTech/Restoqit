document.addEventListener('DOMContentLoaded', () => {

                                                                                              
    const modalQueue = [];
    let dialog;
    function showNext() {
        if (!modalQueue.length || dialog?.open) return;
        const item = modalQueue.shift();
        if (!dialog) {
            dialog = document.createElement('dialog'); dialog.className='shopping-dialog app-dialog';
            dialog.setAttribute('aria-labelledby','app-dialog-title');
            dialog.innerHTML='<h2 id="app-dialog-title"></h2><p class="app-dialog-text"></p><div class="shopping-actions"><button type="button" class="shopping-secondary" data-cancel>Cancel</button><button type="button" class="shopping-secondary" data-extra hidden></button><button type="button" data-ok>OK</button></div>';
            document.body.append(dialog);
        }
        dialog.querySelector('h2').textContent=item.title;
        dialog.querySelector('p').textContent=item.text;
        const cancel=dialog.querySelector('[data-cancel]'), ok=dialog.querySelector('[data-ok]');
        const extra=dialog.querySelector('[data-extra]');
        cancel.hidden=!item.confirm; cancel.textContent=item.options.cancelLabel || 'Cancel';
        ok.textContent=item.options.okLabel || (item.confirm?'Confirm':'OK');
        extra.hidden=!item.options.extraLabel; extra.textContent=item.options.extraLabel || '';
        extra.onclick=()=>dialog.close('extra');
        dialog.returnValue='';
        cancel.onclick=()=>dialog.close('cancel'); ok.onclick=()=>dialog.close('ok');
        dialog.onclose=()=>{item.resolve(dialog.returnValue==='extra' ? 'extra' : dialog.returnValue==='ok');showNext();};
        dialog.showModal(); (item.confirm?cancel:ok).focus();
    }
    window.restoDialog = (title,text,confirm=false,options={}) => new Promise(resolve=>{modalQueue.push({title,text,confirm,options,resolve});showNext();});
    for (const msg of document.querySelectorAll('[data-modal-message]')) {
        const text=msg.textContent.trim(); msg.hidden=true;
        if (!document.querySelector('meta[name="restoqit-offline"]')) window.restoDialog(msg.dataset.modalMessage==='error'?'Error':'Success',text);
    }
    const defaultWarningForm = document.getElementById('default-password-warning-form');
    if (defaultWarningForm) {
        window.restoDialog('Default administrator password',
            'The default administrator password is still in use. We recommend changing it, especially before exposing Restoqit to other networks. Dismissing this warning does not make the account more secure.',
            true, {cancelLabel:'Not now', extraLabel:"Don't show again", okLabel:'Change password'})
            .then(result=>{
                if (result === 'extra') defaultWarningForm.requestSubmit();
                else if (result === true) document.getElementById('current_password')?.focus();
            });
    }
    let validationDialogOpen=false;
    document.addEventListener('invalid', event=>{
        event.preventDefault();
        if (validationDialogOpen) return;
        validationDialogOpen=true;
        const field=event.target;
        window.restoDialog('Check your input',field.validationMessage).then(()=>{validationDialogOpen=false;field.focus();});
    },true);
    document.addEventListener('submit', async event=>{
        const form=event.target;
        if (!form.dataset.confirm || form.dataset.confirmed==='1') return;
        event.preventDefault();
        if (await window.restoDialog('Confirm',form.dataset.confirm,true)) {form.dataset.confirmed='1';form.requestSubmit();delete form.dataset.confirmed;}
    });
    const menuToggle = document.getElementById('menu-toggle');
    const sidebar = document.querySelector('.sidebar');
    const mainContent = document.querySelector('.main-content');

    if (menuToggle && sidebar) {
        menuToggle.addEventListener('click', () => {
            sidebar.classList.toggle('is-open');

            if (window.innerWidth >= 768) {
                mainContent.classList.toggle('sidebar-is-open');
            }
        });
    }

    const clockElement = document.getElementById('clock');
    if (clockElement) {
        const updateClock = () => {
            const now = new Date();

            const dateFormat = clockElement.dataset.dateFormat || 'YYYY-MM-DD';
            const timeFormat = clockElement.dataset.timeFormat || 'HH:mm';
            const timeZone = clockElement.dataset.timezone;

            const options = (timeZone && timeZone.trim()) ? { timeZone: timeZone.trim() } : {};

                                                                  
            const parts = new Intl.DateTimeFormat('en-US', {
                year: 'numeric',
                month: '2-digit',
                day: '2-digit',
                ...options
            }).formatToParts(now);

            const dateParts = {};
            parts.forEach(p => {
                if (p.type !== 'literal') dateParts[p.type] = p.value;
            });

            const { year, month, day } = dateParts;

            let dateString = '';
            switch (dateFormat) {
                case 'YYYY-MM-DD':
                    dateString = `${year}-${month}-${day}`;
                    break;
                case 'MM-DD-YYYY':
                    dateString = `${month}-${day}-${year}`;
                    break;
                case 'DD-MM-YYYY':
                    dateString = `${day}-${month}-${year}`;
                    break;
                default:
                    dateString = now.toLocaleDateString('en-US', options);
            }

            let timeString = '';
            if (timeFormat === 'hh:mm AM/PM') {
                timeString = now.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: true, ...options });
            } else {
                timeString = now.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', ...options });
            }

            clockElement.textContent = `${dateString} | ${timeString}`;
        };
        updateClock();
        setInterval(updateClock, 1000);
    }

    const offlineSnapshot = document.querySelector('meta[name="restoqit-offline"]');
    const offlineNotice = document.getElementById('offline-page-status');
    if (location.pathname === '/logout' && document.querySelector('.offline-container')) {
        const notice = document.querySelector('.offline-container p');
        if (notice) notice.textContent = 'Saved page copies cleared. Reconnect to finish signing out of the server. Your purchase drafts remain saved on this device.';
    }
    if (offlineSnapshot && offlineNotice && location.pathname !== '/grocery-list') {
        const saved = new Date(offlineSnapshot.content);
        offlineNotice.textContent = 'Offline · Saved ' + (Number.isNaN(saved.getTime()) ? 'previously' : saved.toLocaleString()) + '. Reconnect to refresh.';
        offlineNotice.hidden = false;
    }
    if (offlineSnapshot) {
        document.querySelectorAll('.btn-add-list,.btn-remove-spoiled').forEach(b => { b.disabled = true; b.title = 'Reconnect to change stock'; });
        if (location.pathname !== '/grocery-list') window.addEventListener('online', () => location.reload());
    }
    if (window.location.pathname === '/' && !offlineSnapshot) {
        const checkInterval=Number(document.querySelector('[data-check-interval]')?.dataset.checkInterval ?? 0);
        if (checkInterval > 0) {
            setTimeout(() => {
                window.location.reload();
            }, checkInterval);
        }
    }

                                                                                              
    const pageScope=document.querySelector('meta[name="restoqit-scope"]')?.content;
    if(pageScope && location.pathname!=='/grocery-list') {
        let probing=false;
        async function checkAccess(){
            if(probing || navigator.onLine===false)return;
            probing=true;
            try {
                const r=await fetch('/api/offline/status',{cache:'no-store',signal:typeof AbortSignal.timeout==='function'?AbortSignal.timeout(8000):undefined});
                const changed=r.status===401 || (r.ok && (await r.json()).scope!==pageScope);
                if(changed){try{navigator.serviceWorker?.controller?.postMessage({type:'CLEAR_PRIVATE'});}catch{}location.reload();}
            }catch{}finally{probing=false;}
        }
        window.addEventListener('online',checkAccess);
        document.addEventListener('visibilitychange',()=>{if(!document.hidden)checkAccess();});
        window.addEventListener('pageshow',checkAccess);
        setInterval(()=>{if(!document.hidden)checkAccess();},15000);
    }
    for(const form of document.querySelectorAll('.list-access-form')) {
        const mode=form.querySelector('[name="mode"]'), options=form.querySelector('.list-access-options');
        const refresh=()=>{options.hidden=mode.value!=='selected';};
        mode.addEventListener('change',refresh);refresh();
        form.addEventListener('submit',e=>{
            const checked=[...options.querySelectorAll('input:checked')].map(x=>x.value);
            if(mode.value==='selected'&&!checked.length){e.preventDefault();window.restoDialog('Grocery list permissions','Select at least one grocery list, or choose No grocery list access.');return;}
            form.querySelector('[name="list_ids"]').value=checked.join(',');
        });
    }

                                            
    function escapeHtml(str) {
        return String(str ?? '')
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;');
    }

    const toggleButton = document.getElementById('dark-mode-toggle');
    const body = document.body;
    let currentTheme; try {currentTheme=localStorage.getItem('theme');} catch {}

                                                            
    const updateToggleUI = () => {
        if (!toggleButton) return;
        const isDark = body.classList.contains('dark-mode');
                                                     
        toggleButton.textContent = isDark ? '☀️' : '🌙';
    };

                                      
    if (currentTheme === 'dark-mode' || currentTheme === 'dark') {
        body.classList.add('dark-mode');
    }

                                                         
    updateToggleUI();

                          
    if (toggleButton) {
        toggleButton.addEventListener('click', (e) => {
            e.preventDefault();
            body.classList.toggle('dark-mode');
            
            const isDark = body.classList.contains('dark-mode');
            try {localStorage.setItem('theme', isDark ? 'dark-mode' : 'light');} catch {}

                                                           
            updateToggleUI();
        });
    }

                                                                                                                
    let worker; try { if(window.self===window.top)worker=navigator.serviceWorker; } catch {}
    if (worker) {
        const register = async () => {
            try {
                const prepare = () => {
                    if (offlineSnapshot || !['/','/grocery-list','/expired','/expiring','/low-stock'].includes(location.pathname) || !worker.controller) return;
                    const channel = new MessageChannel();
                    channel.port1.onmessage = () => { channel.port1.close(); window.dispatchEvent(new Event('restoqit-offline-prepared')); };
                    worker.controller.postMessage({type:'PREPARE_PAGE'}, [channel.port2]);
                };
                worker.addEventListener('controllerchange', prepare);
                const registration = await worker.register('/service-worker.js', {updateViaCache:'none'});
                await worker.ready;
                if (!offlineSnapshot && ['/','/grocery-list','/expired','/expiring','/low-stock'].includes(location.pathname)) {
                    prepare();
                }
                if (location.pathname === '/login') (worker.controller || registration.active)?.postMessage({type:'CLEAR_PRIVATE'});
            } catch (error) { console.log('Service Worker registration failed:', error); }
        };
        if (document.readyState === 'complete') register(); else window.addEventListener('load', register, {once:true});
    }

                                      
    async function handleStockAction(e) {
    const button = e.target;
    if (!button.classList.contains('btn-add-list') && !button.classList.contains('btn-remove-spoiled')) {
        return;
    }

    const li = button.closest('li');
    const { productId, stockId, stockBatch, amount } = li.dataset;
    
    let endpoint = '';
    let body = {};

    if (button.classList.contains('btn-add-list')) {
        const select = li.querySelector('.action-shopping-list');
        const selectedListId = select ? select.value : null;

        if (!selectedListId) {
            await window.restoDialog('Select a list','Please select a list.');
            return;
        }
        
        endpoint = '/api/stock/add-to-list';
        body = { productId, listId: selectedListId };

    } else if (button.classList.contains('btn-remove-spoiled')) {
        button.disabled=true;
        const confirmed = await window.restoDialog('Remove spoiled item','Are you sure you want to mark this item as spoiled and remove it from stock?',true);
        button.disabled=false;
        if (!confirmed) {
            return;
        }

        endpoint = '/api/stock/remove-spoiled';
        body = { productId, stockId, stockBatch, amount };
    }

    try {
        button.disabled = true;
        button.textContent = '...';

        const response = await fetch(endpoint, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'Accept': 'application/json',
                'X-Restoqit-CSRF': document.querySelector('meta[name="restoqit-csrf"]')?.content || ''
            },
            body: JSON.stringify(body)
        });

        if (response.ok) {
            if (button.classList.contains('btn-add-list')) {
                                                                                        
                                                                                            
                button.textContent = 'Added!';
                window.restoDialog('Success','Item added to the shopping list.');
                setTimeout(() => {
                    button.textContent = 'Add to List';
                    button.disabled = false;
                }, 2000);
            } else {
                                        
                window.restoDialog('Success','Item marked as spoiled.');
                li.style.opacity = '0';
                setTimeout(() => li.remove(), 300);
            }
        } else {
            const result=await response.json().catch(()=>({}));
            throw new Error(result.error || 'Action could not be confirmed. Check Grocy before retrying.');
        }

    } catch (error) {
        console.error('Error performing stock action:', error);
        window.restoDialog('Stock action failed',error.message || 'Check Grocy before retrying.');
        button.textContent = 'Error!';
        button.style.backgroundColor = 'var(--expired-color)';
        setTimeout(() => {
            button.disabled = false;
            if (button.classList.contains('btn-add-list')) {
                button.textContent = 'Add to List';
            } else {
                button.textContent = 'Remove (Spoil)';
            }
            button.style.backgroundColor = '';
        }, 3000);
    }
}

                                       
    document.getElementById('expired-list')?.addEventListener('click', handleStockAction);
    document.getElementById('expiring-list')?.addEventListener('click', handleStockAction);
    document.getElementById('low-stock-list')?.addEventListener('click', handleStockAction);
});
