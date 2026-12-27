import assert from 'node:assert/strict';
import type { TestContext } from 'node:test';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmod, cp, mkdir, mkdtemp, readFile, rm, symlink, utimes, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { childEnv, digest, readInputs, toolPath } from '../../../scripts/test/context.mjs';

const inputs = readInputs(), repo = resolve(import.meta.dirname, '../../..');
export const skip = process.platform === 'win32';
const make = skip ? '' : toolPath('make', inputs), bash = skip ? '' : toolPath('bash', inputs);
if (!skip) assert.match(spawnSync(make, ['--version'], { env: childEnv(join(process.env.TIDY_TEST_ROOT!, 'make-prerequisite')), encoding: 'utf8' }).stdout, /GNU Make/);

export async function fixture(t: TestContext) {
  const root = await mkdtemp(join(process.env.TIDY_TEST_ROOT!, 'tidy-make space-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  for (const file of ['Makefile', 'rust-toolchain.toml', 'scripts', 'src/occipital/version.ts']) {
    await mkdir(resolve(root, file, '..'), { recursive: true });
    await cp(join(repo, file), join(root, file), { recursive: true });
  }
  const bin = join(root, 'bin'), log = join(root, 'commands.jsonl'), control = join(root, 'control.json');
  // The parent-owned API prints its safe projection; the wrapper must never copy reports.
  await writeFile(join(root, 'scripts/test/consumer-diagnostics.mjs'), `
import {appendFileSync} from 'node:fs';
export function printConsumerDiagnostics(preparation) {
  appendFileSync(${JSON.stringify(log)}, JSON.stringify({tool:'consumer-diagnostics',preparation})+'\\n');
  console.log(JSON.stringify({phaseDurationsMs:{lock:17},archiveRecords:2}));
}
`);
  await mkdir(bin); await mkdir(join(root, 'cargo-home')); await writeFile(join(root, 'inputs.json'), '{}');
  await writeFile(control, '{}');
  await mkdir(join(root, '.cargo')); await writeFile(join(root, '.cargo/config.toml'), '[build]\nincremental = false\n');
  // Real Make/Bash execute the recipes. Inert tools observe order and fail-closed routing.
  const stub = `#!${process.execPath}
import {appendFileSync, existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync} from 'node:fs';
import {basename, dirname, join, resolve} from 'node:path';
import {spawnSync} from 'node:child_process';
const root=${JSON.stringify(root)}, tool=basename(process.argv[1]), args=process.argv.slice(2), control=JSON.parse(readFileSync(${JSON.stringify(control)}));
if(tool==='node' && control.rejectRustNode) {console.error('unexpected Node from the Rust bin directory');process.exit(72);}
if(tool==='node' && args[0]==='-e') {
 if(!control.realNodeProbe) process.exit(0);
 const result=spawnSync(${JSON.stringify(inputs.node.path)},args,{env:process.env,stdio:'inherit'});
 if(result.error) console.error(result.error.message);
 process.exit(result.status??72);
}
if(tool==='uname') {console.log(control.arch ?? 'x86_64');process.exit(0);}
if(tool==='getconf') {console.log('glibc '+(control.baseline ?? '2.28'));process.exit(0);}
if(tool==='node' && (args.includes('--input-type=module') || (args[0]!=='--version' && existsSync(join(root,'crates/occipital/Cargo.toml'))))) {
 const r=spawnSync(${JSON.stringify(process.execPath)},args,{env:process.env,stdio:'inherit'});process.exit(r.status??1);
}
// Observe actual Cargo inputs before Make removes the snapshot. A missing manifest
// is recorded, not supplied by the stub or mistaken for an injected phase failure.
const cwd = process.cwd(), observation = {};
if(tool==='cargo' && args[0]!=='--version') {
  const index = args.findIndex(arg=>arg==='--manifest-path' || arg.startsWith('--manifest-path='));
  let manifest = join(cwd,'Cargo.toml');
  if(index>=0) manifest=resolve(args[index]==='--manifest-path' ? args.splice(index,2)[1] : args.splice(index,1)[0].slice('--manifest-path='.length));
  const project = dirname(manifest), tree = basename(dirname(project))==='crates' ? dirname(dirname(project)) : cwd;
  const read = file => existsSync(file) ? readFileSync(file,'utf8') : null;
  const paths = [process.env.HOME,process.env.TIDY_TEST_ROOT,process.env.TMPDIR,process.env.TMP,process.env.TEMP].map(p=>realpathSync(p));
  Object.assign(observation, {project,tree,paths,manifest:read(manifest),lock:read(join(project,'Cargo.lock')),
    repoConfig:read(join(tree,'.cargo/config.toml')),sharedProtocol:read(join(tree,'protocol/syntax-v4/vectors.json')),
    application:existsSync(join(tree,'crates/occipital/Cargo.toml')),main:read(join(tree,'crates/occipital/src/main.rs')),
    producer:['vendor/bat','crates/grammars/Cargo.toml','crates/grammars/src','build/grammars/NOTICE','build/grammars/.inputs.sha256'].filter(p=>existsSync(join(tree,p))),
    recipe:read(join(tree,'crates/grammars/recipe.json')), vocabulary:read(join(tree,'crates/vocabulary_build.rs')),
    dump:existsSync(join(tree,'build/grammars/grammars.dump')) ? readFileSync(join(tree,'build/grammars/grammars.dump')).toString('hex') : null});
}
appendFileSync(${JSON.stringify(log)},JSON.stringify({tool,args,cwd,...observation,path:process.env.PATH,offline:process.env.CARGO_NET_OFFLINE,home:process.env.CARGO_HOME,testRoot:process.env.TIDY_TEST_ROOT,autoInstall:process.env.RUSTUP_AUTO_INSTALL,toolchain:process.env.RUSTUP_TOOLCHAIN,ambient:process.env.AMBIENT_POISON})+'\\n');
if(args[0]==='--version') {
 if(control.missing) {console.error('pinned toolchain is not installed');process.exit(69);}
 console.log(tool+' '+(control.rust??'1.99.0')+' (fixture)');process.exit(0);
}
if(args[0]===control.fail || args.includes(control.fail)) process.exit(71);
// Reproduction writes the dump. Only the separate JS notice writer can supply NOTICE.
if(tool==='cargo' && observation.project===join(observation.tree,'crates/grammars')) {
  const {project} = observation;
  if(args[0]==='metadata') {
    const pkg = {name:'grammars',version:'0.0.0',source:null,manifest_path:join(project,'Cargo.toml')};
    console.log(JSON.stringify({workspace_root:project,packages:[pkg]}));
  }
  if(args[0]==='run') {
    const [command,input,out,...extra] = args.slice(args.indexOf('--')+1);
    if(command!=='reproduce' || extra.length || realpathSync(join(input,'crates/grammars'))!==realpathSync(project) ||
       realpathSync(dirname(resolve(out)))!==dirname(realpathSync(input))) throw Error('Expected reproduce ROOT OUT with a sibling output');
    mkdirSync(out);
    writeFileSync(join(out,'grammars.dump'), Buffer.from([0, 255, 1]));
  }
  process.exit(0);
}
if(tool==='docker') {
 if(args[0]!=='run') process.exit(0);
 const env={PATH:${JSON.stringify(bin)}+':/usr/bin:/bin'};
 for(let i=0;i<args.length;i++) if(args[i]==='--env') {const pair=args[++i], n=pair.indexOf('=');if(n>=0)env[pair.slice(0,n)]=pair.slice(n+1);}
 env.HOME=join(root,'docker-home');
 const result=spawnSync(${JSON.stringify(bash)},args.slice(args.indexOf('bash')+1),{env,stdio:'inherit'});process.exit(result.status??1);
}
if(tool==='readelf') {console.log('  0x0010:   Name: GLIBC_'+(control.glibc??'2.28')+'  Flags: none  Version: 2');process.exit(0);}
if(tool==='cargo' && args[0]==='build') {
  const i=args.indexOf('--target'), target=control.alternateTarget ?? (i<0?'':args[i+1]), path=join(process.env.CARGO_TARGET_DIR,target,'release');mkdirSync(path,{recursive:true});
  if(control.editDuringBuild) writeFileSync(join(root,'.cargo/config.toml'),'[build]\\nincremental = true\\n');
  if(control.editCompiler) writeFileSync(join(root,'crates/grammars/src/lib.rs'),'// B\\n');
  writeFileSync(join(path,'occipital'),'#!/bin/sh\\n[ "$1" = --version ] || exit 1\\nprintf "%s\\\\n" "occipital '+(control.version ?? '0.0.0')+'"\\n# '+(control.marker ?? 'inert executable')+'\\n',{mode:0o700});
}
`;
  for (const name of ['node', 'npm', 'cargo', 'rustc', 'readelf', 'docker', 'uname', 'getconf']) {
    await writeFile(join(bin, name), stub); await chmod(join(bin, name), 0o700);
  }
  const env = childEnv(join(root, 'environment'), { PATH: bin + ':' + inputs.tools.bin,
    NODE: join(bin, 'node'), NPM: join(bin, 'npm'), RUST_ROOT: root, CARGO_HOME: join(root, 'cargo-home'), CARGO_TARGET_DIR: join(root, 'custom target'), INPUTS: join(root, 'inputs.json'), EXPECTED_NODE: '22.19.0', RUSTUP_TOOLCHAIN: 'ambient-toolchain-must-not-win', AMBIENT_POISON: 'must-not-reach-rust' });
  const run = (args: string[], extra: NodeJS.ProcessEnv = {}) => spawnSync(make, ['--no-print-directory', ...args], { cwd: root, encoding: 'utf8', env: { ...env, ...extra } });
  const entries = async () => { try { return (await readFile(log, 'utf8')).trim().split('\n').filter(Boolean).map(line => JSON.parse(line)); } catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []; throw error; } };
  const set = (value: object) => writeFile(control, JSON.stringify(value));
  const gnu = (target: string) => spawnSync(bash, ['scripts/release/linux-gnu.sh', target], { cwd: root, env, encoding: 'utf8' });
  const installed = (suite: string, ref = '', target = 'x86_64-unknown-linux-gnu') => spawnSync(bash, ['scripts/release/installed-linux-gnu.sh', target, suite, root, join(root, 'artifact'), ref], { cwd: root, env, encoding: 'utf8' });
  return { root, env, run, entries, set, gnu, installed };
}

// Tiny, Git-free inputs exercise the real selector, fingerprint and publication.
// The producer always returns identical bytes, even after a compiler-only change.
export const dump = Buffer.from([0, 255, 1]);
const source = Buffer.from('name: Demo\n'), path = 'bat/assets/syntaxes/demo/Demo.sublime-syntax';
const blob = createHash('sha1').update(`blob ${source.length}\0`).update(source).digest('hex');
export const recipe = JSON.stringify({ schema: 1, bat: '1'.repeat(40),
  modules: [['assets/syntaxes/demo', '2'.repeat(40)]], inputs: [[path, blob, digest(source)]],
  output: { length: dump.length, sha256: digest(dump) } });

export async function nativeFixture(t: TestContext, mode: 'ready' | 'cold' | 'local' = 'ready') {
  const f = await fixture(t), { root } = f;
  const project = join(root, 'crates/grammars'), app = join(root, 'crates/occipital');
  const output = join(root, 'build/grammars'), definition = join(root, 'vendor', path);
  const compiler = join(project, 'src/lib.rs'), helper = join(root, 'occipital'), record = join(root, '.occipital-build.json');
  const edit = async (marker: string) => {
    await writeFile(compiler, `// ${marker}\n`);
    await utimes(compiler, 1, 1); // Same size and timestamp for every revision.
  };
  await mkdir(project, { recursive: true });
  await mkdir(join(app, 'src'), { recursive: true });
  await writeFile(join(app, 'Cargo.toml'), '[package]\nname = "occipital"\nversion = "0.0.0"\n');
  await writeFile(join(app, 'Cargo.lock'), '# application lock\n');
  await writeFile(join(app, 'src/main.rs'), 'fn main() {}\n');
  await writeFile(join(root, 'crates/vocabulary_build.rs'), '// shared traversal\n');
  await writeFile(join(project, 'recipe.json'), recipe);
  if (mode === 'ready') {
    // A platform checkout can consume the artifact without even importing the producer.
    for (const name of ['build-grammars', 'grammar-inputs']) await rm(join(root, `scripts/${name}.mjs`));
    await mkdir(output, { recursive: true });
    await writeFile(join(output, 'grammars.dump'), dump);
  } else {
    f.env.NODE = process.execPath;
    await cp(join(repo, 'crates/grammars/sources.mjs'), join(project, 'sources.mjs'));
    await mkdir(join(project, 'src'));
    await writeFile(join(project, 'Cargo.toml'), '[package]\nname = "grammars"\nversion = "0.0.0"\n');
    await writeFile(join(project, 'Cargo.lock'), '# grammar lock\n');
    await edit('A');
    await mkdir(join(root, 'vendor/bat/assets/patches'), { recursive: true });
    await mkdir(dirname(definition), { recursive: true });
    await writeFile(definition, source);
    await writeFile(join(root, 'scripts/release/native-notices.mjs'), `
import {appendFile, mkdir, readFile, writeFile} from 'node:fs/promises';
import {join} from 'node:path';
export async function prepareNotices({metadata,output}) {
  const marker = await readFile(join(metadata.workspace_root,'src/lib.rs'),'utf8');
  const control = JSON.parse(await readFile(${JSON.stringify(join(root, 'control.json'))}));
  await mkdir(output);
  await writeFile(join(output,'NOTICE'),'fixture attribution\\n'+marker);
  await appendFile(${JSON.stringify(join(root, 'commands.jsonl'))},JSON.stringify({tool:'notice'})+'\\n');
  return {inventory:[{name:'fixture'}],gaps:control.fail==='notice'?['fixture gap']:[]};
}
`);
    if (mode === 'local') {
      // Seed a valid prior generation so an absent dependency cannot mask an
      // independent failure in the install, reuse or freshness checks.
      const result = f.run(['grammars']);
      assert.equal(result.status, 0, result.stderr);
      for (const file of [helper, record]) await assert.rejects(readFile(file), { code: 'ENOENT' });
      await rm(join(root, 'commands.jsonl'));
    }
  }
  const caller = join(root, 'caller tools');
  await mkdir(caller);
  await symlink(process.execPath, join(caller, 'node'));
  const viaPath = { NODE: undefined, PATH: `${caller}:${f.env.PATH}` };
  return { ...f, output, definition, compiler, edit, helper, record, caller, viaPath };
}
