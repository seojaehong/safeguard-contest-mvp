import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { readSnapshot, loadEngine, industriesInScope } from '../../../scripts/first-time-repro-all.mjs';

const directory = new URL('./', import.meta.url);
const save = (file, value) => writeFile(new URL('impl-' + file, directory), value);
const snapshot = await readSnapshot(process.argv[2]);
const { engine, digest } = await loadEngine();
const industries = industriesInScope('all', snapshot, engine);
const old = JSON.parse(await readFile(new URL('../repro-all.json', directory)));
const fitBytes = await readFile(new URL('../../../lib/risk-v0/first-time/industry-fit.json', directory));
const fit = JSON.parse(fitBytes);
const familyLines = [], results = [];
const pairKey = row => row.jobId + ':' + row.conceptId;
const needs = rows => rows.filter(r => r.needsCheck).length;
const sum = values => values.reduce((a,b) => a+b, 0);
function table(file, rows) {
  const cell = value => '"' + String(value).replaceAll('"','""') + '"';
  return save(file, '\ufeff' + [Object.keys(rows[0]), ...rows.map(r => Object.values(r))].map(row => row.map(cell).join(',')).join('\r\n') + '\r\n');
}
let largest, maxQuestions = -1;
const scope = {organizationId:'792a8a85-0e9a-4816-8f63-bc4c2c618669',siteId:'a1b16ef0-fc44-495b-97d0-146e74d28b47'}, user = '3b9b833a-1111-4754-9df4-099499999999';
const ledger = engine.memoryLedger([{id:scope.organizationId,name:'시험 조직',owner_id:user}],[{id:scope.siteId,organization_id:scope.organizationId,name:'시험 현장'}]);
const service = engine.createLedgerService({store:ledger.store,scopeReader:ledger.reader,newId:crypto.randomUUID,today:()=> '2026-12-07'});
for (const industry of industries) {
  const def = engine.krasIndustryDefinition(industry.id, snapshot.industries, snapshot.processes);
  const items = new Map();
  for (const job of def.jobs) for (const proc of job.procCodes) {
    items.set(proc, (await engine.suggestHazards(snapshot.reader, {procCd: proc})).items);
  }
  const base = {business: industry.id, jobs: def.jobs.map(j => j.id)};
  const draft = presence => engine.buildFirstTimeDraft(engine.parseFirstTimeAnswers({...base,presence},{allIndustries:true}), items, def);
  const all = draft({}).rows;
  const rows = all.filter(r => !r.placeholder);
  const {rows:preview} = await service.previewFirstTime(user,scope,{answers:base,readIndustry:async () => def,suggest:async proc => items.get(proc)});
  assert.deepEqual(preview.map(r => r.key),rows.map(pairKey));
  const questions = engine.groupQuestions(preview);
  const baselineYes = engine.presenceFromGroupAnswers(questions,Object.fromEntries(questions.map(q => [q.group,{presence:'yes'}])));
  const yes = draft(baselineYes).rows;
  const index = new Map(rows.map(r => [pairKey(r), r]));
  const families = new Map();
  for (const q of questions) {
    const harm = new Set(q.items.map(i => index.get(i.key).fields.accidentType || '미분류'));
    assert.equal(harm.size,1);
    const label = [...harm][0];
    const name = ['기타','그 밖의','미분류','기타 재해'].includes(label) ? label + '/' + q.group : label;
    if (!families.has(name)) families.set(name, []);
    families.get(name).push(q);
  }
  const plan = engine.planQuestions(preview);
  const grouped = questions.length > 40;
  const groupedAnswers = pick => Object.fromEntries(plan.map(q => [q.group, {
    presence: 'yes', leaves: Object.fromEntries(q.items.flatMap((item, n) => {
      const value = pick(n);
      return value ? [[item.key, value]] : [];
    }))
  }]));
  const implementedYes = grouped ? engine.presenceFromGroupAnswers(plan, groupedAnswers(() => 'yes')) : baselineYes;
  const implementedRows = draft(implementedYes).rows;
  const unknown = engine.presenceFromGroupAnswers(plan, Object.fromEntries(plan.map(q => [q.group, { presence: 'unknown' }])));
  const deferred = draft(unknown).rows;
  assert.deepEqual(implementedRows, yes);
  assert.deepEqual(deferred.map(pairKey), all.map(pairKey));
  assert.ok(deferred.every(r => r.needsCheck));
  if (grouped) {
    for (const q of plan) {
      assert.equal(new Set(q.jobs.map(job => job.name)).size,q.jobs.length);
      for (const job of q.jobs) {
        assert.equal(new Set(job.items.map(item => item.text)).size,job.items.length);
        assert.deepEqual(job.items.flatMap(item => item.keys).sort(),q.items.filter(item => item.job === job.name).map(item => item.key).sort());
      }
    }
    const partitions = [...families.values()].map(qs => qs.flatMap(q => q.items.map(i => i.key)).sort());
    assert.deepEqual(plan.map(q => q.items.map(i => i.key).sort()), partitions);
    const mixedAnswers = groupedAnswers(i => ['yes', 'no', undefined][i % 3]);
    const presence = engine.presenceFromGroupAnswers(plan, mixedAnswers);
    const expectedMixed = Object.assign({}, ...Object.values(mixedAnswers).map(a => a.leaves));
    assert.deepEqual(presence, expectedMixed);
    const mixedRows = draft(presence).rows;
    assert.deepEqual(mixedRows.map(pairKey), all.filter(r => expectedMixed[pairKey(r)] !== 'no').map(pairKey));
    assert.ok(mixedRows.every(r => expectedMixed[pairKey(r)] || (r.needsCheck && !r.origin.answered)));
  } else {
    assert.deepEqual(plan, questions);
  }
  const capped = questions.slice(0,20);
  const capMap = Object.fromEntries(capped.flatMap(q => q.items.map(i => [i.key,'yes'])));
  const cappedYes = draft(capMap).rows;
  const aMap = {};
  for (const group of families.values()) for (const q of group) for (const i of q.items) {
    assert.ok(!(i.key in aMap));
    aMap[i.key] = 'yes';
  }
  const groupedYes = draft(aMap).rows;
  assert.equal(new Set(all.map(pairKey)).size,all.length);
  const sameKeys = list => assert.deepEqual(list.map(pairKey), all.map(pairKey));
  for (const list of [yes,groupedYes,cappedYes]) sameKeys(list);
  assert.deepEqual(groupedYes,yes);
  const jobsCovered = new Set(all.map(r => r.jobId));
  assert.deepEqual(new Set(base.jobs),jobsCovered);
  // Exercise an explicit negative, positive and undecided leaf with stable row-level answers.
  const mixed = Object.fromEntries(rows.map((r,i) => [pairKey(r), ['yes','no','unknown'][i%3]]));
  const groupedMixed = Object.fromEntries(Object.keys(aMap).map(k => [k,mixed[k]]));
  assert.deepEqual(draft(groupedMixed),draft(mixed));
  const capMixed = draft(Object.fromEntries(Object.keys(capMap).map(k => [k,mixed[k]]))).rows;
  const capKeys = new Set(capMixed.map(pairKey));
  assert.ok(draft(mixed).rows.every(r => capKeys.has(pairKey(r))));
  assert.ok(cappedYes.every(r => r.placeholder || pairKey(r) in capMap || (r.needsCheck && !r.origin.answered)));
  const jobCounts = new Map();
  for (const r of rows) jobCounts.set(r.jobId,(jobCounts.get(r.jobId) ?? 0)+1);
  const prior = old.reports.find(r => r.business === industry.id);
  const q = questions.length, processCount = def.jobs.filter(j => j.procCodes.length).length;
  const familyCount = families.size;
  for (const [name,group] of families) familyLines.push({업종코드:industry.id,묶음:name,개념:group.length,공정: new Set(group.flatMap(q => q.items.map(i=>index.get(i.key).jobId))).size,원장행:sum(group.map(q=>q.items.length))});
  const maxJob = Math.max(0,...jobCounts.values());
  const newKeys = new Set(deferred.map(pairKey));
  const record = {코드:industry.id,업종:industry.label,대분류:industry.major,실공정:processCount,종전질문:prior.questionCount,현재질문:q,원장행:all.length,자리행:all.length-rows.length,전부있음현장확인:needs(yes),전부모름현장확인:needs(all),미판정행:yes.filter(r=>r.pendingFit).length,단일공정최대개념:maxJob,타공정추가개념:q-maxJob,공정간중복제거:rows.length-q,A질문:familyCount,A세부목록행:rows.length,A최대목록행:Math.max(0,...[...families.values()].map(group=>sum(group.map(q=>q.items.length)))),A명시확인후현장행:needs(groupedYes),A미지정시현장행:needs(all),B질문:capped.length,B현장확인:needs(cappedYes),B이월행:rows.length-Object.keys(capMap).length,A누락:0,B누락:0,구현첫질문:plan.length,구현확인후현장행:needs(implementedRows),구현보류현장행:needs(deferred),구현누락:all.filter(r=>!newKeys.has(pairKey(r))).length};
  results.push(record);
  if (q>maxQuestions) {
    maxQuestions=q;
    largest={industry, jobs:def.jobs, preview,expected:{rowCount:all.length,needsCheck:needs(all),unreviewedCount:yes.filter(r=>r.pendingFit).length},questionCount:q};
  }
}
const sorted = [...results].sort((a,b)=>b.현재질문-a.현재질문 || a.코드.localeCompare(b.코드));
const long = sorted.filter(r=>r.현재질문>40);
await table('industries.csv',sorted);
await table('over-40.csv',long);
await table('harm-groups.csv',familyLines);
await save('largest.json',JSON.stringify(largest));
function stats(rows) {
  const out = {};
  for (const k of Object.keys(rows[0]).slice(3)) {
    const v = rows.map(r => r[k]).sort((a,b)=>a-b);
    out[k] = {sum:sum(v),median:(v[Math.floor((v.length-1)/2)]+v[Math.floor(v.length/2)])/2,max:v.at(-1)};
  }
  return out;
}
console.log(JSON.stringify({count:results.length,priorOver40:results.filter(r=>r.종전질문>40).length,long:long.length,changed:results.filter(r=>r.종전질문!==r.현재질문).length,fitPairs:fit.pairs.length,fitSha256:createHash('sha256').update(fitBytes).digest('hex'),engineSha256:digest,snapshotDigests:snapshot.digests,top:sorted.slice(0,3),all:stats(results),over40:stats(long),short:stats(sorted.filter(r=>r.현재질문<=40)),AMore40:results.filter(r=>r.A질문>40).length,processless:results.filter(r=>!r.실공정).length},null,2));

const parity = await readFile(new URL('../draft-restaurant-snapshot-parity.log',directory),'utf8');
const proof = [];
for (const {id:business} of engine.FIRST_TIME_BUSINESSES) {
  const def = engine.restaurantDefinition(business);
  const items = new Map();
  for (const job of def.jobs) for (const proc of job.procCodes)
    items.set(proc,(await engine.suggestHazards(snapshot.reader,{procCd:proc})).items);
  const base = {business,jobs:[]};
  const {rows} = await service.previewFirstTime(user,scope,{answers:base,suggest:async proc=>items.get(proc)});
  const qs = engine.groupQuestions(rows);
  for (const pattern of ['unknown','yes','mixed']) {
    const answers = Object.fromEntries(qs.map((q,i) => {
      const n = parseInt(createHash('sha256').update(['first-time-261206',business,q.group].join('/')).digest('hex').slice(0,8),16);
      const presence = pattern === 'mixed' ? (i===0?'yes':['yes','no','unknown'][n%3]) : pattern;
      return [q.group,{presence,keys:pattern==='mixed'&&presence==='yes'?[q.items[n%q.items.length].key]:undefined}];
    }));
    const draft = engine.buildFirstTimeDraft({...base,presence:engine.presenceFromGroupAnswers(qs,answers)}, items, def);
    const bytes = JSON.stringify(draft.rows,(key,value)=>key==='qsetVersion'?'qset-restaurant-v2':value);
    const hash = createHash('sha256').update(bytes).digest('hex');
    const line = `${business} ${pattern} PASS groups=${qs.length} rows=${draft.rows.length} bytes=${Buffer.byteLength(bytes)} sha256=${hash}`;
    assert.ok(parity.includes(line),line);
    proof.push(line);
  }
}
await save('draft-restaurant-snapshot-parity.log',proof.join('\n')+'\n');
