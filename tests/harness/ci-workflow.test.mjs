import '../fixtures/test-guard.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {copyFileSync,mkdirSync,mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {dirname,join,resolve} from 'node:path';
import {tmpdir} from 'node:os';
import {spawnSync} from 'node:child_process';
import {pathToFileURL} from 'node:url';
import {runInNewContext} from 'node:vm';
import {buildCIPlan} from '../../scripts/test/ci-plan.mjs';
import {childEnv,readInputs} from '../../scripts/test/context.mjs';

const repo=resolve(import.meta.dirname, "../.."),commit='a'.repeat(40);
const ci=()=>readFileSync(join(repo,'.github/workflows/ci.yml'),'utf8');
function job(source,name){const start=source.indexOf('\n  '+name+':\n');assert.ok(start>=0,name);return source.slice(start+1).split(/\n(?=  [a-z][\w-]*:\s*\n)/)[0];}
function step(source,name){const start=source.indexOf('      - name: '+name+'\n');assert.ok(start>=0,name);return source.slice(start).split(/\n(?=      - )/)[0];}
function javascript(source){const script=source.split("          node --input-type=module <<'JS'\n")[1]?.split('\n          JS')[0];assert.ok(script,'Actual executable workflow JavaScript');return script.split('\n').map(line=>line.replace(/^          /,'')).join('\n');}
function fixture(t){const root=mkdtempSync(join(tmpdir(),'fixed-ci-workflow-'));t.after(()=>rmSync(root,{recursive:true,force:true}));return root;}
function executeScript(root,script,extra={},preload){const inputs=readInputs();return spawnSync(inputs.node.path,[...(preload?['--import',pathToFileURL(preload).href]:[]),'--input-type=module','-e',script],{cwd:repo,env:childEnv(root,extra,inputs),encoding:'utf8',timeout:15000});}
const piURL='https://registry.npmjs.org/@earendil-works%2Fpi-coding-agent/latest';
const aftURL='https://registry.npmjs.org/@cortexkit%2Faft-pi/latest';
const fetchLatest=async url=>url===aftURL
 ? Response.json({name:'@cortexkit/aft-pi',version:'0.99.5',optionalDependencies:{'@cortexkit/aft-linux-x64':'0.99.5'}})
 : Response.json({name:'@earendil-works/pi-coding-agent',version:'1.3.0'});
const baselinePair=JSON.parse(readFileSync(join(repo,'tests/fixtures/tool-adapters/aft/edit/index.json'))).baseline;

// These workflow fields use the common expression subset: context lookups, comparisons, boolean operators and startsWith.
function evaluateField(source,key,contexts){
 const value=source.match(new RegExp('^\\s*'+key+': (.+)$','m'))?.[1];
 assert.ok(value?.includes('${{'),key);
 const evaluate=expression=>runInNewContext(expression.replace(/\binputs\.clean-native-build\b/g,"inputs['clean-native-build']"),
  {startsWith:(text,prefix)=>text.startsWith(prefix),...contexts},{timeout:1000});
 const expression=value.match(/^\$\{\{ ([^}]+) \}\}$/)?.[1];
 return expression ? evaluate(expression) : value.replace(/\$\{\{ (.*?) \}\}/g,(_,part)=>evaluate(part));
}

function needsFor(plan){
 const needs={metadata:{result:'success'}};
 for(const [branch,name]of Object.entries({grammars:'compile-grammars',nativeHost:'native-linux',nativeRemaining:'native-platforms',nativeHostConsumers:'consumer-linux',sdk:'sdk',cli:'cli',shared:'shared',aftContracts:'aft-contracts',delivery:'delivery',daemonRegressions:'daemon-regressions',preparedPack:'extension-package',daemonRelease:'release-occipital',daemonNpm:'publish-occipital-npm',extensionRelease:'release-extension'}))needs[name]={result:plan.requiredBranches[branch]?'success':'skipped'};
 return needs;
}

test('every ordinary push and PR runs fixed complete profiles without diff routing or manual selection',()=>{
 const source=ci();
 assert.match(source,/push:\n    branches: \[main\]/);assert.match(source,/  pull_request:/);assert.match(source,/  schedule:\n    - cron: '23 3 \* \* \*'/);
 const dispatch=source.split('  workflow_dispatch:\n')[1].split('\npermissions:')[0];
 assert.match(dispatch,/clean-native-build:/);assert.doesNotMatch(dispatch,/full:|features:|scope-head:|base-sha:|compatibility:|rationale:|windows-only:/);
 assert.doesNotMatch(source,/ci-scope|git diff|scope-decision|add-features|execute-conservative|pull_request_target|github\.request|pull-requests: write/);
 for(const name of ['sdk','cli','shared','delivery']){
  const branch=job(source,name);assert.match(branch,/uses: \.\/\.github\/workflows\/ci-checks.yml/);assert.match(branch,/fail-fast: false/);
  assert.match(branch,new RegExp('requiredBranches\\.'+name));assert.match(branch,/source-ref: \$\{\{ needs.metadata.outputs.source \}\}/);
  assert.doesNotMatch(branch,/--files|--groups|--pattern|--skip|scope|affected/);
 }
 assert.match(job(source,'sdk'),/needs: \[metadata, native-linux\]/);assert.match(job(source,'cli'),/needs: \[metadata, native-linux\]/);
 const shared=job(source,'shared');
 assert.match(shared,/needs: \[metadata, native-linux\]/);
 assert.match(shared,/matrix: \$\{\{ fromJSON\(needs.metadata.outputs.shared_profiles\) \}\}/);
 assert.match(shared,/layer: shared/);assert.doesNotMatch(shared,/shard:|cli-coverage:/);
 for(const gate of ['extension-package','result'])assert.match(job(source,gate),/^    needs: \[[^\n]*\bshared\b/m);
 assert.match(job(source,'cli'),/shard: \$\{\{ matrix.shard \|\| '' \}\}/);
  assert.match(job(source,'cli'),/cli-coverage: \$\{\{ matrix.coverage \}\}/);
 assert.match(job(source,'delivery'),/needs: metadata/,'inert delivery must not wait for unrelated compilers');
});

test('actual metadata step pins one latest, records exact source and emits complete Node and CLI matrices',t=>{
 const root=fixture(t),output=join(root,'outputs'),trace=join(root,'fetches'),preload=join(root,'fetch.mjs');
 writeFileSync(preload,`import {appendFileSync} from 'node:fs';const respond=${fetchLatest.toString()},aftURL=${JSON.stringify(aftURL)};let calls=0;globalThis.fetch=async(url,options)=>{if(![${JSON.stringify(piURL)},aftURL].includes(url)||options.redirect!=='error')throw new Error('Unexpected metadata request');appendFileSync(process.env.FETCH_TRACE,url+'\\n');if(++calls===1 && process.env.FIRST_METADATA_429==='true')return new Response(null,{status:429,headers:{'Retry-After':'0'}});return respond(url);};`);
 const metadata=step(ci(),'Plan the complete fixed event obligations'),script=javascript(metadata);
 const execute=(eventName,ref,nightly,retry=false)=>{
  writeFileSync(output,'');writeFileSync(trace,'');
  const context={github:{event_name:eventName,ref,sha:commit,event:{pull_request:{head:{}}}},inputs:{nightly}};
  const selected=Object.fromEntries(['EVENT_NAME','EVENT_REF','SOURCE_SHA','MANUAL_NIGHTLY'].map(key=>[key,String(evaluateField(metadata,key,context))]));
  return executeScript(root,script,{...selected,WINDOWS_ARM64:'false',GITHUB_OUTPUT:output,FETCH_TRACE:trace,FIRST_METADATA_429:String(retry)},preload);
 };
 for(const [eventName,ref,selected] of [
   ['push','refs/heads/main'],['schedule','refs/heads/main'],['push','refs/tags/pi-tidy-ui-v0.3.0'],
   ['workflow_dispatch','refs/tags/pi-tidy-ui-v0.3.0'],['workflow_dispatch','refs/heads/main',false],
   ['workflow_dispatch','refs/heads/main',true],['workflow_dispatch','refs/heads/check/aft',true],
 ]){
  const nightly=eventName==='schedule'||selected===true;
  const retry = eventName==='push' && ref==='refs/heads/main';
  const result=execute(eventName,ref,selected,retry);
  assert.equal(result.status,0,result.stdout+result.stderr);
  assert.deepEqual(readFileSync(trace,'utf8').trimEnd().split('\n'),[piURL,...(retry?[piURL]:[]),...(nightly?[aftURL]:[])]);
  const outputs=Object.fromEntries(readFileSync(output,'utf8').trim().split('\n').map(line=>{const at=line.indexOf('=');return [line.slice(0,at),line.slice(at+1)];}));
  const plan=JSON.parse(outputs.plan),profiles=JSON.parse(outputs.profiles).include,shards=JSON.parse(outputs.cli_profiles).include;
  assert.equal(outputs.source,commit);assert.equal(plan.sourceRef,commit);assert.deepEqual(profiles,plan.profiles);
  assert.deepEqual(shards,plan.cliProfiles);assert.equal(plan.piSelection.latest,'1.3.0');
  assert.deepEqual(JSON.parse(outputs.shared_profiles).include,plan.sharedProfiles);
  assert.equal(shards.length,plan.kind==='ordinary'?7:profiles.length*4);
  assert.equal(shards.filter(row=>row.coverage==='compatibility').length,plan.kind==='ordinary'?3:0);
  assert.deepEqual(JSON.parse(outputs.targets),plan.native.targets);
  const contracts=nightly ? {mode:'compatibility',node:'22.19.0',pi:'1.3.0',aft:'0.99.5'} : {mode:'baseline',node:'22.19.0',...baselinePair};
  assert.deepEqual(plan.aftContracts,contracts);
  if(nightly){assert.equal(outputs.kind,'nightly');assert.deepEqual([...new Set(profiles.map(row=>row.pi))],['1.3.0']);assert.deepEqual(JSON.parse(outputs.host_consumers),[]);assert.deepEqual(JSON.parse(outputs.delivery_profiles).include,[]);assert.deepEqual(JSON.parse(outputs.remaining),[]);}
  else{assert.equal(profiles.length,4);assert.equal(JSON.parse(outputs.remaining).length,4);}
 }
 const denied=execute('workflow_dispatch','refs/tags/pi-tidy-ui-v0.3.0',true);
 assert.notEqual(denied.status,0);
 assert.match(denied.stderr,/branch ref/);
 assert.equal(readFileSync(output,'utf8'),'');assert.equal(readFileSync(trace,'utf8'),'');
});

test('nightly has separate concurrency and final result; it cannot replace ordinary acceptance',()=>{
 const source=ci(),dispatch=source.split('  workflow_dispatch:\n')[1].split('\npermissions:')[0];
 assert.match(dispatch,/^      nightly:\n        description: .+\n        type: boolean\n        default: false$/m);
 for(const [eventName,ref,input,group,nightly,cancel] of [
   ['push','refs/heads/main',undefined,'complete-ci',false,true],
   ['pull_request','refs/pull/42/merge',undefined,'complete-ci',false,true],
   ['schedule','refs/heads/main',undefined,'nightly-latest',true,true],
   ['workflow_dispatch','refs/heads/main',undefined,'complete-ci',false,true],
   ['workflow_dispatch','refs/heads/main',false,'complete-ci',false,true],
   ['workflow_dispatch','refs/heads/main',true,'nightly-manual',true,true],
   ['workflow_dispatch','refs/heads/check/aft',true,'nightly-manual',true,true],
   ['push','refs/tags/pi-tidy-ui-v0.3.0',undefined,'complete-ci',false,false],
   ['workflow_dispatch','refs/tags/pi-tidy-ui-v0.3.0',false,'complete-ci',false,false],
 ]){
  const github={event_name:eventName,ref,ref_name:ref.split('/').slice(2).join('/')},inputs={nightly:input};
  const context={github,inputs};
  assert.equal(evaluateField(source,'group',context),`${group}-${ref}`);
  assert.equal(evaluateField(source,'cancel-in-progress',context),cancel);
  assert.equal(evaluateField(source,'run-name',context),`${nightly?'Nightly latest-Pi compatibility':'Complete CI'} — ${github.ref_name}`);
  assert.equal(evaluateField(job(source,'result'),'name',context),nightly?'Nightly latest-Pi result':'Complete CI result');
  const jobs={...context,matrix:{node:'22.19.0',pi:'1.3.0',coverage:'complete',shard:'1/4'}};
  for(const metadata of [{result:'success',outputs:{kind:nightly?'nightly':'ordinary'}},{result:'failure',outputs:{}}]){
   const labelContext={...jobs,needs:{metadata}};
   assert.equal(evaluateField(job(source,'native-linux'),'name',labelContext),nightly?'Nightly helper':'Complete native Linux');
   assert.equal(evaluateField(job(source,'sdk'),'name',labelContext),`${nightly?'Nightly':'Complete'} SDK Node 22.19.0 Pi 1.3.0`);
   assert.equal(evaluateField(job(source,'cli'),'name',labelContext),`${nightly?'Nightly complete':'Complete'} CLI Node 22.19.0 Pi 1.3.0 1/4`);
  }
  for(const native of ['native-linux','native-platforms']){
   assert.equal(evaluateField(job(source,native),'clean-build',jobs),false);
   assert.equal(evaluateField(job(source,native),'clean-build',{...jobs,inputs:{...inputs,'clean-native-build':true}}),true);
  }
 }
 for (const branch of ['sdk', 'cli', 'shared']) assert.match(job(source,branch),/nightly: \$\{\{ needs.metadata.outputs.kind == 'nightly' \}\}/);
 const checks=readFileSync(join(repo,'.github/workflows/ci-checks.yml'),'utf8');
  assert.match(checks,/nightly \? 'compatibility' : 'unit'/);assert.match(checks,/\['delivery','daemon'\]\.includes\(layer\) && \(nightly \|\| process\.env\.PI_VERSION !== '1\.0\.1'\)/);
  const consumers=readFileSync(join(repo,'.github/workflows/occipital-consumer.yml'),'utf8');
  assert.match(step(consumers,'Same-commit clean consumer and actual helper'),/--pi-version 1\.0\.1/);
});

test('one Ubuntu grammar build feeds both native branches at the planned source, without serializing platforms', () => {
  const source = ci(), producer = job(source, 'compile-grammars');
  assert.match(producer, /^    needs: metadata$/m);
  assert.match(producer, /^    runs-on: ubuntu-24\.04$/m);
  assert.match(producer, /ref: \$\{\{ needs\.metadata\.outputs\.source \}\}/);
  assert.match(producer, /toolchain: \$\{\{ steps\.toolchain\.outputs\.version \}\}/);
  assert.match(producer, /bash scripts\/test\/prepare-linux-isolation\.sh/);
  assert.doesNotMatch(producer, /^    (?:if|strategy):|: write|download-artifact|continue-on-error/m);
  for (const name of ['native-linux', 'native-platforms']) {
    assert.match(job(source, name), /^    needs: \[metadata, compile-grammars\]$/m);
  }
  assert.match(job(source, 'result'), /^    needs: \[[^\n]*\bcompile-grammars\b/m);
});

test('actual result join requires grammar success independently of every other job', async t => {
  const root = fixture(t), script = javascript(step(ci(), 'Require every planned branch, including every CLI partition'));
  for (const [eventName, ref, manualNightly = false] of [
    ['push', 'refs/heads/main'], ['pull_request', 'refs/pull/42/merge'], ['schedule', 'refs/heads/main'],
    ['workflow_dispatch', 'refs/heads/main'], ['workflow_dispatch', 'refs/heads/main', true],
    ['push', 'refs/tags/occipital-v0.2.0'], ['push', 'refs/tags/pi-tidy-ui-v0.3.0'],
  ]) {
    const plan = await buildCIPlan({ eventName, ref, sha: commit, fetchLatest, manualNightly });
    const needs = needsFor(plan);
    for (const status of ['success', 'failure', 'cancelled', 'skipped', undefined]) {
      if (status) needs['compile-grammars'] = { result: status };
      else delete needs['compile-grammars'];
      const result = executeScript(root, script, { CI_PLAN: JSON.stringify(plan), CI_NEEDS: JSON.stringify(needs) });
      assert.equal(result.status === 0, status === 'success', `${eventName}/${plan.kind}/${status}: ${result.stderr}`);
      if (status !== 'success') assert.match(result.stderr, /required CI branches/);
    }
  }
});

test('actual required-result step rejects failed, cancelled, missing or skipped planned branches on subsequent commits',async t=>{
 const root=fixture(t),script=javascript(step(ci(),'Require every planned branch, including every CLI partition'));
 for(const [eventName,manualNightly] of [['push',false],['schedule',false],['workflow_dispatch',true]]){
  const plan=await buildCIPlan({eventName,manualNightly,ref:'refs/heads/main',sha:commit,fetchLatest}),needs=needsFor(plan);
  const execute=(candidate,selected=plan)=>executeScript(root,script,{CI_PLAN:JSON.stringify(selected),CI_NEEDS:JSON.stringify(candidate)});
  assert.equal(execute(needs).status,0);
  for(const branch of ['cli','shared'])for(const result of ['failure','cancelled','skipped',undefined]){
   const candidate=structuredClone(needs);if(result===undefined)delete candidate[branch];else candidate[branch].result=result;
   const failed=execute(candidate,{...plan,sourceRef:'b'.repeat(40)});assert.notEqual(failed.status,0,`${branch}: ${result} must block CI`);
  }
  const failed=structuredClone(needs);failed.metadata.result='failure';assert.notEqual(execute(failed).status,0);
 }
 const ordinary=await buildCIPlan({eventName:'push',ref:'refs/heads/main',sha:commit,fetchLatest}),needs=needsFor(ordinary);needs['native-platforms'].result='failure';
 assert.notEqual(executeScript(root,script,{CI_PLAN:JSON.stringify(ordinary),CI_NEEDS:JSON.stringify(needs)}).status,0,'other platform failures remain required even after Linux SDK success');
});

test('AFT contracts run independently and actual result validation rejects any required non-success', async t => {
  const root=fixture(t),source=ci(),contracts=job(source,'aft-contracts'),result=job(source,'result');
  assert.match(contracts,/^    needs: metadata$/m);
  assert.match(contracts,/^    runs-on: ubuntu-24\.04$/m);
  assert.match(contracts,/requiredBranches\.aftContracts/);
  assert.match(contracts,/ref: \$\{\{ needs\.metadata\.outputs\.source \}\}/);
  assert.match(contracts,/node-version: ['"]22\.19\.0['"]/);
  assert.match(contracts,/persist-credentials: false/);
  assert.doesNotMatch(contracts,/download-artifact|upload-artifact|id-token: write|GH_TOKEN/);
  assert.match(result,/^    needs: \[[^\n]*\baft-contracts\b/m);
  const script=javascript(step(result,'Require every planned branch, including every CLI partition'));
  for (const [eventName,ref,required,manualNightly=false] of [
    ['push','refs/heads/main',true],['pull_request','refs/pull/42/merge',true],
    ['workflow_dispatch','refs/tags/pi-tidy-ui-v0.3.0',true],['schedule','refs/heads/main',true],
    ['workflow_dispatch','refs/heads/check/aft',true,true],
    ['push','refs/tags/pi-tidy-ui-v0.3.0',true],['push','refs/tags/occipital-v0.2.0',false],
  ]) {
    const plan=await buildCIPlan({eventName,ref,sha:commit,fetchLatest,manualNightly}),needs=needsFor(plan);
    const run=() => executeScript(root,script,{CI_PLAN:JSON.stringify(plan),CI_NEEDS:JSON.stringify(needs)});
    assert.equal(run().status,0,`${plan.kind}: all expected branches completed`);
    for (const status of ['failure','cancelled','skipped',undefined]) {
      if (status===undefined) delete needs['aft-contracts']; else needs['aft-contracts']={result:status};
      assert.equal(run().status===0,!required && (status==='skipped' || status===undefined),`${plan.kind}: ${status}`);
    }
  }
});

test('AFT setup and execution use the same plan and owned path; an execution failure stays nonzero', async t => {
  const root=fixture(t),contracts=job(ci(),'aft-contracts'),inputs=readInputs(),trace=join(root,'trace');
  const plan=await buildCIPlan({eventName:'schedule',ref:'refs/heads/main',sha:commit,fetchLatest});
  assert.match(contracts,/^      CI_PLAN: \$\{\{ needs\.metadata\.outputs\.plan \}\}$/m);
  for (const [name,phase] of [['Prepare exact AFT contract inputs','prepare'],['Verify both AFT contract catalogues offline','run']]) {
    const script=step(contracts,name).match(/^        run: (.+)$/m)?.[1];
    assert.ok(script);
    const invoke=status=>spawnSync(inputs.tools.bash,['-e','-c',`node() { printf '%s\\n' "$CI_PLAN" "$@" > "$TRACE"; return "$CONTROLLED_STATUS"; }; ${script}`],{
      cwd:repo,env:childEnv(root,{CI_PLAN:JSON.stringify(plan),TRACE:trace,RUNNER_TEMP:root,CONTROLLED_STATUS:String(status)},inputs),
      encoding:'utf8',timeout:10000,stdio:['ignore','pipe','pipe'],
    });
    assert.equal(invoke(0).status,0);
    const [seen,...args]=readFileSync(trace,'utf8').trimEnd().split('\n');
    assert.deepEqual(JSON.parse(seen),plan);
    assert.deepEqual(args,['tests/integration/aft-contracts.mjs',phase,join(root,'aft-contracts')]);
    assert.equal(invoke(17).status,17);
  }
});

test('actual daemon result and publication dependencies require the complete native regression branch',async t=>{
 const root=fixture(t),source=ci(),script=javascript(step(source,'Require every planned branch, including every CLI partition'));
 const plan=await buildCIPlan({eventName:'push',ref:'refs/tags/occipital-v0.2.0',sha:commit,fetchLatest:()=>{throw new Error('No latest lookup for daemon');}}),needs=needsFor(plan);
 const execute=candidate=>executeScript(root,script,{CI_PLAN:JSON.stringify(plan),CI_NEEDS:JSON.stringify(candidate)});
 assert.equal(execute(needs).status,0);
 for(const result of ['failure','cancelled','skipped',undefined]){
  const candidate=structuredClone(needs);if(result===undefined)delete candidate['daemon-regressions'];else candidate['daemon-regressions'].result=result;
  assert.notEqual(execute(candidate).status,0);
 }
 assert.match(job(source,'release-occipital'),/needs: \[metadata, native-linux, native-platforms, consumer-linux, delivery, daemon-regressions\]/);
 assert.match(job(source,'daemon-regressions'),/requiredBranches.daemonRegressions/);
 assert.match(job(source,'daemon-regressions'),/layer: daemon/);
});

test('complete role uses discovered requirements and fixed suites; CLI cannot narrow its planned partition',()=>{
 const source=readFileSync(join(repo,'.github/workflows/ci-checks.yml'),'utf8');
 assert.match(source,/resolveSelection\(process.cwd\(\), \{suite,/);assert.match(source,/selection.requirements.includes\(key\)/);
 assert.match(source,/--suite "\$CLI_SUITE"/);
 const shared=step(source,'Run shared integrations');
 assert.match(shared,/if: inputs.layer == 'shared'/);
 assert.match(shared,/--suite shared --network-isolated/);
 assert.doesNotMatch(source,/--files|--groups|--pattern|--skip|--affected-only|test:feature|upload-artifact/);
 assert.match(source,/Strict selected-host types\n        if: inputs.layer == 'node'/);
 assert.match(source,/--pi-version "\$PI_VERSION"/);assert.match(source,/--integration/);assert.match(source,/--shared-host/);assert.match(source,/--native-artifact/);
  const cachePath=source.match(/path: \$\{\{ runner\.temp \}\}\/([^/\s]+)\/environment\/cache\/npm\/_cacache/);
  assert.ok(cachePath,'only the owned content-addressed npm cache is retained');
  assert.ok(step(source,'Prepare exact host and required execution inputs').includes('--output "$RUNNER_TEMP/'+cachePath[1]+'"'),'cache and preparation must use the same owned root');
  const key=source.match(/^          key: (.+)$/m)[1];
  assert.ok(key.includes('inputs.pi'),'different Pi graphs must not freeze each other out of an immutable cache');
  assert.ok(key.includes('steps.selection.outputs.integration'),'profile packages must not depend on a core-only cache');
  for(const lock of ['package-lock.json','tests/fixtures/integration-profile/package-lock.json'])assert.ok(key.includes("'"+lock+"'"),'each dependency lock participates in the cache key');
});

test('only real release push tags can run publication or public-consumer release gates',()=>{
 const source=ci();
 for(const [name,product]of [['release-occipital','occipital'],['publish-occipital-npm','occipital'],['extension-package','pi-tidy-ui']]){
  assert.match(job(source,name),new RegExp("if: github.event_name == 'push' && startsWith\\(github.ref, 'refs/tags/"+product+"-v'\\)"));
 }
 assert.match(job(source,'extension-package'),/^    needs: \[[^\n]*\baft-contracts\b/m);
 assert.match(job(source,'extension-package'),/needs\[['"]aft-contracts['"]\]\.result == 'success'/);
 assert.doesNotMatch(job(source,'release-occipital'),/aft-contracts/);
 const consumers=readFileSync(join(repo,'.github/workflows/occipital-consumer.yml'),'utf8');
 assert.match(step(consumers,'Published delivery (pi-tidy-ui release only)'),/if: github.event_name == 'push' && startsWith\(inputs.release-ref, 'refs\/tags\/pi-tidy-ui-v'\)/);
 assert.match(job(source,'publish-occipital-npm'),/needs: \[metadata, release-occipital\]/);
});


test('actual metadata step preserves explicit ARM64 opt-in and rejects invalid inputs before writing outputs',t=>{
 const root=fixture(t),output=join(root,'outputs'),trace=join(root,'fetches'),preload=join(root,'metadata.mjs');
 writeFileSync(preload,`import {appendFileSync} from 'node:fs';globalThis.fetch=async(url,options)=>{if(url!=='https://registry.npmjs.org/@earendil-works%2Fpi-coding-agent/latest'||options.redirect!=='error')throw new Error('Unexpected metadata request');appendFileSync(process.env.FETCH_TRACE,'fetch\\n');if(process.env.RESPONSE_MODE==='unavailable')throw new Error('CONTROLLED_METADATA_UNAVAILABLE');const metadata=JSON.parse(process.env.METADATA);return Response.json(metadata,{status:Number(process.env.HTTP_STATUS),headers:{'Retry-After':'0'}});};`);
 const script=javascript(step(ci(),'Plan the complete fixed event obligations'));
 const execute=extra=>{
  writeFileSync(output,'');writeFileSync(trace,'');
  return executeScript(root,script,{EVENT_NAME:'push',EVENT_REF:'refs/heads/main',SOURCE_SHA:commit,WINDOWS_ARM64:'true',MANUAL_NIGHTLY:'false',GITHUB_OUTPUT:output,FETCH_TRACE:trace,RESPONSE_MODE:'ready',HTTP_STATUS:'200',METADATA:JSON.stringify({name:'@earendil-works/pi-coding-agent',version:'1.3.0'}),...extra},preload);
 };
 const enabled=execute({});assert.equal(enabled.status,0,enabled.stdout+enabled.stderr);assert.equal(readFileSync(trace,'utf8'),'fetch\n');
 const outputs=Object.fromEntries(readFileSync(output,'utf8').trim().split('\n').map(line=>{const at=line.indexOf('=');return [line.slice(0,at),line.slice(at+1)];}));
 const remaining=JSON.parse(outputs.remaining),targets=JSON.parse(outputs.targets),arm=remaining.find(row=>row.target==='windows-arm64-msvc');
 assert.equal(targets.length,6);assert.equal(remaining.length,5);assert.ok(arm);assert.deepEqual(arm.consumerMatrix.map(row=>row.node),['22.19.0']);
 assert.deepEqual(JSON.parse(outputs.plan).native.targets,targets);
 const cases=[
  ...['typo','TRUE','1',''].map(value=>({extra:{WINDOWS_ARM64:value},fetches:'',error:/CI_WINDOWS_ARM64 must be true or false/})),
  {extra:{MANUAL_NIGHTLY:'1'},fetches:'',error:/MANUAL_NIGHTLY must be true or false/},
  {extra:{RESPONSE_MODE:'unavailable'},error:/CONTROLLED_METADATA_UNAVAILABLE/},
  {extra:{HTTP_STATUS:'503'},fetches:'fetch\n'.repeat(4),error:/Pi latest metadata HTTP status 503/},
  {extra:{METADATA:JSON.stringify({name:'wrong-package',version:'1.3.0'})},error:/Unexpected Pi latest package identity/},
  ...[undefined,'^1.3.0','latest'].map(version=>({extra:{METADATA:JSON.stringify({name:'@earendil-works/pi-coding-agent',version})},error:/Expected an exact npm Pi latest version/})),
  {extra:{METADATA:JSON.stringify({name:'@earendil-works/pi-coding-agent',version:'0.9.0'})},error:/Pi latest is below minimum/},
 ];
 for(const {extra,fetches='fetch\n',error}of cases){
  const result=execute(extra);assert.equal(result.error,undefined);assert.notEqual(result.status,0,JSON.stringify(extra));
  assert.match(result.stderr,error);assert.equal(readFileSync(output,'utf8'),'','failure must not publish a partial plan');assert.equal(readFileSync(trace,'utf8'),fetches);
 }
});


test('actual reusable selection admits complete CLI shards or one fixed compatibility invocation, without narrowing',t=>{
 const root=fixture(t),source=readFileSync(join(repo,'.github/workflows/ci-checks.yml'),'utf8');
 const script=javascript(step(source,'Admit fixed check role and structural prerequisites'));
 const output=join(root,'selection-output'),nodeVersion=readInputs().node.version.slice(1);
 const execute=extra=>{
  writeFileSync(output,'');
  return executeScript(root,script,{CHECK_LAYER:'cli',PI_VERSION:'1.3.0',EXPECTED_NODE:nodeVersion,NIGHTLY:'false',CLI_COVERAGE:'compatibility',CLI_SHARD:'',GITHUB_OUTPUT:output,...extra});
 };
 for(const [coverage,shard,suite]of [['complete','1/4','cli'],['compatibility','','cli-compatibility']]){
  const result=execute({CLI_COVERAGE:coverage,CLI_SHARD:shard});
  assert.equal(result.status,0,result.stdout+result.stderr);
  const outputs=Object.fromEntries(readFileSync(output,'utf8').trim().split('\n').map(line=>line.split('=')));
  assert.equal(outputs.suite,suite);
  const receipt=JSON.parse(result.stdout.trim());
  assert.equal(receipt.coverage,coverage);
  assert.ok(receipt.selected.length>0);assert.ok(receipt.completeSelection.length>receipt.selected.length);
  if(coverage==='compatibility'){
   assert.equal(receipt.shard,null);assert.deepEqual(receipt.requirements,[]);
   assert.ok(receipt.selected.every(file=>file.startsWith('cli/editor/')||file.startsWith('cli/lifecycle/smoke/')));
   for(const requirement of ['native','shared','integration'])assert.equal(outputs[requirement],'false');
  }else assert.deepEqual(receipt.shard,{index:1,total:4});
 }
 for(const nightly of ['true','false']){
  const result=execute({CHECK_LAYER:'shared',NIGHTLY:nightly,CLI_COVERAGE:''});
  assert.equal(result.status,0,result.stdout+result.stderr);
  const receipt=JSON.parse(result.stdout.trim());
  assert.equal(receipt.suite,'shared');assert.equal(receipt.shard,null);
  assert.deepEqual(receipt.requirements,['native','shared']);
  assert.ok(receipt.selected.length>0);
  assert.ok(receipt.selected.every(file=>file.startsWith('integration/shared/')));
  assert.deepEqual(receipt.selected,receipt.completeSelection);
  const outputs=Object.fromEntries(readFileSync(output,'utf8').trim().split('\n').map(line=>line.split('=')));
  assert.deepEqual(outputs,{suite:'shared',native:'true',integration:'false',shared:'true'});
 }
 for(const extra of [{CLI_COVERAGE:'complete'},{CLI_COVERAGE:'compatibility'},{CLI_COVERAGE:'',CLI_SHARD:'1/4'}]){
  assert.notEqual(execute({CHECK_LAYER:'shared',...extra}).status,0);
  assert.equal(readFileSync(output,'utf8'),'');
 }
 for(const extra of [{CLI_COVERAGE:''},{CLI_COVERAGE:'unknown'},{CLI_COVERAGE:'complete'},{CLI_SHARD:'1/4'},{NIGHTLY:'true'},{CHECK_LAYER:'node'},{CHECK_LAYER:'node',CLI_COVERAGE:'',CLI_SHARD:'1/4'}]){
  const result=execute(extra);assert.notEqual(result.status,0,JSON.stringify(extra));
  assert.equal(readFileSync(output,'utf8'),'','invalid role must not publish partial selection');
 }
 const nightly=execute({NIGHTLY:'true',CLI_COVERAGE:'complete',CLI_SHARD:'1/4'});assert.equal(nightly.status,0,nightly.stderr);
});

test('actual physical role command invokes the selected suite once and propagates failure',t=>{
 const root=fixture(t),source=readFileSync(join(repo,'.github/workflows/ci-checks.yml'),'utf8');
 const body=step(source,'Run fixed physical CLI coverage').split('        run: |\n')[1];assert.ok(body);
 const script=body.split('\n').map(line=>line.replace(/^          /,'')).join('\n');
 const inputs=readInputs(),trace=join(root,'arguments');
 for(const [suite,shard]of [['cli','1/4'],['cli-compatibility','']]){
  const args=['scripts/test/run.mjs','--inputs',join(root,'check-inputs/inputs.json'),'--suite',suite,...(shard?['--shard',shard]:[]),'--network-isolated'];
  // The argument count frames each call; NUL cannot occur inside argv.
  const expected=Buffer.from([String(args.length),...args,''].join('\0'));
  for(const status of ['0','17']){
   writeFileSync(trace,'');
   const result=spawnSync(inputs.tools.bash,['-c',`set -e\nnode(){ printf '%s\\0' "$#" "$@" >> "$TRACE"; return "$CHILD_STATUS"; }\n${script}`],{cwd:repo,env:childEnv(root,{TRACE:trace,CHILD_STATUS:status,CLI_SUITE:suite,CLI_SHARD:shard,RUNNER_TEMP:root},inputs),encoding:'utf8',timeout:15000});
   assert.equal(result.status,Number(status),result.stderr);
   assert.deepEqual(readFileSync(trace),expected,`${suite}: one invocation with child status ${status}`);
  }
 }
});


test('exact extension-note obligation follows npm success with isolated GitHub-only permissions', async t => {
  const source = ci(), notes = job(source, 'release-extension');
  assert.match(notes, /needs: \[metadata, extension-package\]/);
  assert.match(notes, /github.event_name == 'push'.*refs\/tags\/pi-tidy-ui-v/);
  assert.match(notes, /^    permissions:\n      contents: write$/m);
  assert.doesNotMatch(notes, /id-token:|npm publish|upload-artifact|NPM_TOKEN/);
  assert.match(notes, /ref: \$\{\{ needs.metadata.outputs.source \}\}/);
  assert.match(notes, /fetch-depth: 0/);
  assert.match(notes, /run: node scripts\/release\/github-release.mjs "\$RELEASE_TAG"/);
  const root = fixture(t), script = javascript(step(source, 'Require every planned branch, including every CLI partition'));
  const plan = await buildCIPlan({ eventName: 'push', ref: 'refs/tags/pi-tidy-ui-v0.4.0', sha: commit, fetchLatest });
  const needs = needsFor(plan);
  assert.equal(executeScript(root, script, { CI_PLAN: JSON.stringify(plan), CI_NEEDS: JSON.stringify(needs) }).status, 0);
  for (const result of ['failure', 'cancelled', 'skipped']) {
    assert.notEqual(executeScript(root, script, { CI_PLAN: JSON.stringify(plan),
      CI_NEEDS: JSON.stringify({ ...needs, 'release-extension': { result } }) }).status, 0);
  }
});

test('actual metadata changelog command admits independent pending work and rejects an unprepared product tag', t => {
  const root = fixture(t), inputs = readInputs();
  for (const file of ['scripts/release/release-notes.mjs', 'scripts/release/changelog.mjs',
    'scripts/release/version.mjs', 'src/occipital/version.ts']) {
    mkdirSync(dirname(join(root, file)), { recursive: true });
    copyFileSync(join(repo, file), join(root, file));
  }
  writeFileSync(join(root, 'package.json'), JSON.stringify({ type: 'module', version: '0.0.0', files: ['CHANGELOG.md'], pi: { changelogPath: '' } }));
  writeFileSync(join(root, 'CHANGELOG.md'), '# Extension\n\n## [Unreleased]\n\n## [0.4.0] - 2026-11-03\n\n- Released extension.\n');
  mkdirSync(join(root, 'docs/occipital'), { recursive: true });
  writeFileSync(join(root, 'docs/occipital/CHANGELOG.md'), '# Native\n\n## [Unreleased]\n\n- Pending native work.\n');
  const command = step(ci(), 'Validate product changelogs and exact release entry').match(/^        run: (.+)$/m)?.[1];
  assert.ok(command);
  for (const [ref, passes] of [['refs/heads/main', true], ['refs/tags/pi-tidy-ui-v0.4.0', true], ['refs/tags/occipital-v0.3.0', false]]) {
    const result = spawnSync(inputs.tools.bash, ['-e', '-c', command], { cwd: root,
      env: childEnv(join(root, 'environment'), { RELEASE_REF: ref }, inputs), encoding: 'utf8', timeout: 10000 });
    assert.equal(result.status === 0, passes, result.stdout + result.stderr);
  }
});

function linuxIsolation(t, workflow, {failUpdates = 0, installStatus = 0, probeStatus = 0, missingSources = false} = {}) {
  const root = fixture(t), inputs = readInputs(), trace = join(root, 'trace');
  const source = readFileSync(join(repo, '.github/workflows', workflow), 'utf8');
  const body = step(source, 'Prepare enforced Linux network isolation').split('        run: ')[1];
  const script = body.replace(/^\|\n/, '').replace(/^          /gm, '');
  const stubs = join(root, 'commands.bash');
  writeFileSync(trace, '');
  writeFileSync(stubs, `
    updates=0
    record() { local IFS='|'; printf '%s\\n' "$*" >> "$TRACE"; }
    test() {
      if [[ $* == '-s /etc/apt/sources.list.d/ubuntu.sources' ]]; then [[ $MISSING == false ]]; else builtin test "$@"; fi
    }
    sleep() { record sleep "$@"; }
    sudo() {
      record "$@"
      case "$1" in
        apt-get)
          if [[ " $* " == *' update '* ]]; then
            (( ++updates > FAIL_UPDATES )) || return 100
          else
            return "$INSTALL_STATUS"
          fi ;;
        tee|apparmor_parser) return 0 ;;
        *) return 99 ;;
      esac
    }
    function /usr/bin/bwrap { record bwrap "$@"; return "$PROBE_STATUS"; }
  `);
  const result = spawnSync(inputs.tools.bash, ['-e', '-o', 'pipefail', '-c', script], {
    // A socket on stdin can make Bash read .bashrc instead of the inert commands in BASH_ENV.
    cwd: repo, encoding: 'utf8', timeout: 15000, stdio: ['ignore', 'pipe', 'pipe'],
    env: childEnv(root, {BASH_ENV: stubs, TRACE: trace, FAIL_UPDATES: failUpdates, MISSING: missingSources,
      INSTALL_STATUS: installStatus, PROBE_STATUS: probeStatus}, inputs),
  });
  assert.equal(result.error, undefined);
  const calls = readFileSync(trace, 'utf8').trimEnd().split('\n').filter(Boolean).map(line => line.split('|'));
  const operations = calls.map(([command, ...args]) => {
    if (command === 'sleep') return `sleep ${args.join(' ')}`;
    if (command === 'apt-get') return args.includes('update') ? 'update' : 'install';
    return command;
  });
  return {result, calls, operations};
}

for (const workflow of ['ci.yml', 'ci-checks.yml', 'occipital.yml']) {
  test(`${workflow}: Linux isolation only uses Ubuntu for both index refresh and bubblewrap installation`, t => {
    const {result, calls, operations} = linuxIsolation(t, workflow);
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(operations, ['update', 'install', 'bwrap', 'bwrap']);
    for (const args of calls.slice(0, 2)) {
      assert.ok(args.includes('Dir::Etc::sourcelist=/etc/apt/sources.list.d/ubuntu.sources'));
      assert.ok(args.includes('Dir::Etc::sourceparts=/dev/null'));
      assert.ok(!args.includes('--allow-unauthenticated'));
    }
    assert.ok(calls[0].includes('--error-on=any'), 'a failed index must not silently fall back to stale data');
    assert.ok(calls[0].includes('--no-list-cleanup'), 'a scoped refresh must preserve unrelated indexes');
    assert.ok(calls[1].includes('install') && calls[1].includes('bubblewrap'));
    for (const probe of calls.slice(2)) assert.ok(probe.includes('--unshare-user') && probe.includes('--unshare-net'));
    const missing = linuxIsolation(t, workflow, {missingSources: true});
    assert.notEqual(missing.result.status, 0);
    assert.deepEqual(missing.operations, [], 'never fall back to the full runner source list');
  });

  test(`${workflow}: Linux isolation retries only failed updates and stops after three attempts`, t => {
    for (const failUpdates of [1, 2, 3]) {
      const {result, calls, operations} = linuxIsolation(t, workflow, {failUpdates});
      const exhausted = failUpdates === 3;
      assert.equal(result.status, exhausted ? 100 : 0, result.stderr);
      assert.deepEqual(operations, ['update', 'sleep 5', 'update', ...(failUpdates > 1 ? ['sleep 15', 'update'] : []),
        ...(exhausted ? [] : ['install', 'bwrap', 'bwrap'])]);
      for (const args of calls.filter(args => args.includes('update'))) assert.deepEqual(args, calls[0]);
    }
  });

  test(`${workflow}: Linux isolation propagates install and final namespace failures without retrying APT`, t => {
    const install = linuxIsolation(t, workflow, {installStatus: 42});
    assert.equal(install.result.status, 42);
    assert.deepEqual(install.operations, ['update', 'install']);
    const probe = linuxIsolation(t, workflow, {probeStatus: 17});
    assert.equal(probe.result.status, 17);
    assert.deepEqual(probe.operations, ['update', 'install', 'bwrap', 'tee', 'apparmor_parser', 'bwrap']);
  });
}

function sharedHostPreparation(t, nightly, {curlStatus = 0, checksumStatus = 0, unzipStatus = 0} = {}) {
  const root = fixture(t), inputs = readInputs();
  const source = readFileSync(join(repo, '.github/workflows/ci-checks.yml'), 'utf8');
  const selected = step(source, 'Prepare fixed isolated Subconscious host prerequisite');
  const body = selected.split('        run: |\n')[1];
  assert.ok(body);
  const script = body.split('\n').map(line => line.replace(/^          /, '')).join('\n');
  const commands = `
    curl() { printf 'curl\\n' >> "$TRACE"; printf '%s\\n' "$@" > "$CURL_ARGS"; return "$CURL_STATUS"; }
    sha256sum() { printf 'sha256sum\\n' >> "$TRACE"; IFS= read -r checksum; printf '%s\\n' "$checksum" > "$CHECKSUM_INPUT"; return "$CHECKSUM_STATUS"; }
    unzip() { printf 'unzip\\n' >> "$TRACE"; printf '%s\\n' "$@" > "$UNZIP_ARGS"; return "$UNZIP_STATUS"; }
    chmod() { printf 'chmod\\n' >> "$TRACE"; printf '%s\\n' "$@" > "$CHMOD_ARGS"; }
  `;
  const result = spawnSync(inputs.tools.bash, ['-e', '-o', 'pipefail', '-c', commands + script], {
    cwd: repo, encoding: 'utf8', timeout: 15000,
    env: childEnv(root, {NIGHTLY: String(nightly), RUNNER_TEMP: root, TRACE: join(root, 'trace'),
      CURL_ARGS: join(root, 'curl-args'), CHECKSUM_INPUT: join(root, 'checksum-input'),
      UNZIP_ARGS: join(root, 'unzip-args'), CHMOD_ARGS: join(root, 'chmod-args'),
      CURL_STATUS: String(curlStatus), CHECKSUM_STATUS: String(checksumStatus), UNZIP_STATUS: String(unzipStatus)}, inputs),
  });
  assert.equal(result.error, undefined);
  return {root, result, lines: name => readFileSync(join(root, name), 'utf8').trimEnd().split('\n')};
}

test('actual shared-host preparation applies bounded fixed-interval retries only to nightly downloads', t => {
  for (const nightly of [false, true]) {
    const {root, result, lines} = sharedHostPreparation(t, nightly);
    assert.equal(result.status, 0, result.stdout + result.stderr);
    const args = lines('curl-args');
    assert.ok(args.includes('--fail')); assert.ok(args.includes('--location'));
    assert.equal(args[args.indexOf('--output') + 1], join(root, 'shared-host/host.zip'));
    assert.equal(args.at(-1), 'https://github.com/cortexkit/subconscious/releases/download/subc-core-v0.20.83/ck-subc-linux-x64.zip');
    for (const [flag, value] of [['--retry', '5'], ['--retry-delay', '10'], ['--retry-max-time', '120'], ['--connect-timeout', '15'], ['--max-time', '30']]) {
      if (nightly) { assert.ok(args.includes(flag), flag); assert.equal(args[args.indexOf(flag) + 1], value); }
      else assert.ok(!args.includes(flag), 'ordinary CI must retain its original acquisition policy: ' + flag);
    }
    assert.ok(!args.includes('--retry-all-errors'), 'permanent acquisition failures are not transient retries');
    assert.deepEqual(lines('checksum-input'), ['c905fd8c5eba045c38fb61dd0c6c0ffc8254ae2cb0be50ef1017cde5470e62c4  ' + join(root, 'shared-host/host.zip')]);
    assert.deepEqual(lines('unzip-args'), ['-j', join(root, 'shared-host/host.zip'), 'ck-subc', '-d', join(root, 'shared-host')]);
    assert.deepEqual(lines('chmod-args'), ['700', join(root, 'shared-host/ck-subc')]);
    assert.deepEqual(lines('trace'), ['curl', 'sha256sum', 'unzip', 'chmod']);
  }
  const source = readFileSync(join(repo, '.github/workflows/ci-checks.yml'), 'utf8');
  assert.match(step(source, 'Prepare fixed isolated Subconscious host prerequisite'),
    /^          NIGHTLY: \$\{\{ inputs\.nightly \}\}$/m, 'download policy must use the caller\'s nightly input');
});

test('actual shared-host preparation propagates exhausted download failure without validating or extracting partial input', t => {
  for (const nightly of [false, true]) {
    const {result, lines} = sharedHostPreparation(t, nightly, {curlStatus: 22});
    assert.equal(result.status, 22);
    assert.deepEqual(lines('trace'), ['curl']);
  }
});

test('actual shared-host preparation never retries or admits failed integrity and extraction', t => {
  for (const nightly of [false, true]) {
    for (const [failure, status, expected] of [['checksumStatus', 1, ['curl', 'sha256sum']], ['unzipStatus', 9, ['curl', 'sha256sum', 'unzip']]]) {
      const {result, lines} = sharedHostPreparation(t, nightly, {[failure]: status});
      assert.equal(result.status, status);
      assert.deepEqual(lines('trace'), expected);
    }
  }
});
