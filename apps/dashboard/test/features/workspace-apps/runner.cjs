const {app,BrowserWindow,protocol,session,nativeImage}=require('electron');
const {createServer}=require('node:http');
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const { checkBorderlessLayer } = require('../../behavior/borderless-layers.cjs');
const [profile,output]=process.argv.slice(2),passed=[];
app.disableHardwareAcceleration();app.setPath('userData',profile);
protocol.registerSchemesAsPrivileged([{scheme:'app',privileges:{standard:true,secure:true,supportFetchAPI:true}}]);
const delay=ms=>new Promise(r=>setTimeout(r,ms));
app.whenReady().then(async()=>{
 const host=require(path.join(output,'main','host.cjs'));
 host.registerDashboardProtocol(output);
 session.defaultSession.webRequest.onHeadersReceived((details,callback)=>callback({responseHeaders:{...details.responseHeaders,'Content-Security-Policy':[host.DASHBOARD_CSP]}}));
 const options={width:1100,height:740,show:true,webPreferences:{preload:path.join(output,'main','preload.cjs'),contextIsolation:true,nodeIntegration:false,sandbox:true,webviewTag:true}};
 const win=new BrowserWindow(options),js=code=>win.webContents.executeJavaScript(code);
 const tools=new host.ManualToolsService(()=>win,output,async()=>profile);tools.register();host.registerTeamSkillsGuest(win.webContents,tools.browsers);
 const navigation={requestReceived:false};
 const page=createServer((req,res)=>{
  if(req.url==='/')navigation.requestReceived=true;
  res.setHeader('Content-Type','text/html');res.end('<title>Sidebar fixture</title>');
 });
 const dispose=host.registerDesktopIpc({isTrustedFileSender:event=>event.sender===win.webContents&&event.senderFrame===win.webContents.mainFrame});
 const wait=async(condition,label,state)=>{
  const start=performance.now();
  const check=typeof condition==='function'?condition:()=>js(condition);
  for(let i=0;i<160;i++){if(await check())return;await delay(50);}
  const details=JSON.stringify({elapsedMs:Math.round(performance.now()-start),...state});
  const body=await Promise.race([js('document.body.innerText').catch(String),delay(1000).then(()=>'Body snapshot timed out')]);
  throw new Error('Timeout '+label+' '+details+'\n'+body);
 };
 const click=async(selector)=>{await js(`document.querySelector(${JSON.stringify(selector)}).click()`);await delay(100);};
 const key=async keyCode=>{
   win.webContents.sendInputEvent({type:'keyDown',keyCode});
   win.webContents.sendInputEvent({type:'keyUp',keyCode});
   await delay(100);
 };
 const step=async(name,fn)=>{console.log('RUN '+name);await fn();passed.push(name);console.log('PASS '+name);};
 let other;
 try{
  await win.loadURL('app://lxe/test/features/workspace-apps/renderer.html');
  const titleMenu = '#existing .conversation-title-trigger';
  const openWith = '#existing .conversation-title-menu [aria-haspopup=menu]';
  await wait("document.querySelectorAll('.workspace-open-split').length===2 && !!document.querySelector('#existing .conversation-title-trigger')",'workspace controls');
  assert.equal(await js("document.querySelector('#new-control .workspace-open-split')"),null,'a new conversation has no open button');
  await step('Title submenu launches an application and shares the selection with the file tree',async()=>{
   assert.equal(await js("document.querySelectorAll('.workspace-open-split button[aria-label*=Finder]').length"),2);
   await click(titleMenu);
   assert.equal(await js(`document.querySelector('${openWith}').title`),'/first');
   const point=await js(`document.querySelector('${openWith}').getBoundingClientRect().toJSON()`);
   win.webContents.sendInputEvent({type:'mouseMove',x:Math.round(point.left+10),y:Math.round(point.top+10)});
   await wait("document.querySelectorAll('.workspace-open-menu:popover-open [role=menuitem]').length===3",'submenu on hover');
   await wait("document.querySelector('.workspace-open-menu').getAnimations().length===0",'submenu entrance');
   assert.ok(await js("document.querySelector('.workspace-open-menu').getBoundingClientRect().left > document.querySelector('.conversation-title-menu').getBoundingClientRect().right"));
   await checkBorderlessLayer(win, '.ui-popover.workspace-open-menu:popover-open', 'workspace-open-with');
   await click('.workspace-open-menu [role=menuitem]:nth-child(2)');
   await wait("document.querySelectorAll('.workspace-open-split button[aria-label*=Code]').length===2",'shared selection');
   assert.equal(await js("!!document.querySelector('#existing :popover-open')"),false);
   assert.equal(await js(`document.activeElement===document.querySelector('${titleMenu}')`),true);
   win.webContents.sendInputEvent({type:'mouseMove',x:4,y:4});
   assert.deepEqual(await js('fixture.calls.find(c=>c.directory)'),{directory:'/first',id:'vscode'});
   assert.equal(await js("localStorage.getItem('lxe.workspace-open.application.v1')"),'vscode');
   assert.equal(await js("document.querySelectorAll('#existing .conversation-workspace-label').length"),0);
  });
  await step('Popup keyboard navigation, focus return and sidebar webpage',async()=>{
   // Blank tabs intentionally hide the native view. Load an actual page before checking the menu.
   await new Promise((resolve,reject)=>page.once('error',reject).listen(0,'127.0.0.1',resolve));
   const url='http://127.0.0.1:'+page.address().port+'/';
   const browser=()=>tools.browsers.tabs('a').find(tab=>tab.snapshot.id==='test');
   await wait(()=>browser()?.view,'sidebar browser mounted');
   await tools.call({operation:'browser.navigate',input:{sessionId:'a',id:'test',url}});
   await wait(()=>{
    const tab=browser();
    navigation.ready=tab?.ready ?? false;
    navigation.error=tab?.snapshot.error || tab?.navigation?.failure || null;
    const contents=tab?.contents;
    navigation.urlMatches=contents && !contents.isDestroyed() ? contents.getURL()===url : null;
    navigation.visible=tab?.view?.getVisible() ?? null;
    return navigation.ready && navigation.urlMatches && navigation.visible;
   },'webpage visible before menu',navigation);
   const view=browser().view;
   await click(titleMenu);
   await wait(()=>browser()?.display==='menu','menu outside the sidebar webpage');
   assert.equal(await js(`document.activeElement===document.querySelector('${openWith}')`),true);
   await key('Right');
   await wait("document.querySelector('.workspace-open-menu:popover-open')?.contains(document.activeElement)",'keyboard opens application list');
   assert.ok(await js("document.querySelector('.workspace-open-menu').textContent.includes('VS Code (默认)')"));
   await key('Left');
   assert.equal(await js(`document.activeElement===document.querySelector('${openWith}')`),true);
   await key('Right');
   await key('End');
   assert.equal(browser().view,view);
   assert.ok(view.getVisible(),'opening a non-overlapping menu keeps the webpage visible');
   assert.ok(await js("document.activeElement.textContent.includes('终端')"));
   await key('Escape');
   assert.equal(await js(`document.activeElement===document.querySelector('${openWith}')`),true);
   assert.equal(await js("!!document.querySelector('.workspace-open-menu')"),false);
   await key('Escape');
   assert.equal(await js(`document.activeElement===document.querySelector('${titleMenu}')`),true);
   await wait(()=>browser()?.display==='live','webpage restored after Escape');
   assert.equal(browser().view,view);
   assert.ok(view.getVisible());
  });
  await step('Launch errors preserve actual diagnostics and previous preference',async()=>{
   await js("fixture.fail('EACCES: native launcher fixture')");await click(titleMenu);await click(openWith);await click('.workspace-open-menu [role=menuitem]:last-child');
   await wait("document.querySelector('[role=alert]')?.textContent.includes('EACCES: native launcher fixture')",'actual error');
   assert.equal(await js("localStorage.getItem('lxe.workspace-open.application.v1')"),'vscode');
   await js("fixture.fail('')");await key('Escape');
  });
  await step('In-flight opening captures the old path without stealing navigation',async()=>{
   await js('fixture.hold(true)');await click(titleMenu);await click(openWith);await click('.workspace-open-menu [role=menuitem]:nth-child(2)');
   assert.equal(await js("document.querySelectorAll('.workspace-open-split button:not(:disabled)').length"),0);
   await click(titleMenu);
   assert.equal(await js(`document.querySelector('${openWith}').disabled`),true);
   await js("fixture.setPath('/second');fixture.release();fixture.hold(false)");await delay(100);
   assert.equal(await js('fixture.calls.filter(c=>c.directory).at(-1).directory'),'/first');
   assert.equal(await js("document.querySelector('#new-control .conversation-workspace-trigger').value"),'workspace:/second');
  });
  await step('Reload restores preference, query retry works, missing preferred app falls back',async()=>{
   await win.reload();await wait("document.querySelectorAll('.workspace-open-split button[aria-label*=Code]').length===2",'persisted choice');
   await js("fixture.query('registry denied fixture')");await click('#second .workspace-open-split button:last-child');
   assert.ok(await js("document.querySelector('[role=alert]').textContent.includes('registry denied fixture')"));
   await click('.workspace-open-menu [role=menuitem]');assert.equal(await js('fixture.calls.filter(c=>c.directory).at(-1).id'),undefined);
   await js("fixture.query('');fixture.apps([{id:'finder',name:'Finder',icon:null}])");
   await wait("document.querySelectorAll('.workspace-open-split button').length===2",'single app hides arrow');
  });
  await step('Light/dark narrow menus stay on screen',async()=>{
   await js("fixture.apps([{id:'finder',name:'Finder',icon:null},{id:'vscode',name:'VS Code '+ 'long '.repeat(30),icon:null}])");
   const size=win.getContentSize();
   win.setContentSize(680,600);
   await wait("innerWidth===680",'narrow window');
   await js("document.querySelector('#existing h2').textContent='A very long title '.repeat(20)");
   await click(titleMenu);await click(openWith);
   await wait("document.querySelector('.workspace-open-menu')?.getAnimations().length===0",'long title submenu');
   assert.ok(await js(`(() => {
     const title=document.querySelector('#existing h2'), trigger=document.querySelector('${titleMenu}').getBoundingClientRect();
     const parent=document.querySelector('.conversation-title-menu').getBoundingClientRect();
     const child=document.querySelector('.workspace-open-menu').getBoundingClientRect();
     return title.scrollWidth>title.clientWidth && title.getBoundingClientRect().right<=trigger.left &&
       trigger.right<=innerWidth && parent.right<=innerWidth && child.left>=0 && child.right<parent.left;
   })()`),'title truncates and the submenu flips to the left');
   await key('Escape');await key('Escape');
   win.setContentSize(...size);
   await js("document.querySelector('#existing h2').textContent='静态鹈鹕 SVG'");
   for(const theme of ['light','dark']){
    await js(`document.documentElement.dataset.theme='${theme}';document.getElementById('root').style.width='420px'`);
    await click('#second .workspace-open-split button:last-child');
    assert.ok(await js("(()=>{const r=document.querySelector('.workspace-open-menu').getBoundingClientRect();return r.left>=0&&r.right<=innerWidth&&r.bottom<=innerHeight})()"));
    const menuColor=await js("getComputedStyle(document.querySelector('.workspace-open-menu')).backgroundColor");
    assert.equal(menuColor,theme==='dark'?'rgb(35, 35, 34)':'rgb(255, 255, 255)',theme+' CDS popover background');
    if(process.env.LXE_WORKSPACE_SCREENSHOT){fs.mkdirSync(process.env.LXE_WORKSPACE_SCREENSHOT,{recursive:true});fs.writeFileSync(path.join(process.env.LXE_WORKSPACE_SCREENSHOT,theme+'.png'),(await win.webContents.capturePage()).toPNG());}
    await key('Escape');
   }
  });
  await step('Real Electron application discovery and icons via the production IPC',async()=>{
   const apps=await js('fixture.native.desktop.getWorkspaceApplications()');
   assert.ok(apps.some(a=>a.id===(process.platform==='darwin'?'finder':'explorer')));assert.ok(apps.every(a=>!a.icon||a.icon.startsWith('data:image/')));
   console.log('NATIVE_APPS='+JSON.stringify(apps.map(a=>({id:a.id,icon:!!a.icon}))));
   if(process.platform==='darwin'){
    const known=apps.filter(a=>['finder','vscode','terminal'].includes(a.id));
    const pixels=known.map(a=>{assert.ok(a.icon,a.id+' has an icon');const image=nativeImage.createFromDataURL(a.icon);assert.equal(image.isEmpty(),false,a.id+' decodes');return image.toBitmap().toString('base64');});
    assert.equal(new Set(pixels).size,known.length,'Finder, VS Code and Terminal must have distinct application icons, not the same generic bundle icon');
   }
   await js(`fixture.apps(${JSON.stringify(apps)})`);
   for(const theme of apps.length>1?['light','dark']:[]){
    await js(`document.documentElement.dataset.theme='${theme}'`);
    await click(titleMenu);await click(openWith);
    await wait(`document.querySelectorAll('.workspace-open-menu img').length===${apps.filter(a=>a.icon).length} && [...document.querySelectorAll('.workspace-open-menu img')].every(img=>img.complete&&img.naturalWidth>0)`,'real icons render');
    await wait("document.querySelector('.workspace-open-menu')?.getAnimations().length===0",'native menu entrance');
    if(process.env.LXE_WORKSPACE_SCREENSHOT){
     const clip=await js(`(() => {
       const title=document.querySelector('#existing').getBoundingClientRect();
       const submenu=document.querySelector('.workspace-open-menu').getBoundingClientRect();
       return {x:0,y:Math.floor(title.top),width:Math.ceil(submenu.right+24),height:Math.ceil(submenu.bottom-title.top+24)};
     })()`);
     fs.writeFileSync(path.join(process.env.LXE_WORKSPACE_SCREENSHOT,'native-icons-'+theme+'.png'),(await win.webContents.capturePage(clip)).toPNG());
    }
    await key('Escape');await key('Escape');
   }
   if(process.env.LXE_WORKSPACE_NATIVE_OPEN){
    const folder=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'lxe-open-中文 & '));console.log('NATIVE_FOLDER='+folder);
    const ids=[process.platform==='darwin'?'finder':'explorer','vscode',...(process.platform==='darwin'?['terminal']:['windowsterminal','gitbash'])].filter(id=>apps.some(a=>a.id===id));
    for(const id of ids){await js(`fixture.native.desktop.openWorkspace(${JSON.stringify(folder)},${JSON.stringify(id)})`);console.log('NATIVE_OPEN='+id);}
   }
  });
  await step('Untrusted renderer cannot query or launch applications',async()=>{
   other=new BrowserWindow({...options,show:false});await other.loadURL('app://lxe/test/features/workspace-apps/renderer.html');
   const result=await other.webContents.executeJavaScript("native.desktop.getWorkspaceApplications().then(()=>'',e=>e.message)");assert.match(result,/only available to the desktop main frame/);
   const opened=await other.webContents.executeJavaScript("native.desktop.openWorkspace('/tmp').then(()=>'',e=>e.message)");assert.match(opened,/only available to the desktop main frame/);
  });
  console.log('LXE_WORKSPACE_RESULT='+JSON.stringify({passed}));
 }catch(error){console.error(error);process.exitCode=1;}
 finally{page.close();dispose();await tools.stop();other?.destroy();win.destroy();app.exit(process.exitCode||0);}
}).catch(error=>{console.error(error);app.exit(1);});
