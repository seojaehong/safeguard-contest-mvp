import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {createRequire} from 'node:module';
import {spawn, spawnSync} from 'node:child_process';
import {createServer} from 'node:net';
import {fileURLToPath} from 'node:url';
import {chromium} from 'playwright';
import {readSnapshot, loadEngine} from '../../../scripts/first-time-repro-all.mjs';

const out = path.dirname(fileURLToPath(import.meta.url)), root = path.resolve(out,'../../..');
const require = createRequire(import.meta.url);
const detailRun = process.argv[3] === 'detail';
const targetId = detailRun ? '20401' : '91002';
const csv = fs.readFileSync(path.join(out,'impl-industries.csv'),'utf8').trim().split(/\r?\n/);
const cells = line => line.replace(/^"|"$/g,'').split('","');
const columns = cells(csv[0]);
const values = cells(csv.find(line => line.startsWith('"'+targetId+'",')));
const column = name => values[columns.indexOf(name)];
const target = {코드:targetId, 업종:column('업종'), 현재질문:Number(column('구현첫질문')), 원장행:Number(column('원장행')), 전부모름현장확인:Number(column('구현보류현장행'))};
const prefix = detailRun ? 'impl-largest-' : 'impl-';
const snap = await readSnapshot(process.argv[2]);
const {engine} = await loadEngine();
const scope = {organizationId:'792a8a85-0e9a-4816-8f63-bc4c2c618669',siteId:'a1b16ef0-fc44-495b-97d0-146e74d28b47'}, user='3b9b833a-1111-4754-9df4-099499999999';
const mem = engine.memoryLedger([{id:scope.organizationId,name:'합성 조직',owner_id:user}],[{id:scope.siteId,organization_id:scope.organizationId,name:'합성 현장'}]);
const service = engine.createLedgerService({store:mem.store,scopeReader:mem.reader,newId:crypto.randomUUID,today:()=> '2026-12-07'});
const readIndustry = async id => engine.krasIndustryDefinition(id,snap.industries,snap.processes);
const suggest = async procCd => (await engine.suggestHazards(snap.reader,{procCd})).items;
const def = await readIndustry(target.코드);
const temp = fs.mkdtempSync(path.join(out,'.browser-run-'));
assert.equal(path.dirname(temp),out);assert.match(path.basename(temp),/^\.browser-run-[A-Za-z0-9]+$/);
const write = (name,body) => {const p=path.join(temp,name); fs.mkdirSync(path.dirname(p),{recursive:true});fs.writeFileSync(p,body)};
let next, browser, serverOutput='';
const log = (name,x) => fs.writeFileSync(path.join(out,prefix+name),x);
try {
  // Reuse the production route and workspace. Replace only the network-font root layout in this disposable project.
  for (const name of ['components','lib','data','public','types']) fs.symlinkSync(path.join(root,name),path.join(temp,name),'junction');
  for (const name of ['package.json','tsconfig.json','app/globals.css','app/tools/risk-ledger/page.tsx','next.config.mjs']) write(name,fs.readFileSync(path.join(root,name)));
  write('app/layout.tsx','import "./globals.css"; import type {ReactNode} from "react"; export default function Layout({children}:{children:ReactNode}){return <html lang="ko"><body>{children}</body></html>}');
  write('guard.cjs', "const net=require('node:net');const connect=net.Socket.prototype.connect; net.Socket.prototype.connect=function(...args){let o=args[0];if(Array.isArray(o))o=o[0];const host=typeof o==='object'?o?.host:typeof args[1]==='string'?args[1]:null;if(host&&!['127.0.0.1','localhost','::1'].includes(host))throw Error('offline fixture blocked external socket');return connect.apply(this,args)}");
  const probe=createServer();await new Promise((ok,err)=>probe.once('error',err).listen(0,'127.0.0.1',ok));
  const port=probe.address().port; await new Promise(ok=>probe.close(ok)); const origin='http://127.0.0.1:'+port;
  const env={...process.env,NEXT_TELEMETRY_DISABLED:'1',NEXT_PUBLIC_SUPABASE_URL:origin,NEXT_PUBLIC_SUPABASE_ANON_KEY:'fixture-key',SAFECLAW_FIRST_TIME_ALL_INDUSTRIES:'true',SAFECLAW_RISK_LEDGER_ENABLED:'true',NODE_OPTIONS:'--require "'+path.join(temp,'guard.cjs').split(path.sep).join('/')+'"'};
  next=spawn(process.execPath,[require.resolve('next/dist/bin/next'),'dev','-H','127.0.0.1','-p',String(port)],{cwd:temp,env,windowsHide:true,stdio:['ignore','pipe','pipe']});
  for(const s of [next.stdout,next.stderr]) s.on('data',b=>{serverOutput+=b.toString();log('next-dev.log',serverOutput)});
  const deadline=Date.now()+150000;
  while(!/Ready in/i.test(serverOutput)) {if(next.exitCode!==null || Date.now()>deadline)throw Error(serverOutput.slice(-2000));await new Promise(ok=>setTimeout(ok,250))}
  browser=await chromium.launch({args:['--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1']});
  const page=await browser.newPage({viewport:{width:390,height:844},deviceScaleFactor:1,locale:'ko-KR',serviceWorkers:'block'});
  page.setDefaultTimeout(12000);
  const trail=[],apiErrors=[],external=[];
  let questions=[],created,stage='시작';
  await page.addInitScript(()=>{localStorage.setItem('sb-127-auth-token', JSON.stringify({access_token:'fixture-token',refresh_token:'fixture',expires_at:4102444800,user:{id:'worker',aud:'authenticated',user_metadata:{},app_metadata:{}}}));window.__clicked=0;document.addEventListener('click',()=>window.__clicked++,true)});
  await page.route('**/*',async route=>{
    const url=new URL(route.request().url());
    if(url.origin!==origin){external.push(url.origin);return route.abort()}
    if(!url.pathname.startsWith('/api/risk-v0/ledger/'))return route.continue();
    const endpoint=url.pathname.split('/').at(-1);
    try{
      const body=route.request().postDataJSON();
      let response;
      if(endpoint==='first-time-jobs'){assert.equal(body.business,def.id);response={jobs:def.jobs}}
      else if(endpoint==='first-time-preview'||endpoint==='first-time'){
        const answers=engine.parseFirstTimeAnswers(body.answers,{allIndustries:true,presenceRequired:endpoint==='first-time'});
        assert.deepEqual(answers.jobs,def.jobs.map(j=>j.id));
        if(endpoint==='first-time-preview'){
          response=await service.previewFirstTime(user,scope,{answers,suggest,readIndustry});questions=engine.planQuestions(response.rows);
          assert.equal(questions.length,target.현재질문);
        }else{
          assert.deepEqual(answers.presence,{});
          created=await service.createFirstTimeCycle(user,scope,{answers,suggest,readIndustry});
          const stored=await mem.store.listAssessments(scope,created.cycleId);
          assert.equal(stored.length,target.원장행);assert.equal(created.needsCheck,target.전부모름현장확인);
          response=created;
        }
      }else{
        const stubs={context:{organizations:[{id:scope.organizationId,name:'합성 조직',sites:[{id:scope.siteId,name:'합성 현장'}]}]},cycles:{cycles:[]},actions:{actions:[]},scales:{builtins:[],registered:[]},usage:{},decisions:{decisions:[]},records:{participation:[],sharing:[],tbmCards:[]},quality:{policy:'reason',summary:{required:0,warning:0},findings:[]}};
        assert.ok(endpoint in stubs,endpoint);response=stubs[endpoint];
      }
      return await route.fulfill({json:response});
    }catch(e){apiErrors.push(String(e));return route.fulfill({status:500,json:{error:String(e)}})}
  });
  await page.goto(origin+'/tools/risk-ledger',{waitUntil:'domcontentloaded',timeout:180000});
  await page.addStyleTag({content:'nextjs-portal { display:none }'});
  const button=name=>page.getByRole('button',{name,exact:typeof name==='string'});
  async function reveal(loc) {
    await loc.waitFor({state:'visible'});
    for(let i=0;i<150;i++){
      const box=await loc.boundingBox();assert.ok(box);
      const y=box.y+box.height/2;
      if(y>=45 && y<=820)return;
      const before=await page.evaluate(()=>scrollY);
      await page.mouse.move(5,750);await page.mouse.wheel(0,Math.sign(y-420)*600);
      await page.waitForFunction(v=>scrollY!==v,before,{timeout:1600});
      await page.waitForTimeout(55);
      const after=await page.evaluate(()=>scrollY);trail.push({stage,action:'wheel',before,after});
    }
    throw Error('Could not reveal element');
  }
  async function click(loc,label) {
    await reveal(loc); const before=await page.evaluate(()=>scrollY);
    await loc.click();trail.push({stage,action:'click',label,before,after:await page.evaluate(()=>scrollY)});
  }
  async function capture(name){await page.screenshot({path:path.join(out,prefix+name+'.png'),animations:'disabled'})}
  await click(button(/^처음 만들어요/),'처음 만들어요');
  await click(button('건너뛰기'),'건너뛰기');
  stage='업종·공정';
  const search=page.getByRole('searchbox',{name:'업종 검색'});await click(search,'업종 검색 포커스');await search.fill(target.업종);
  await click(page.getByRole('group',{name:'검색 결과'}).getByRole('button').filter({hasText:target.업종}),target.업종);
  await click(button('다 해요'),'다 해요');
  assert.equal(await page.locator('input:checked').count(),def.jobs.length);
  await capture('01-jobs-390');
  await click(button('다음'),'다음');
  stage='위험 질문';
  let detailTrail=[], probeClicks=0;
  const largestIndex = () => questions.findIndex(q => q.items.length === 74);
  for(let i=0;i<target.현재질문;i++){
    await page.getByText((i+1)+' / '+target.현재질문,{exact:true}).waitFor();
    const answer=button(/^모르겠어요/);
    if(i===0){await reveal(answer);await capture('02-question-390')}
    if ((detailRun && i === largestIndex()) || (!detailRun && i === 0)) {
      const start = trail.length, y = await page.evaluate(()=>scrollY);
      const clicksBefore = await page.evaluate(()=>window.__clicked);
      await click(button('있어요'),'있어요');
      const details = page.getByTestId('risk-first-time').locator('details');
      const counts = new Map();
      for (const {job} of questions[i].items) counts.set(job,(counts.get(job) ?? 0) + 1);
      const summaries = await details.locator('summary').allTextContents();
      assert.deepEqual(summaries,[...counts].map(([name,count]) => name + ' · ' + count + '개'));
      console.log('펼침 목록', JSON.stringify(summaries));
      assert.equal(await details.locator('input:visible').count(),0);
      await click(details.first().locator('summary'),'첫 일 펼침');
      await page.getByText('어느 일에서요?',{exact:true}).scrollIntoViewIfNeeded();
      await capture('03-details-390');
      await click(details.first().locator('input').first(),'첫 위험 확인');
      await click(button('다음 질문'),'상세 답 저장');
      await click(button('이전'),'같은 질문으로');
      await click(button('있어요'),'상세 답 다시 열기');
      await click(details.first().locator('summary'),'저장한 일 펼침');
      assert.ok(await details.first().locator('input').first().isChecked());
      await click(button('이전'),'상세 닫기');
      await page.evaluate(top=>scrollTo(0,top),y);
      detailTrail=trail.splice(start);
      probeClicks = await page.evaluate(()=>window.__clicked)-clicksBefore;
    }
    await click(answer,'모르겠어요 '+(i+1));
  }
  stage='답 검토·생성';
  assert.equal(await page.getByTestId('first-time-review').getByRole('button').count(),target.현재질문);
  await click(page.getByTestId('first-time-create'),'평가표 만들기');
  const done=page.getByTestId('first-time-done');await done.waitFor();
  // Align the completion heading for the photograph; exclude post-completion gestures from the journey.
  const journeyEnd=trail.length;stage='완료 캡처';
  await reveal(done.getByText('평가표 초안이 생겼어요',{exact:true}));
  assert.ok(await done.getByText('현장 확인 필요 '+target.원장행+'행',{exact:true}).isVisible());
  assert.deepEqual(apiErrors,[]);assert.ok(created);assert.deepEqual(external,[]);
  const journey=trail.slice(0,journeyEnd), clicks=journey.filter(r=>r.action==='click').length;
  assert.equal(await page.evaluate(()=>window.__clicked),clicks+probeClicks);
  assert.ok(detailTrail.length);
  log('browser.json',JSON.stringify({viewport:'390 x 844',business:target.코드,industry:target.업종,questions:questions.length,jobs:def.jobs.length,created,clicks,scrolls:journey.length-clicks,perStage:Object.fromEntries([...new Set(journey.map(t=>t.stage))].map(s=>[s,{clicks:journey.filter(t=>t.stage===s&&t.action==='click').length,scrolls:journey.filter(t=>t.stage===s&&t.action==='wheel').length}])),external,apiErrors,detailTrail,journey},null,2));
  console.log('완료',clicks,journey.length-clicks,created.rowCount,created.needsCheck);
} catch(error) {
  const page=browser?.contexts()[0]?.pages()[0];
  console.error(error, page ? (await page.locator('body').innerText()).slice(-1900) : '');
  throw error;
} finally {
  if(browser)await browser.close();
  if(next?.pid && next.exitCode===null){
    const stop=spawnSync('taskkill.exe',['/PID',String(next.pid),'/T','/F'],{windowsHide:true,encoding:'utf8'});
    console.log('Next PID',next.pid,'stop',stop.status,stop.stdout,stop.stderr);
    if(stop.status!==0)next.kill();
    await new Promise(ok=>setTimeout(ok,1200));
  }
  if(path.dirname(temp)!==out||!path.basename(temp).startsWith('.browser-run-'))throw Error('unexpected temp path');
  for(const name of ['components','lib','data','public','types']){const p=path.join(temp,name);if(fs.existsSync(p)&&fs.lstatSync(p).isSymbolicLink())fs.unlinkSync(p)}
  try{fs.rmSync(temp,{recursive:true,force:true,maxRetries:5,retryDelay:200})}catch(error){console.error('Temporary project cleanup',temp,error.message)}
}

