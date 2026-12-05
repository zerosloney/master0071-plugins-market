#!/usr/bin/env node
// verify.mjs 的 fixture 测试（--test-cmd 注入假命令 + CHECK_LOOP_ROOT 注入夹具根，不触真实 npm test 与 dotnet）
// 断言：①绿路径（假过 + 空夹具闭环）exit 0；②步骤 1 假败 exit 1 且不出全绿；
// ③步骤 2 配对断裂夹具 exit 1（verify 自身标记断言——孙进程 stdio inherit 输出不进本测试管道）；
// ④⑤⑥凭证落账三态（绿落带 testCmd 标记 / check-loop 红不落 / 无汇总行省略计数键）；
// ⑦生产模式（不给 --test-cmd）夹具根缺引擎脚本 → 首门 scripts-syntax 红、exit 1、落失败行——
//   拒绝装户仓静默跳门的假绿回落（2026-10-09 guardian-selfcheck 改口径）。
// 用法：node .agents/scripts/verify.test.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { hasFreshVerifyLine } from '../scripts/policy.mjs';
import { dirtyTreeDigest } from '../scripts/lib/kit-kernel.mjs';

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const VERIFY = path.join(SCRIPT_DIR, '..', 'scripts', 'verify.mjs'); // 插件化落位（2026-10-27 迁移）：测试在 test/，被测件在 ../scripts/

let pass = 0;
let fail = 0;
const check = (desc, cond, detail = '') => {
  if (cond) { pass++; console.log(`PASS  ${desc}`); }
  else { fail++; console.log(`FAIL  ${desc}${detail ? `\n${detail}` : ''}`); }
};

// 空闭环夹具（四目录齐全、无文档 → check-loop 无断档；枚举单源随 fixture 内联——check-loop 启动段 fail-loud 要求）
const mkfix = () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'verify-fix-'));
  for (const s of ['intents', 'specs', 'plans', 'incidents']) fs.mkdirSync(path.join(d, 'workflow', s), { recursive: true });
  fs.mkdirSync(path.join(d, '.agents', 'config'), { recursive: true });
  fs.writeFileSync(path.join(d, '.agents', 'config', 'workflow-enums.txt'), [
    'doc.status.all=draft approved done superseded cancelled',
    'doc.status.confirmed=approved done superseded cancelled',
    'doc.status.active=draft approved',
    'doc.status.terminal=done superseded cancelled',
    'doc.status.abandoned=superseded cancelled',
    'incident.status.all=open fixed closed',
    'incident.status.active=open',
    'level.all=L1 L2 L3',
    '',
  ].join('\n'), 'utf8');
  return d;
};
// 配对断裂夹具（L1 intent 无同名 plan → hard-block）
const mkBroken = () => {
  const d = mkfix();
  // 第 1 批降档（2026-10-21）起配对断裂降 WARN——红路径载体改为红线判低（仍 hard）：
  // L1 plan 勾触达红线 → 协作道不受理 STOP 级改动。
  fs.writeFileSync(path.join(d, 'workflow', 'plans', '2026-09-12-lonely.md'), [
    '---', '状态: done', '级别: L1', '日期: 2026-09-12', '---', '# PLAN — lonely', '',
    '## 改动面', '',
    '- [x] 改公共接口签名 → 级别至少 L2', '',
  ].join('\n'), 'utf8');
  return d;
};
// 假命令（绝对路径直调，不依赖 PATH，跨平台无引号问题）；out 可选输出汇总行
const mkCmd = (code, out = '') => {
  const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'verify-cmd-')), `exit${code}.mjs`);
  fs.writeFileSync(f, `process.stdout.write(${JSON.stringify(out)});process.exit(${code});`, 'utf8');
  return f;
};
const run = (argv, opts = {}) => spawnSync(process.execPath, [VERIFY, ...argv], { encoding: 'utf8', ...opts });

// ---- 场景 1：绿路径——假过 + 空夹具闭环 → exit 0 ----
{
  const root = mkfix();
  const r = run(['--test-cmd', `node ${mkCmd(0)}`], { env: { ...process.env, CHECK_LOOP_ROOT: root } });
  check('场景 1：exit 0', r.status === 0, `exit=${r.status}\n${r.stdout}\n${r.stderr}`);
  check('场景 1：两步全过且输出全绿', r.stdout.includes('✅ 1/2') && r.stdout.includes('✅ 2/2') && r.stdout.includes('全绿'), r.stdout);
  fs.rmSync(root, { recursive: true, force: true });
}

// ---- 场景 2：红路径步骤 1——假败 → exit 1、fail-fast 不出全绿；失败行留痕（2026-10-09）；
//              门输出留痕 tmp/verify-<id>.log + 尾部回显（2026-10-21 verify-diet ①）----
{
  const root = mkfix();
  const r = run(['--test-cmd', `node ${mkCmd(3, 'boom-line\n')}`], { env: { ...process.env, CHECK_LOOP_ROOT: root } });
  check('场景 2：exit 1', r.status === 1, `exit=${r.status}\n${r.stdout}\n${r.stderr}`);
  check('场景 2：步骤 1 失败标记在 stderr，且不输出全绿', r.stderr.includes('❌ 1/2') && !r.stdout.includes('全绿'), `${r.stdout}\n${r.stderr}`);
  const vp = path.join(root, '.agents', 'verifications.jsonl');
  const lines = fs.existsSync(vp) ? fs.readFileSync(vp, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [];
  check('场景 2：测试步红 → 失败行留痕（exitCode 3 + suite=test）',
    lines.length === 1 && lines[0].exitCode === 3 && lines[0].suite === 'test' && typeof lines[0].ts === 'string',
    `lines=${JSON.stringify(lines)}`);
  check('场景 2：失败行带归因（real）', lines[0].attribution === 'real', JSON.stringify(lines[0]));
  check('场景 2：stderr 回显归因', r.stderr.includes('归因 real'), r.stderr);
  const log = path.join(root, 'tmp', 'verify-test.log');
  const logText = fs.existsSync(log) ? fs.readFileSync(log, 'utf8') : '';
  check('场景 2：失败门输出落 tmp/verify-<id>.log（头部事实 + 完整 stdout）',
    logText.includes('# gate=test') && logText.includes('status=3') && logText.includes('boom-line'),
    `log=${logText.slice(0, 300)}`);
  check('场景 2：stderr 回显门输出尾部（红可当场定性）',
    r.stderr.includes('门输出尾部') && r.stderr.includes('boom-line') && String(lines[0]?.note || '').includes('log'),
    `stderr=${r.stderr.slice(-500)}`);
  fs.rmSync(root, { recursive: true, force: true });
}

// ---- 场景 3：红路径步骤 2——配对断裂夹具 → exit 1 ----
{
  const root = mkBroken();
  const r = run(['--test-cmd', `node ${mkCmd(0)}`], { env: { ...process.env, CHECK_LOOP_ROOT: root } });
  check('场景 3：exit 1', r.status === 1, `exit=${r.status}\n${r.stdout}\n${r.stderr}`);
  check('场景 3：步骤 2 失败标记在 stderr，且不输出全绿', r.stderr.includes('❌ 2/2') && !r.stdout.includes('全绿'), `${r.stdout}\n${r.stderr}`);
  fs.rmSync(root, { recursive: true, force: true });
}

// ---- 场景 4：绿路径凭证落账（2026-10-07 verify-evidence）——全绿后 fixture 台账出合法绿行 ----
{
  const root = mkfix();
  const r = run(['--test-cmd', `node ${mkCmd(0, '合计: PASS 3 / FAIL 0\n')}`], { env: { ...process.env, CHECK_LOOP_ROOT: root } });
  const vp = path.join(root, '.agents', 'verifications.jsonl');
  const line = fs.existsSync(vp) ? JSON.parse(fs.readFileSync(vp, 'utf8').trim()) : null;
  check('场景 4：全绿 → verifications.jsonl 落绿行（exitCode 0 + 计数捕获 + testCmd 夹具标记防混生产）',
    r.status === 0 && line !== null && line.exitCode === 0 && line.passed === 3 && line.failed === 0
      && line.testCmd === true && typeof line.ts === 'string' && r.stdout.includes('凭证已落账'),
    `exit=${r.status} line=${JSON.stringify(line)}`);
  fs.rmSync(root, { recursive: true, force: true });
}

// ---- 场景 4b：fixture 全绿不得触发摘要生成（2026-10-11 C4 守卫——假门凭证只进本地台账，不产 committed 摘要） ----
{
  const root = mkfix();
  const r = run(['--test-cmd', `node ${mkCmd(0, '合计: PASS 3 / FAIL 0\n')}`], { env: { ...process.env, CHECK_LOOP_ROOT: root } });
  const ev = path.join(root, 'workflow', 'verify-evidence.md');
  check('场景 4b：fixture 绿 → 不生成 workflow/verify-evidence.md、输出无摘要生成标记',
    r.status === 0 && !fs.existsSync(ev) && !r.stdout.includes('已生成'),
    `exit=${r.status} exists=${fs.existsSync(ev)}\n${r.stdout}`);
  fs.rmSync(root, { recursive: true, force: true });
}

// ---- 场景 5：check-loop 红 → 失败行留痕、无绿行（2026-10-09 失败也留痕；绿行语义 = verify 全绿不变）----
{
  const root = mkBroken();
  const r = run(['--test-cmd', `node ${mkCmd(0)}`], { env: { ...process.env, CHECK_LOOP_ROOT: root } });
  const vp = path.join(root, '.agents', 'verifications.jsonl');
  const lines = fs.existsSync(vp) ? fs.readFileSync(vp, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [];
  check('场景 5：npm test 绿但 check-loop 红 → 仅失败行（suite=check-loop），无绿行',
    r.status === 1 && lines.length === 1 && lines[0].exitCode !== 0 && lines[0].suite === 'check-loop',
    `exit=${r.status} lines=${JSON.stringify(lines)}`);
  fs.rmSync(root, { recursive: true, force: true });
}

// ---- 场景 5b：失败行零污染凭证判定（hasFreshVerifyLine 只认 exitCode===0，2026-10-09）----
{
  const now = Date.now();
  const iso = (msAgo) => new Date(now - msAgo).toISOString();
  const ok = hasFreshVerifyLine([
    JSON.stringify({ ts: iso(3600 * 1000), exitCode: 2, suite: 'test', note: 'x' }),   // 新鲜失败行
    JSON.stringify({ ts: iso(3600 * 1000 * 30), exitCode: 0, suite: 'npm test' }),     // 30h 前绿行（超窗）
  ], now);
  const ok2 = hasFreshVerifyLine([
    JSON.stringify({ ts: iso(3600 * 1000), exitCode: 2, suite: 'test', note: 'x' }),   // 失败行
    JSON.stringify({ ts: iso(3600 * 1000), exitCode: 0, suite: 'npm test' }),          // 新鲜绿行
  ], now);
  const none = hasFreshVerifyLine([
    JSON.stringify({ ts: iso(3600 * 1000), exitCode: 2, suite: 'test', note: 'x' }),
  ], now);
const fixtureOnly = hasFreshVerifyLine([
  JSON.stringify({ ts: iso(3600 * 1000), exitCode: 0, suite: 'all-gates', gates: 2, testCmd: true }), // 夹具绿行
], now);
const scopeOk = hasFreshVerifyLine([
  JSON.stringify({ ts: iso(3600 * 1000), exitCode: 0, suite: 'all-gates', gates: 10, scope: { mode: 'diff', base: 'abc1234', baseSource: 'ledger', skipped: ['backend-build', 'backend-test', 'frontend-lint', 'frontend-unit-test', 'frontend-build'], fileCount: 3 } }), // scope 增量绿行
], now);
check('场景 5b：失败行 + 过期绿行 → 无凭证（失败行不算绿）', ok === false, `ok=${ok}`);
check('场景 5b：失败行 + 新鲜绿行 → 有凭证（失败行不遮蔽绿行）', ok2 === true, `ok2=${ok2}`);
check('场景 5b：仅失败行 → 无凭证', none === false, `none=${none}`);
check('场景 5b：仅夹具 testCmd 绿行 → 无凭证（--test-cmd 不落关单凭证，2026-10-09）', fixtureOnly === false, `fixtureOnly=${fixtureOnly}`);
check('场景 5b：scope 增量绿行 → 关单凭证（verify-diet ②；面计算担保 + 先提交后跑门口径）', scopeOk === true, `scopeOk=${scopeOk}`);
}

// ---- 场景 6：输出无汇总行 → 计数键省略（exitCode 才是硬事实）----
{
  const root = mkfix();
  const r = run(['--test-cmd', `node ${mkCmd(0, 'ok\n')}`], { env: { ...process.env, CHECK_LOOP_ROOT: root } });
  const vp = path.join(root, '.agents', 'verifications.jsonl');
  const line = fs.existsSync(vp) ? JSON.parse(fs.readFileSync(vp, 'utf8').trim()) : null;
  check('场景 6：无汇总输出 → 绿行落盘但计数键省略',
    r.status === 0 && line !== null && line.exitCode === 0 && !('passed' in line) && !('failed' in line),
    `line=${JSON.stringify(line)}`);
  fs.rmSync(root, { recursive: true, force: true });
}

// ---- 场景 8：--list 锁定引擎段在产品段之前，不执行门 ----
{
  const expect = [
    'scripts-syntax', 'engine-tests', 'workflows-check', 'rule-budget', 'local-gate-config', 'effective-policy', 'engine-map',
    'workflow-index', 'workflow-metrics',
    'check-loop', 'ledger-doc-presence', 'ledger-invariant', 'lane-surface-ci',
    // 安全段（2026-10-14 决定 4 / G5 插队，引擎段之后产品段之前）——依赖漏洞审计三门
    // （nuget-audit / frontend-audit-prod / frontend-audit-devtool）已于 2026-10-16 退役，余密钥扫描
    'secrets-scan',
    'frontend-lint', 'frontend-unit-test',
    'wiki-consistency', 'backend-build', 'backend-test', 'frontend-build',
  ];
  const r = run(['--list'], { env: { ...process.env, RUN_E2E: '' } });
  const ids = (r.stdout || '').trim().split(/\r?\n/).filter(Boolean);
  check('场景 8：--list exit 0 且引擎 13 门领前、wiki 在产品段',
    r.status === 0 && ids.length === expect.length && expect.every((id, i) => ids[i] === id)
      && ids.indexOf('wiki-consistency') > ids.indexOf('check-loop')
      && !String(r.stdout).includes('开始全量'),
    `exit=${r.status}\n${r.stdout}`);
}

// ---- 场景 8b：--engine 引擎段增量门（2026-10-11 C7 方案②；2026-10-13 ledger-invariant-ci 挂入第 7 位；
//      2026-10-22 改进 3 引擎地图漂移门挂入第 6 位；2026-10-24 复核加索引/指标/台账指针三门；
//      2026-10-25 优化1 local-gate-config 挂入第 4 位 → 13 门）----
{
  const r = run(['--list', '--engine'], { env: { ...process.env, RUN_E2E: '' } });
  const ids = (r.stdout || '').trim().split(/\r?\n/).filter(Boolean);
  check('场景 8b：--engine --list = 恰 13 门且全为引擎段、序不变',
    r.status === 0 && ids.length === 13
      && ['scripts-syntax', 'engine-tests', 'workflows-check', 'rule-budget', 'local-gate-config', 'effective-policy', 'engine-map', 'workflow-index', 'workflow-metrics', 'check-loop', 'ledger-doc-presence', 'ledger-invariant', 'lane-surface-ci'].every((id, i) => ids[i] === id),
    `exit=${r.status}\n${r.stdout}`);
}
{
  const now = Date.now();
  const iso = (msAgo) => new Date(now - msAgo).toISOString();
  const engineGreen = hasFreshVerifyLine([
    JSON.stringify({ ts: iso(3600 * 1000), exitCode: 0, suite: 'all-gates', gates: 7, engineOnly: true }), // 引擎段绿行（未来回归防御）
    JSON.stringify({ ts: iso(3600 * 1000 * 30), exitCode: 0, suite: 'all-gates', gates: 15 }),               // 30h 前全量绿（超窗）
  ], now);
  check('场景 8b：仅引擎段绿行（engineOnly）→ 不构成关单凭证（hasFreshVerifyLine 纵深拦截）', engineGreen === false, `engineGreen=${engineGreen}`);
}

// ---- 场景 7：生产模式（不给 --test-cmd）+ 夹具根 → exit 1，拒假绿回落 ----
// 插件化形态（2026-10-27 迁移）口径修订：引擎脚本本体随插件分发且 guardian 门（scripts-syntax）扫的
// 就是插件 scripts/（paths.mjs 改道后恒在场）——夹具根再无「缺引擎脚本首门红」的旧触发条件。
// 不变的核心契约：生产模式在无台账/无产品面的夹具根上必须 exit 1、不出全绿、失败行留痕且零绿行
// （首红落在引擎段并发面，具体门随并发时序不定——只锁「有红且全是红」，不锁具体 suite）。
{
  const root = mkfix();
  const r = run([], { env: { ...process.env, CHECK_LOOP_ROOT: root } });
  check('场景 7：exit 1 且不出全绿', r.status === 1 && !r.stdout.includes('全绿'), `exit=${r.status}\n${r.stdout}\n${r.stderr}`);
  const vp = path.join(root, '.agents', 'verifications.jsonl');
  const lines = fs.existsSync(vp) ? fs.readFileSync(vp, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [];
  check('场景 7：失败行留痕且零绿行（拒假绿回落——有红、且留痕行全是失败行）',
    lines.length >= 1 && lines.every((l) => l.exitCode !== 0),
    `lines=${JSON.stringify(lines)}`);
  fs.rmSync(root, { recursive: true, force: true });
}

// ---- 场景 7b：默认档 = diff 面增量 + 24h 全量兜底（verify-scope-default 2026-10-22）----
// 语义两向钉住：①无全量绿行 → 默认档退回全量并显式打印兜底行（不静默降档）；
//              ②--full 显式全量 → 不起 scope、不打兜底行。均复用场景 7 夹具（首门即红，零额外成本）。
{
  const root = mkfix();
  const r = run([], { env: { ...process.env, CHECK_LOOP_ROOT: root } });
  check('场景 7b：默认档无 24h 内全量绿行 → 打印兜底行（本次全量执法）',
    r.stdout.includes('24h 内无全量绿行') && r.stdout.includes('兜底'),
    `exit=${r.status}\n${r.stdout}\n${r.stderr}`);
  const rf = run(['--full'], { env: { ...process.env, CHECK_LOOP_ROOT: root } });
  check('场景 7b：--full 显式全量 → 不起 scope、不打兜底行，裁决同默认兜底（exit 1）',
    rf.status === 1 && !rf.stdout.includes('24h 内无全量绿行') && !rf.stdout.includes('scope=diff'),
    `exit=${rf.status}\n${rf.stdout}\n${rf.stderr}`);
  fs.rmSync(root, { recursive: true, force: true });
}

// ---- 场景 7c：仓库凭证兜底基线（verify-evidence-fallback 2026-10-22）----
// 新 worktree 无本地台账（.agents/verifications.jsonl 不存在）时，默认档/--scope 从入库的
// workflow/verify-evidence.md 取最近全量绿行作基线——不再必然重付全量税；非祖先/scope 行拒用。
{
  const root = mkfix();
  const git = (args) => spawnSync('git', args, { cwd: root, encoding: 'utf8' });
  git(['init', '-q']);
  git(['config', 'user.email', 't@t']);
  git(['config', 'user.name', 't']);
  fs.writeFileSync(path.join(root, 'README.md'), 'base\n');
  git(['add', '-A']);
  git(['commit', '-qm', 'base']);
  const baseSha = git(['rev-parse', '--short', 'HEAD']).stdout.trim();
  git(['update-ref', 'refs/remotes/origin/main', git(['rev-parse', 'HEAD']).stdout.trim()]);
  fs.writeFileSync(path.join(root, 'workflow', 'plans', '2026-10-22-doc-only.md'), '# doc\n');
  git(['add', '-A']);
  git(['commit', '-qm', 'doc only']);
  const nowIso = new Date().toISOString();
  const writeEvidence = (rows) => fs.writeFileSync(path.join(root, 'workflow', 'verify-evidence.md'), [
    '# 验证绿凭证摘要（生成物，勿手改）', '',
    '| 提交(短SHA) | 时间(UTC) | 门数 | 断言计数 | runId |',
    '|---|---|---|---|---|',
    ...rows, '',
  ].join('\n'), 'utf8');
  writeEvidence([
    `| \`${baseSha}\` | ${nowIso} | 15 | PASS 100 / FAIL 0 | — |`,
    '| `deadbee` | 2026-10-22T00:00:00.000Z | 10 | PASS 90 / FAIL 0 | scope=diff(base=deadbee,skip=6) |',
  ]);

  const r = run(['--scope', '--list'], { env: { ...process.env, RUN_E2E: '', CHECK_LOOP_ROOT: root } });
  check('场景 7c：无本地台账 → 仓库凭证作基线（仓库凭证 + 跳过 5 门）',
    r.status === 0 && r.stdout.includes(`基线 ${baseSha}（仓库凭证）`) && r.stdout.includes('跳过 5 门'),
    `exit=${r.status}\n${r.stdout}\n${r.stderr}`);

  const rs = run(['--stub-gate', `node ${mkCmd(0)}`, '--scope'], { env: { ...process.env, RUN_E2E: '', CHECK_LOOP_ROOT: root } });
  const vp = path.join(root, '.agents', 'verifications.jsonl');
  const rows = fs.existsSync(vp) ? fs.readFileSync(vp, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [];
  const green = rows.filter((e) => e.exitCode === 0 && e.suite === 'all-gates');
  const ev = fs.readFileSync(path.join(root, 'workflow', 'verify-evidence.md'), 'utf8');
  check('场景 7c：凭证基线落账 baseSource=evidence，摘要行标 src=evidence',
    rs.status === 0 && green.length === 1 && green[0].scope && green[0].scope.baseSource === 'evidence'
      && ev.includes(',src=evidence,skip=5)'),
    `exit=${rs.status} rows=${JSON.stringify(rows)}\n${rs.stderr}`);

  const rd = run([], { env: { ...process.env, RUN_E2E: '', CHECK_LOOP_ROOT: root } });
  check('场景 7c：默认档认仓库凭证为 24h 全量锚（起 scope、不打兜底行）',
    rd.stdout.includes('scope=diff') && rd.stdout.includes('（仓库凭证）') && !rd.stdout.includes('24h 内无全量绿行'),
    `exit=${rd.status}\n${rd.stdout}\n${rd.stderr}`);

  // 非祖先（别的分支 / rebase 残留）→ 拒用，回落 origin/main
  writeEvidence([`| \`deadbee\` | ${nowIso} | 15 | PASS 100 / FAIL 0 | — |`]);
  const r2 = run(['--scope', '--list'], { env: { ...process.env, RUN_E2E: '', CHECK_LOOP_ROOT: root } });
  check('场景 7c：凭证行非 HEAD 祖先 → 拒用，回落 origin/main',
    r2.status === 0 && r2.stdout.includes('（origin/main）') && !r2.stdout.includes('（仓库凭证）'),
    `exit=${r2.status}\n${r2.stdout}\n${r2.stderr}`);
  fs.rmSync(root, { recursive: true, force: true });
}

// ---- 场景 9：--stub-gate 走生产尾段（无 testCmd；2026-10-15）----
{
  const root = mkfix();
  const git = (args) => spawnSync('git', args, { cwd: root, encoding: 'utf8' });
  git(['init', '-q']);
  git(['config', 'user.email', 't@t']);
  git(['config', 'user.name', 't']);
  fs.writeFileSync(path.join(root, 'README.md'), 'stub\n');
  git(['add', '-A']);
  git(['commit', '-qm', 'base']);
  const r = run(['--stub-gate', `node ${mkCmd(0)}`], { env: { ...process.env, CHECK_LOOP_ROOT: root, RUN_E2E: '' } });
  const vp = path.join(root, '.agents', 'verifications.jsonl');
  const lines = fs.existsSync(vp) ? fs.readFileSync(vp, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [];
  const ev = fs.existsSync(path.join(root, 'workflow', 'verify-evidence.md'))
    ? fs.readFileSync(path.join(root, 'workflow', 'verify-evidence.md'), 'utf8') : '';
  check('场景 9：stub 单门 exit 0', r.status === 0, `exit=${r.status}\n${r.stdout}\n${r.stderr}`);
  check('场景 9：落 all-gates 且无 testCmd',
    lines.length === 1 && lines[0].suite === 'all-gates' && lines[0].exitCode === 0 && !('testCmd' in lines[0]),
    JSON.stringify(lines));
  check('场景 9：输出含门禁成本', String(r.stdout).includes('门禁成本'), r.stdout);
  check('场景 9：生成 verify-evidence.md', ev.includes('GENERATED:END') && /`[0-9a-f]{7,40}`/.test(ev), ev.slice(0, 400));
  fs.rmSync(root, { recursive: true, force: true });
}
{
  const env = { ...process.env, RUN_E2E: '' };
  delete env.CHECK_LOOP_ROOT;
  const r = run(['--stub-gate', 'node -e "process.exit(0)"'], { env });
  check('场景 9b：无 CHECK_LOOP_ROOT → exit 2，不跑门',
    r.status === 2 && String(r.stderr).includes('CHECK_LOOP_ROOT') && !String(r.stdout).includes('全绿'),
    `exit=${r.status}\n${r.stdout}\n${r.stderr}`);
}
// ---- 场景 9c：门禁成本预算 advisory（gate-budget 2026-10-22）----
// 预算 1ms → 任何真实墙钟都超；只告警不阻断（exit 0），并点名「下一批须退役一门」。
{
  const root = mkfix();
  fs.writeFileSync(path.join(root, '.agents', 'config', 'gate-budgets.json'), JSON.stringify({ fullMs: 1, scopeMs: 1 }), 'utf8');
  const r = run(['--stub-gate', `node ${mkCmd(0)}`], { env: { ...process.env, CHECK_LOOP_ROOT: root, RUN_E2E: '' } });
  check('场景 9c：墙钟超预算 → advisory 行（不阻断，exit 0）',
    r.status === 0 && r.stdout.includes('超预算') && r.stdout.includes('下一批须退役一门') && r.stdout.includes('预算 0s'),
    `exit=${r.status}\n${r.stdout}\n${r.stderr}`);
  fs.rmSync(root, { recursive: true, force: true });
}

// ---- 场景 9d：flaky 隔离重跑（gate-health 2026-10-22）----
// 首跑红且命中 flaky 签名 → 重跑一次；重跑绿 → 判 flaky、绿行记 flaky 字段、exit 0。
{
  const root = mkfix();
  fs.writeFileSync(path.join(root, '.agents', 'config', 'gate-budgets.json'),
    JSON.stringify({ flakyRetry: true, flakyRetryGates: ['test'] }), 'utf8');
  const counter = path.join(root, 'flaky-counter.txt');
  const cmdFile = path.join(root, 'flaky-cmd.mjs');
  fs.writeFileSync(cmdFile, [
    "import fs from 'node:fs';",
    `const p = ${JSON.stringify(counter)};`,
    "const n = fs.existsSync(p) ? Number(fs.readFileSync(p, 'utf8')) : 0;",
    "fs.writeFileSync(p, String(n + 1));",
    "if (n === 0) { console.error('SqlException 1205 事务被选作死锁牺牲品'); process.exit(1); }",
    "console.log('合计: PASS 3 / FAIL 0');",
  ].join('\n'), 'utf8');
  const r = run(['--test-cmd', `node ${cmdFile}`], { env: { ...process.env, CHECK_LOOP_ROOT: root } });
  const vp = path.join(root, '.agents', 'verifications.jsonl');
  const line = fs.existsSync(vp) ? JSON.parse(fs.readFileSync(vp, 'utf8').trim()) : null;
  check('场景 9d：flaky 首跑红 → 重跑绿 → exit 0 且绿行记 flaky',
    r.status === 0 && r.stdout.includes('🔁') && r.stdout.includes('判 flaky')
      && line !== null && line.exitCode === 0 && Array.isArray(line.flaky) && line.flaky.includes('test'),
    `exit=${r.status} line=${JSON.stringify(line)}\n${r.stdout}\n${r.stderr}`);
  fs.rmSync(root, { recursive: true, force: true });
}

// ---- 场景 10：并行编排（2026-10-16 verify-parallel）——裁决与凭证不因并发档位改变 ----
// 并发只改「等待时长」，不改「谁跑、谁红、落什么账」：同一夹具在 --jobs 2 / --serial 下须同裁决同绿行。
{
  const root = mkfix();
  const r = run(['--test-cmd', `node ${mkCmd(0, '合计: PASS 3 / FAIL 0\n')}`, '--jobs', '2'], { env: { ...process.env, CHECK_LOOP_ROOT: root } });
  const vp = path.join(root, '.agents', 'verifications.jsonl');
  const line = fs.existsSync(vp) ? JSON.parse(fs.readFileSync(vp, 'utf8').trim()) : null;
  check('场景 10：--jobs 2 绿路径 exit 0、两步全过、落绿行（并发不改裁决）',
    r.status === 0 && r.stdout.includes('✅ 1/2') && r.stdout.includes('✅ 2/2') && r.stdout.includes('全绿')
      && line !== null && line.exitCode === 0 && line.testCmd === true,
    `exit=${r.status} line=${JSON.stringify(line)}\n${r.stdout}\n${r.stderr}`);
  fs.rmSync(root, { recursive: true, force: true });
}
{
  const root = mkfix();
  const r = run(['--test-cmd', `node ${mkCmd(0, '合计: PASS 3 / FAIL 0\n')}`, '--serial'], { env: { ...process.env, CHECK_LOOP_ROOT: root } });
  check('场景 10：--serial 串行回退仍绿（并发档位可回退）',
    r.status === 0 && r.stdout.includes('✅ 1/2') && r.stdout.includes('✅ 2/2') && r.stdout.includes('并发 1·串行'),
    `exit=${r.status}\n${r.stdout}\n${r.stderr}`);
  fs.rmSync(root, { recursive: true, force: true });
}
{
  const root = mkfix();
  const r = run(['--test-cmd', `node ${mkCmd(0)}`, '--jobs', '0'], { env: { ...process.env, CHECK_LOOP_ROOT: root } });
  check('场景 10：--jobs 0 → exit 2 fail-loud，不跑门',
    r.status === 2 && String(r.stderr).includes('--jobs 须为正整数') && !String(r.stdout).includes('全绿'),
    `exit=${r.status}\n${r.stdout}\n${r.stderr}`);
  fs.rmSync(root, { recursive: true, force: true });
}

// ---- 场景 11：--scope 守卫（verify-diet ②）——互斥与 fail-loud ----
{
  const root = mkfix();
  const r1 = run(['--scope', '--test-cmd', `node ${mkCmd(0)}`], { env: { ...process.env, CHECK_LOOP_ROOT: root } });
  check('场景 11：--scope 与 --test-cmd 互斥 → exit 2 不跑门',
    r1.status === 2 && r1.stderr.includes('互斥') && !r1.stdout.includes('全绿'),
    `exit=${r1.status}\n${r1.stdout}\n${r1.stderr}`);
  const r2 = run(['--scope', '--list'], { env: { ...process.env, CHECK_LOOP_ROOT: root } });
  check('场景 11：非 git 夹具根 --scope → fail-loud exit 2（基线解析失败拒增量）',
    r2.status === 2 && r2.stderr.includes('--scope') && !r2.stdout.includes('全绿'),
    `exit=${r2.status}\n${r2.stdout}\n${r2.stderr}`);
  const r3 = run(['--scope', '--engine', '--list'], { env: { ...process.env, CHECK_LOOP_ROOT: root } });
  check('场景 11：--scope 与 --engine 互斥 → exit 2（复核 P2 补测）',
    r3.status === 2 && r3.stderr.includes('互斥') && !r3.stdout.includes('全绿'),
    `exit=${r3.status}\n${r3.stdout}\n${r3.stderr}`);
  fs.rmSync(root, { recursive: true, force: true });
}

// ---- 场景 12：--scope diff 面增量关单（verify-diet ②）——真 git 夹具端到端 ----
// 文档面分支 → 产品重门与引擎自检门被裁（--list 9 门：引擎主干 7 + 密钥 + wiki 恒跑；engine-tests
// 按引擎面裁剪——verify-diet 二批 P0-1）；触及 frontend → 门自动回列；
// stub+scope 走生产尾段 → entry.scope 落台账、摘要行渲染 scope=diff(base=…,skip=N)。
{
  const root = mkfix();
  const git = (args) => spawnSync('git', args, { cwd: root, encoding: 'utf8' });
  git(['init', '-q']);
  git(['config', 'user.email', 't@t']);
  git(['config', 'user.name', 't']);
  fs.writeFileSync(path.join(root, 'README.md'), 'base\n');
  git(['add', '-A']);
  git(['commit', '-qm', 'base']);
  git(['update-ref', 'refs/remotes/origin/main', git(['rev-parse', 'HEAD']).stdout.trim()]);
  fs.writeFileSync(path.join(root, 'workflow', 'plans', '2026-10-21-doc-only.md'), '# doc-only plan\n');
  git(['add', '-A']);
  git(['commit', '-qm', 'doc only']);

  const idsOf = (r) => String(r.stdout || '').trim().split(/\r?\n/).filter(Boolean).filter((l) => !l.startsWith('[verify]'));
  const r1 = run(['--scope', '--list'], { env: { ...process.env, RUN_E2E: '', CHECK_LOOP_ROOT: root } });
  const ids1 = idsOf(r1);
  check('场景 12a：文档面 --scope --list = 15 门（local-gate-config 引擎段恒跑；engine-tests 快档回列；产品重门与引擎自检仍按面裁）',
    r1.status === 0 && ids1.length === 15 && ids1.includes('wiki-consistency') && ids1.includes('secrets-scan')
      && ids1.includes('engine-tests')
      && !ids1.includes('backend-build') && !ids1.includes('backend-test')
      && !ids1.includes('frontend-lint') && !ids1.includes('frontend-build'),
    `exit=${r1.status} ids=${JSON.stringify(ids1)}\n${r1.stderr}`);

  // 复核 P1：untracked 文件必须入面——工作区躺着一个未 add 的后端文件 → 面触 backend → 全量 20 门（引擎自检 8 + 产品重门 6 + 常跑 6，见 verify.mjs GATES）
  fs.mkdirSync(path.join(root, 'backend'), { recursive: true });
  fs.writeFileSync(path.join(root, 'backend', 'B_untracked.cs'), 'class B { }\n');
  const r1b = run(['--scope', '--list'], { env: { ...process.env, RUN_E2E: '', CHECK_LOOP_ROOT: root } });
  const ids1b = idsOf(r1b);
  check('场景 12a-2：untracked 后端文件入面 → backend 对回列（17 门；frontend 三门仍按面跳，engine-tests 快档回列）',
    r1b.status === 0 && ids1b.length === 17 && ids1b.includes('backend-build') && ids1b.includes('backend-test')
      && !ids1b.includes('frontend-lint') && !ids1b.includes('frontend-build') && ids1b.includes('engine-tests'),
    `exit=${r1b.status} ids=${JSON.stringify(ids1b)}\n${r1b.stderr}`);
  fs.rmSync(path.join(root, 'backend', 'B_untracked.cs'));
  fs.rmdirSync(path.join(root, 'backend'));

  const r2 = run(['--stub-gate', `node ${mkCmd(0)}`, '--scope'], { env: { ...process.env, RUN_E2E: '', CHECK_LOOP_ROOT: root } });
  const vp = path.join(root, '.agents', 'verifications.jsonl');
  const lines = fs.existsSync(vp) ? fs.readFileSync(vp, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [];
  const ev = fs.existsSync(path.join(root, 'workflow', 'verify-evidence.md'))
    ? fs.readFileSync(path.join(root, 'workflow', 'verify-evidence.md'), 'utf8') : '';
  check('场景 12b：stub+scope 全绿 → entry.scope 落台账（mode/base/skipped=5）',
    r2.status === 0 && lines.length === 1 && lines[0].exitCode === 0 && lines[0].scope
      && lines[0].scope.mode === 'diff' && Array.isArray(lines[0].scope.skipped) && lines[0].scope.skipped.length === 5
      && !lines[0].scope.skipped.includes('engine-tests')
      // 2026-10-28 gateNotApplicable 收紧后的新语义：夹具无 `.agents/scripts` → engine-tests 判
      // 「不适用（没跑）」而非「跑了但降档」，故**不挂 fastTests**。旧断言要求 fastTests===true 把
      // 两种形态混成了一个标记（后果是消费项目永远拿不到全量锚资格）。
      // 留一条审计缺口待补：该行也不把 engine-tests 记进 skipped，绿行未说明这门为何没跑。
      && lines[0].fastTests === undefined
      && typeof lines[0].scope.base === 'string',
    `exit=${r2.status} lines=${JSON.stringify(lines)}\n${r2.stderr}`);
  check('场景 12b：摘要行渲染 scope=diff(base=…,skip=5)',
    ev.includes('scope=diff(base=') && ev.includes(',skip=5)'),
    ev.slice(0, 600));

  fs.mkdirSync(path.join(root, 'frontend'), { recursive: true });
  fs.writeFileSync(path.join(root, 'frontend', 'x.ts'), 'export {};\n');
  git(['add', '-A']);
  git(['commit', '-qm', 'touch frontend']);
  const r3 = run(['--scope', '--list'], { env: { ...process.env, RUN_E2E: '', CHECK_LOOP_ROOT: root } });
  const ids3 = idsOf(r3);
  check('场景 12c：触及 frontend → 前端三门回列（18 门），backend 对仍跳',
    r3.status === 0 && ids3.length === 18 && ids3.includes('frontend-lint') && ids3.includes('frontend-build')
      && ids3.includes('engine-tests')
      && !ids3.includes('backend-build') && !ids3.includes('backend-test'),
    `exit=${r3.status} ids=${JSON.stringify(ids3)}\n${r3.stderr}`);
  fs.rmSync(root, { recursive: true, force: true });
}

// ---- 场景 12d：变截面全触及（零裁剪）→ 绿行不挂 scope 标记 ----
// verify-scope-default 2026-10-22 修复：零裁剪的 scope 跑实质就是全量跑；若仍打 scope 标记，
// 该行不被认作「全量绿锚」（24h 兜底 + 基线 hint 双锚），基线冻结 → 变截面越滚越大 → 默认档永久退化。
{
  const root = mkfix();
  const git = (args) => spawnSync('git', args, { cwd: root, encoding: 'utf8' });
  git(['init', '-q']);
  git(['config', 'user.email', 't@t']);
  git(['config', 'user.name', 't']);
  fs.writeFileSync(path.join(root, 'README.md'), 'base\n');
  git(['add', '-A']);
  git(['commit', '-qm', 'base']);
  git(['update-ref', 'refs/remotes/origin/main', git(['rev-parse', 'HEAD']).stdout.trim()]);
  fs.mkdirSync(path.join(root, 'backend'), { recursive: true });
  fs.writeFileSync(path.join(root, 'backend', 'C.cs'), 'class C { }\n');
  fs.mkdirSync(path.join(root, 'frontend'), { recursive: true });
  fs.writeFileSync(path.join(root, 'frontend', 'c.ts'), 'export {};\n');
  fs.mkdirSync(path.join(root, '.agents', 'scripts'), { recursive: true });
  fs.writeFileSync(path.join(root, '.agents', 'scripts', 'probe.mjs'), '// probe\n');
  const r = run(['--stub-gate', `node ${mkCmd(0)}`, '--scope'], { env: { ...process.env, RUN_E2E: '', CHECK_LOOP_ROOT: root } });
  const vp = path.join(root, '.agents', 'verifications.jsonl');
  const rows = fs.existsSync(vp) ? fs.readFileSync(vp, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [];
  const last = rows[rows.length - 1];
  check('场景 12d：面全触及（零裁剪）→ 绿行不挂 scope 标记（实质全量，可作全量绿锚）',
    r.status === 0 && last && last.exitCode === 0 && !('scope' in last),
    `exit=${r.status} line=${JSON.stringify(last)}\n${r.stderr}`);
  fs.rmSync(root, { recursive: true, force: true });
}
// ---- 场景 12e：engine-tests「不适用」vs「跑了但降档」是两种形态（2026-10-24 复核 P1-5 立；
// 2026-10-28 gateNotApplicable 收紧后按新语义拆分）----
// 立测时的世界：双面触 + 引擎未触 → engine-tests 用 --fast 跑 → 绿行无 scope 标记但 fastTests=true，
// 该形态禁作全量锚（否则增量担保建立在漏跑慢套件的树上）。
// 现在的世界：夹具没有 `.agents/scripts`，engine-tests 由 requires 判「不适用（根本没跑）」，
// 既不该挂 fastTests，也就是一条该项目的合法全量绿——**旧写法把「没跑」标成「降档跑过」，会让
// 消费项目永远失去锚资格**。12e-1 钉住这个正向翻转，12e-2 / 12e-3 用手工台账行把「fastTests 行
// 不作锚」这条仍然成立的规则隔离到判据本身（锚点候选只看标记、不看实跑门数，见 verify.mjs 候选过滤）。
{
  const root = mkfix();
  const git = (args) => spawnSync('git', args, { cwd: root, encoding: 'utf8' });
  git(['init', '-q']);
  git(['config', 'user.email', 't@t']);
  git(['config', 'user.name', 't']);
  fs.writeFileSync(path.join(root, 'README.md'), 'base\n');
  git(['add', '-A']);
  git(['commit', '-qm', 'base']);
  git(['update-ref', 'refs/remotes/origin/main', git(['rev-parse', 'HEAD']).stdout.trim()]);

  fs.mkdirSync(path.join(root, 'backend'), { recursive: true });
  fs.writeFileSync(path.join(root, 'backend', 'D.cs'), 'class D { }\n');
  fs.mkdirSync(path.join(root, 'frontend'), { recursive: true });
  fs.writeFileSync(path.join(root, 'frontend', 'd.ts'), 'export {};\n');
  git(['add', '-A']);
  git(['commit', '-qm', 'both faces']);

  const r1 = run(['--stub-gate', `node ${mkCmd(0)}`, '--scope'], { env: { ...process.env, RUN_E2E: '', CHECK_LOOP_ROOT: root } });
  const vp1 = path.join(root, '.agents', 'verifications.jsonl');
  const rows1 = fs.existsSync(vp1) ? fs.readFileSync(vp1, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [];
  const last1 = rows1[rows1.length - 1];
  check('场景 12e-1：engine-tests 不适用 → 绿行既不挂 fastTests 也不挂 scope（该项目的全量绿形态）',
    r1.status === 0 && last1 && last1.exitCode === 0 && last1.fastTests === undefined && !('scope' in last1),
    `exit=${r1.status} line=${JSON.stringify(last1)}\n${r1.stderr}`);

  fs.rmSync(root, { recursive: true, force: true });
}

// ---- 场景 12e-2 / 12e-3：fastTests 标记本身是否决定锚资格（正/负同形对照）----
// 12e-1 之后夹具里再也产不出 fastTests 行（引擎判不适用），而 `--stub-gate` 的绿行还要受 testCmd
// 等非 fastTests 规则影响——拿它验锚资格会测到别的东西。这里改用 12f 同款手法：手工落一条除
// fastTests 外**完全符合锚点候选**的绿行（exitCode 0 / suite all-gates / 带 headShort / 无 scope
// 无 envSkips 无 testCmd 无 engineOnly），同构跑两遍——带标记的不被吃、不带标记的被吃。
// 只差一个标记，规则正反两面都钉住，同时证明上一条不是空转（2026-10-24 复核 P1-5 的原意）。
{
  const probe = (extra) => {
    const root = mkfix();
    const git = (args) => spawnSync('git', args, { cwd: root, encoding: 'utf8' });
    git(['init', '-q']);
    git(['config', 'user.email', 't@t']);
    git(['config', 'user.name', 't']);
    fs.writeFileSync(path.join(root, 'README.md'), 'base\n');
    git(['add', '-A']);
    git(['commit', '-qm', 'base']);
    const baseShort = git(['rev-parse', '--short', 'HEAD']).stdout.trim();
    git(['update-ref', 'refs/remotes/origin/main', git(['rev-parse', 'HEAD']).stdout.trim()]);

    fs.mkdirSync(path.join(root, 'backend'), { recursive: true });
    fs.writeFileSync(path.join(root, 'backend', 'slow.cs'), 'class S { }\n');
    git(['add', '-A']);
    git(['commit', '-qm', 'row head']);
    const rowHead = git(['rev-parse', '--short', 'HEAD']).stdout.trim();

    const vp = path.join(root, '.agents', 'verifications.jsonl');
    fs.mkdirSync(path.dirname(vp), { recursive: true });
    fs.writeFileSync(vp, `${JSON.stringify({
      ts: new Date().toISOString(), exitCode: 0, suite: 'all-gates', gates: 15,
      headShort: rowHead, passed: 15, failed: 0, ...extra,
    })}\n`, 'utf8');

    fs.mkdirSync(path.join(root, 'workflow', 'plans'), { recursive: true });
    fs.writeFileSync(path.join(root, 'workflow', 'plans', '2026-10-28-after-row.md'), '# probe\n');
    git(['add', '-A']);
    git(['commit', '-qm', 'doc after row']);
    const r = run(['--stub-gate', `node ${mkCmd(0)}`, '--scope'], { env: { ...process.env, RUN_E2E: '', CHECK_LOOP_ROOT: root } });
    const rows = fs.existsSync(vp) ? fs.readFileSync(vp, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [];
    const last = rows[rows.length - 1];
    const out = {
      status: r.status,
      base: last && last.scope && last.scope.base,
      rowHead, baseShort, line: JSON.stringify(last), stderr: r.stderr,
    };
    fs.rmSync(root, { recursive: true, force: true });
    return out;
  };

  const marked = probe({ fastTests: true });
  check('场景 12e-2：带 fastTests 的绿行不作全量锚——基线不吃该行 head（回落 origin/main）',
    marked.status === 0 && marked.base === marked.baseShort && marked.base !== marked.rowHead,
    JSON.stringify(marked));

  const unmarked = probe({});
  check('场景 12e-3：同形但不带 fastTests 的绿行确被当作全量锚——证明是标记本身在决定（12e-2 非空转）',
    unmarked.status === 0 && unmarked.base === unmarked.rowHead && unmarked.base !== unmarked.baseShort,
    JSON.stringify(unmarked));
}
// ---- 场景 12f：envSkips 绿行不得作全量锚（2026-10-27 anchor-envskip）----
// 形态：本地 diff 档 loud-skip 了 CI-only 门（ledger-invariant）→ 绿行 gates < 门表、无 scope、带 envSkips。
// 该形态在摘要里此前显示 `—`（外观同全量），实测 11 条被下游当基线用了 20 次。修复后：
// ①台账候选排除带 envSkips 的行；②凭证渲染 `skip-env=` 且 parseEvidenceGreens 拒收。
{
  const root = mkfix();
  const git = (args) => spawnSync('git', args, { cwd: root, encoding: 'utf8' });
  git(['init', '-q']);
  git(['config', 'user.email', 't@t']);
  git(['config', 'user.name', 't']);
  fs.writeFileSync(path.join(root, 'README.md'), 'base\n');
  git(['add', '-A']);
  git(['commit', '-qm', 'base']);
  const baseShort = git(['rev-parse', '--short', 'HEAD']).stdout.trim();
  git(['update-ref', 'refs/remotes/origin/main', git(['rev-parse', 'HEAD']).stdout.trim()]);

  // 手工落一条「伪全量」绿行：gates=15（< 当前门表）、无 scope、带 envSkips、head=HEAD
  const vp = path.join(root, '.agents', 'verifications.jsonl');
  fs.mkdirSync(path.dirname(vp), { recursive: true });
  fs.writeFileSync(vp, `${JSON.stringify({
    ts: new Date().toISOString(), exitCode: 0, suite: 'all-gates', gates: 15,
    headShort: baseShort, passed: 100, failed: 0, envSkips: ['ledger-invariant'],
  })}\n`, 'utf8');

  // 变一个文档面，第二跑应：不吃该行作基线（回落 origin/main），也不打兜底行
  fs.mkdirSync(path.join(root, 'workflow', 'plans'), { recursive: true });
  fs.writeFileSync(path.join(root, 'workflow', 'plans', '2026-10-27-probe.md'), '# probe\n');
  git(['add', '-A']);
  git(['commit', '-qm', 'doc only']);
  const r = run(['--stub-gate', `node ${mkCmd(0)}`, '--scope'], { env: { ...process.env, RUN_E2E: '', CHECK_LOOP_ROOT: root } });
  const rows = fs.existsSync(vp) ? fs.readFileSync(vp, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [];
  const last = rows[rows.length - 1];
  check('场景 12f：envSkips 行不作全量锚——基线回落 origin/main（base ≠ 伪全量 head）',
    r.status === 0 && last && last.scope && last.scope.base === baseShort
      && last.scope.baseSource === 'origin/main',
    `exit=${r.status} base=${JSON.stringify(last && last.scope)}\n${r.stderr}`);

  // ② 凭证面：渲染 skip-env，且解析器拒收该行
  const { parseEvidenceGreens } = await import('../scripts/verify-scope.mjs');
  const parsed = parseEvidenceGreens([
    '| `aaa1111` | 2026-10-27T00:00:00.000Z | 15 | PASS 1 / FAIL 0 | skip-env=ledger-invariant |',
    '| `bbb2222` | 2026-10-27T00:00:01.000Z | 20 | PASS 1 / FAIL 0 | — |',
  ].join('\n'));
  check('场景 12f：parseEvidenceGreens 拒收 skip-env 行，保留真全量行',
    parsed.length === 1 && parsed[0].headShort === 'bbb2222', JSON.stringify(parsed));
  fs.rmSync(root, { recursive: true, force: true });
}
// ---- 场景 12g：门 stdout 带 GATE_SKIPPED 标记 → 记入 envSkips（2026-11 市场审查 M9）----
// 形态：check-secrets 缺 gitleaks 时 loud-skip exit 0 + stdout 标记（⑤b 锁 wrapper 侧）；编排侧若
// 不识别该标记，全绿凭证会把「没跑」记成「已通过门」且冒充全量锚。夹具用 --stub-gate 走生产尾段，
// 假门 exit 0 但输出 GATE_SKIPPED:no-gitleaks——绿行须带 envSkips=[stub:no-gitleaks]
//（基线候选判据 envSkips 非空禁作锚，同场景 12f，锚资格面不再重测）。
{
  const root = mkfix();
  const r = run(['--stub-gate', `node ${mkCmd(0, 'GATE_SKIPPED:no-gitleaks\n')}`], { env: { ...process.env, CHECK_LOOP_ROOT: root, RUN_E2E: '' } });
  const vp = path.join(root, '.agents', 'verifications.jsonl');
  const lines = fs.existsSync(vp) ? fs.readFileSync(vp, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [];
  const green = lines.find((l) => l.exitCode === 0 && l.suite === 'all-gates') || null;
  check('场景 12g：门 exit 0 但带 GATE_SKIPPED 标记 → 绿行 envSkips 记 <门id>:<原因>（失去全量锚资格）',
    r.status === 0 && green !== null && Array.isArray(green.envSkips) && green.envSkips.includes('stub:no-gitleaks'),
    `exit=${r.status} line=${JSON.stringify(green)}\n${r.stderr}`);
  const clean = run(['--stub-gate', `node ${mkCmd(0)}`], { env: { ...process.env, CHECK_LOOP_ROOT: root, RUN_E2E: '' } });
  const lines2 = fs.readFileSync(vp, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l));
  const green2 = lines2[lines2.length - 1];
  check('场景 12g：同形对照——无标记的正常绿行不挂 envSkips（正反两面钉住，防判据空转）',
    clean.status === 0 && green2.exitCode === 0 && !Array.isArray(green2.envSkips),
    `exit=${clean.status} line=${JSON.stringify(green2)}`);
  fs.rmSync(root, { recursive: true, force: true });
}
// ---- 场景 13：分层跑（2026-10-23）——diff 档 engine-tests 用 --fast，全量档不用 ----
{
  const root = mkfix();
  const git = (args) => spawnSync('git', args, { cwd: root, encoding: 'utf8' });
  git(['init', '-q']);
  git(['config', 'user.email', 't@t']);
  git(['config', 'user.name', 't']);
  fs.writeFileSync(path.join(root, 'README.md'), 'base\n');
  git(['add', '-A']);
  git(['commit', '-qm', 'base']);
  git(['update-ref', 'refs/remotes/origin/main', git(['rev-parse', 'HEAD']).stdout.trim()]);
  fs.mkdirSync(path.join(root, '.agents', 'scripts'), { recursive: true });
  fs.writeFileSync(path.join(root, '.agents', 'scripts', 'probe.mjs'), '// probe\n');
  git(['add', '-A']);
  git(['commit', '-qm', 'engine only']);
  const r = run(['--scope', '--list', '--verbose'], { env: { ...process.env, RUN_E2E: '', CHECK_LOOP_ROOT: root } });
  check('场景 13：engine-code 触面 → engine-tests 全量（无 --fast）',
    r.status === 0 && r.stdout.includes('engine-tests\tnpm test') && !r.stdout.includes('engine-tests\tnpm test -- --fast'), r.stdout);
  fs.rmSync(root, { recursive: true, force: true });
}
// ---- 场景 13c：业务面（backend）→ engine-tests 快档回列，不整门跳过 ----
{
  const root = mkfix();
  const git = (args) => spawnSync('git', args, { cwd: root, encoding: 'utf8' });
  git(['init', '-q']);
  git(['config', 'user.email', 't@t']);
  git(['config', 'user.name', 't']);
  fs.writeFileSync(path.join(root, 'README.md'), 'base\n');
  git(['add', '-A']);
  git(['commit', '-qm', 'base']);
  git(['update-ref', 'refs/remotes/origin/main', git(['rev-parse', 'HEAD']).stdout.trim()]);
  fs.mkdirSync(path.join(root, 'backend'), { recursive: true });
  fs.writeFileSync(path.join(root, 'backend', 'Biz.cs'), 'class Biz { }\n');
  git(['add', '-A']);
  git(['commit', '-qm', 'backend only']);
  const r = run(['--scope', '--list', '--verbose'], { env: { ...process.env, RUN_E2E: '', CHECK_LOOP_ROOT: root } });
  check('场景 13c：业务面触面 → engine-tests 用 --fast（不整门跳过）',
    r.status === 0 && r.stdout.includes('engine-tests\tnpm test -- --fast'), r.stdout);
  fs.rmSync(root, { recursive: true, force: true });
}
{
  const r = run(['--full', '--list', '--verbose'], { env: { ...process.env, RUN_E2E: '' } });
  check('场景 13b：--full --list --verbose → engine-tests 全量（无 --fast）',
    r.status === 0 && r.stdout.includes('engine-tests\tnpm test') && !r.stdout.includes('engine-tests\tnpm test -- --fast'), r.stdout);
}

// ---- 场景 14：wiki 一致性门 optional 降级（2026-10-27 插件化迁移）----
// wiki 内容源项目专有、verify-wiki-consistency.mjs 不随插件分发——门表计数与序不变（场景 8 锁 20 门），
// 脚本缺失 → 门降级 SKIP（不算门红，跳过可见）；项目自带脚本在场（.agents/scripts/ 优先，scriptPath
// 回退链）→ 照常执法。判据单源 = verify.mjs 导出的 optionalGateMissing（本场景锁两态语义）。
{
  const { optionalGateMissing } = await import('../scripts/verify.mjs');
  const wikiGate = { id: 'wiki-consistency', optional: 'verify-wiki-consistency.mjs' };
  const plainGate = { id: 'secrets-scan' }; // 无 optional 标记的门不受判据影响
  const root = mkfix();
  check('场景 14：项目无脚本且插件未分发 → optional 门判缺失（降级 SKIP）',
    optionalGateMissing(wikiGate, root) === true, `${optionalGateMissing(wikiGate, root)}`);
  fs.mkdirSync(path.join(root, '.agents', 'scripts'), { recursive: true });
  fs.writeFileSync(path.join(root, '.agents', 'scripts', 'verify-wiki-consistency.mjs'), '// 项目自带\n', 'utf8');
  check('场景 14：项目自带脚本在场（.agents/scripts/ 优先）→ 不降级，照常执法',
    optionalGateMissing(wikiGate, root) === false, `${optionalGateMissing(wikiGate, root)}`);
  check('场景 14：无 optional 标记的门恒不降级',
    optionalGateMissing(plainGate, root) === false, `${optionalGateMissing(plainGate, root)}`);
  fs.rmSync(root, { recursive: true, force: true });
}

// ---- 场景 15：requires 判据与产品段结构性不变量（2026-10-28 市场审查）----
// 产品段各门只对源项目那套 .NET + Vue 栈成立；消费项目路径不在时，红门是误报而非缺陷。
// 判据单源 = 导出的 gateNotApplicable；结构性不变量 = 产品段每门都必须带 optional 或 requires，
// 否则新增门会再退回「装上即五条红门」。
{
  const { gateNotApplicable, GATES } = await import('../scripts/verify.mjs');
  const root = mkfix();
  const requiredGate = { id: 'backend-build', requires: 'App.sln' };
  const plainGate = { id: 'secrets-scan' };
  check('场景 15：所需路径不在 → 判不适用（降级 SKIP）',
    gateNotApplicable(requiredGate, root) === true, `${gateNotApplicable(requiredGate, root)}`);
  fs.writeFileSync(path.join(root, 'App.sln'), '// 项目自带\n', 'utf8');
  check('场景 15：所需路径在场 → 照常执法',
    gateNotApplicable(requiredGate, root) === false, `${gateNotApplicable(requiredGate, root)}`);
  check('场景 15：无 requires 标记的门不受判据影响',
    gateNotApplicable(plainGate, root) === false, `${gateNotApplicable(plainGate, root)}`);

  const product = GATES.filter((g) => g.cohort === 'product');
  const naked = product.filter((g) => !g.optional && !g.requires).map((g) => g.id);
  check('场景 15：产品段每一门都带 optional 或 requires（否则消费项目必然假红）',
    naked.length === 0, `缺适用性判据：${naked.join('、') || '(none)'}`);
  // backend-test 消费 backend-build 产物：两者必须同为「不适用即跳」，否则上游跳过、下游照跑必红
  const bt = GATES.find((g) => g.id === 'backend-test');
  const bb = GATES.find((g) => g.id === 'backend-build');
  check('场景 15：backend-test 依赖 backend-build 且两者同带适用性判据',
    !!bt?.deps?.includes('backend-build') && !!bt?.requires && !!bb?.requires,
    `backend-test.requires=${bt?.requires} backend-build.requires=${bb?.requires}`);
  fs.rmSync(root, { recursive: true, force: true });
}

// ---- 场景 16：凭证链写入侧加固（closeout-anchor 2026-11-05）——head 锚 + 门脚本 provenance ----
// ① 凭证行（绿/红）带 head = 落账时刻 HEAD 全 SHA（消费侧 policy 对含 head 行做
//    merge-base --is-ancestor 祖先校验——伪造行从此须锚进真 git 史）；无 HEAD（非 git/空仓）
//    显式写 null（键在场、值 null），不伪造、不省键。
// ② 全绿凭证行 gates = 逐门 provenance 数组 [{id, exit, src}]——src = 门执行脚本的
//    scriptPath 解析结果（项目侧 .agents/scripts 优先：桩替换从此在凭证里可对质）；
//    无脚本门（npm/dotnet 原生命、注入命令）src=null，诚实缺省。
{
  const root = mkfix();
  const git = (args) => spawnSync('git', args, { cwd: root, encoding: 'utf8' });
  git(['init', '-q']);
  git(['config', 'user.email', 't@t']);
  git(['config', 'user.name', 't']);
  fs.writeFileSync(path.join(root, 'README.md'), 'stub\n');
  git(['add', '-A']);
  git(['commit', '-qm', 'base']);
  const sha = git(['rev-parse', 'HEAD']).stdout.trim();
  const r = run(['--stub-gate', `node ${mkCmd(0)}`], { env: { ...process.env, CHECK_LOOP_ROOT: root, RUN_E2E: '' } });
  const vp = path.join(root, '.agents', 'verifications.jsonl');
  const lines = fs.existsSync(vp) ? fs.readFileSync(vp, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [];
  const green = lines.find((l) => l.exitCode === 0 && l.suite === 'all-gates') || null;
  check('场景 16a：git 夹具根全绿凭证行带 head=当前 HEAD 全 SHA',
    r.status === 0 && green !== null && green.head === sha,
    `exit=${r.status} line=${JSON.stringify(green)}\nsha=${sha}`);
  check('场景 16b：绿凭证行 gates=逐门 provenance（stub 单门 id/exit/src 齐全，单行 JSON）',
    green !== null && Array.isArray(green.gates) && green.gates.length === 1
      && green.gates[0].id === 'stub' && green.gates[0].exit === 0 && 'src' in green.gates[0],
    `gates=${JSON.stringify(green && green.gates)}`);
  fs.rmSync(root, { recursive: true, force: true });
}
{
  // 非 git 夹具根（mkdtemp）：head 显式 null——存量「无 head」行由消费侧兼容放行，
  // 新写行必须显式出账（空仓/非 git 环境不伪造 SHA）。
  const root = mkfix();
  const r = run(['--test-cmd', `node ${mkCmd(0)}`], { env: { ...process.env, CHECK_LOOP_ROOT: root } });
  const vp = path.join(root, '.agents', 'verifications.jsonl');
  const line = fs.existsSync(vp) ? JSON.parse(fs.readFileSync(vp, 'utf8').trim()) : null;
  check('场景 16c：非 git 夹具根绿行 head 显式 null（不省键、不伪造 SHA）',
    r.status === 0 && line !== null && 'head' in line && line.head === null,
    `line=${JSON.stringify(line)}`);
  fs.rmSync(root, { recursive: true, force: true });
}
{
  // 红行同带 head 锚：git 夹具根 + 测试步红 → 失败行 head=当前 SHA（留痕也可对质）。
  const root = mkfix();
  const git = (args) => spawnSync('git', args, { cwd: root, encoding: 'utf8' });
  git(['init', '-q']);
  git(['config', 'user.email', 't@t']);
  git(['config', 'user.name', 't']);
  fs.writeFileSync(path.join(root, 'README.md'), 'base\n');
  git(['add', '-A']);
  git(['commit', '-qm', 'base']);
  const sha = git(['rev-parse', 'HEAD']).stdout.trim();
  const r = run(['--test-cmd', `node ${mkCmd(3)}`], { env: { ...process.env, CHECK_LOOP_ROOT: root } });
  const vp = path.join(root, '.agents', 'verifications.jsonl');
  const lines = fs.existsSync(vp) ? fs.readFileSync(vp, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [];
  check('场景 16d：git 夹具根失败行带 head=当前 HEAD 全 SHA',
    r.status === 1 && lines.length === 1 && lines[0].exitCode === 3 && lines[0].head === sha,
    `lines=${JSON.stringify(lines)}\nsha=${sha}`);
  fs.rmSync(root, { recursive: true, force: true });
}
{
  // gateSrc 单源解析（导出锁语义，同 optionalGateMissing 先例）：项目侧 .agents/scripts 桩优先
  //（桩替换可对质），无桩回退插件内本体；无脚本门 src=null——不伪造路径。
  const { gateSrc, GATES } = await import('../scripts/verify.mjs');
  const root = mkfix();
  const cl = GATES.find((g) => g.id === 'check-loop');
  const ss = GATES.find((g) => g.id === 'secrets-scan');
  const et = GATES.find((g) => g.id === 'engine-tests');
  const pluginSrc = gateSrc(cl, root);
  check('场景 16e：无项目桩 → src=插件内本体（scriptPath 回退链）',
    typeof pluginSrc === 'string' && pluginSrc.length > 0 && !pluginSrc.startsWith(root) && pluginSrc.endsWith('check-loop.mjs'),
    `src=${pluginSrc}`);
  fs.mkdirSync(path.join(root, '.agents', 'scripts'), { recursive: true });
  fs.writeFileSync(path.join(root, '.agents', 'scripts', 'check-loop.mjs'), '// 项目侧桩\n', 'utf8');
  const stubSrc = gateSrc(cl, root);
  check('场景 16e：项目侧桩在场 → src 指向 .agents/scripts 桩（桩替换在凭证可对质）',
    stubSrc === path.join(root, '.agents', 'scripts', 'check-loop.mjs'), `src=${stubSrc}`);
  check('场景 16e：secrets-scan（eng 门无 optional，显式 script）→ src 非空',
    !!ss && typeof gateSrc(ss, root) === 'string' && gateSrc(ss, root).endsWith('check-secrets.mjs'),
    `src=${ss && gateSrc(ss, root)}`);
  check('场景 16e：无脚本门（engine-tests npm 原生命）→ src=null（诚实缺省）',
    gateSrc(et, root) === null, `src=${et && gateSrc(et, root)}`);
  fs.rmSync(root, { recursive: true, force: true });
}

// ---- 场景 16f：插件模式桩越界判据（2026-11 市场审查 M10，软收紧）----
// scriptPath 项目侧优先的桩替换是引擎明示的信任边界（不硬禁、src 照记可对质），但插件形态下
// src 落点越出 PLUGIN_ROOT 的门 = 项目侧桩在执法——全绿凭证此前照样冒充全量锚。判据单源
// pluginStubSkips（导出锁语义，同 16e gateSrc 先例）：越界门 → skip 面 `stub:<门id>`，
// envSkips 非空 → 失去全量锚资格（12f/12g 已锁的面，不重测）。源仓形态不适用（项目侧脚本
// 副本即正主——deploymentMode=source-repo 判据整体关闭）。
{
  const { pluginStubSkips, GATES } = await import('../scripts/verify.mjs');
  const cl = GATES.find((g) => g.id === 'check-loop');
  const rb = GATES.find((g) => g.id === 'rule-budget');
  const root = mkfix(); // 无 .agents/scripts/check-loop.mjs → deploymentMode=plugin
  check('场景 16f：插件模式无桩 → 无 skip 条目（src 恒落插件内）',
    JSON.stringify(pluginStubSkips([cl, rb], root)) === '[]',
    JSON.stringify(pluginStubSkips([cl, rb], root)));
  // 项目侧桩 rule-budget（不落 check-loop.mjs，deploymentMode 保持 plugin）→ 仅该门记 skip
  fs.mkdirSync(path.join(root, '.agents', 'scripts'), { recursive: true });
  fs.writeFileSync(path.join(root, '.agents', 'scripts', 'rule-budget.mjs'), '// 项目侧桩\n', 'utf8');
  check('场景 16f：插件模式项目侧桩 → 该门记 stub:<id>（同场无桩门不受累）',
    JSON.stringify(pluginStubSkips([cl, rb], root)) === JSON.stringify(['stub:rule-budget']),
    JSON.stringify(pluginStubSkips([cl, rb], root)));
  // 源仓形态（项目侧 check-loop.mjs 副本在场 = source-repo）→ 判据整体关闭，桩不再越界
  fs.writeFileSync(path.join(root, '.agents', 'scripts', 'check-loop.mjs'), '// 项目侧副本\n', 'utf8');
  check('场景 16f：源仓形态 → 判据关闭（项目侧脚本副本即正主，无 skip 条目）',
    JSON.stringify(pluginStubSkips([cl, rb], root)) === '[]',
    JSON.stringify(pluginStubSkips([cl, rb], root)));
  fs.rmSync(root, { recursive: true, force: true });
}

// ---- 场景 17：退出码三态（2026-11-05 Minor：usage/参数错与门红混同 exit 1）----
// 三态口径：2 = usage/参数错（未跑任何门——自动化可区分「参数写错」与「验证没过」）；
// 1 = 门红/fail-fast（场景 2/3/5/7 已锁，此处不重复）；崩溃走 run().catch 亦非 0。
{
  const root = mkfix();
  const r = run(['--list', '--test-cmd', `node ${mkCmd(0)}`], { env: { ...process.env, CHECK_LOOP_ROOT: root } });
  check('场景 17：--list 与 --test-cmd 互斥 → usage 错 exit 2（修复前与门红混同 exit 1）',
    r.status === 2, `exit=${r.status}\n${r.stdout}\n${r.stderr}`);
  const r2 = run(['--test-cmd'], { env: { ...process.env, CHECK_LOOP_ROOT: root } }); // 缺命令值
  check('场景 17：--test-cmd 缺命令值 → usage 错 exit 2（修复前落门执行 exit 1）',
    r2.status === 2, `exit=${r2.status}\n${r.stdout}\n${r2.stderr}`);
  fs.rmSync(root, { recursive: true, force: true });
}

// ---- 场景 18：门命令超时上界（2026-11-05 Minor：无 timeout 的门挂死整场 verify）----
// 慢门 stub（睡 30s）+ 项目侧 gate-budgets.json 覆写 gateTimeoutMs=1.2s（与 fullMs/scopeMs 同源预算体系）。
// 看门狗：外层 spawnSync timeout 20s 强杀——修复前 verify 挂死被看门狗击杀（RED，防套件挂死）；
// 修复后门超时 = 门红 fail-closed（不放行、不静默、失败行留痕）。
{
  const root = mkfix();
  fs.writeFileSync(path.join(root, '.agents', 'config', 'gate-budgets.json'), JSON.stringify({ gateTimeoutMs: 1200 }), 'utf8');
  const slowDir = fs.mkdtempSync(path.join(os.tmpdir(), 'verify-slow-'));
  const slowCmd = path.join(slowDir, 'sleep30.mjs');
  fs.writeFileSync(slowCmd, 'setTimeout(() => {}, 30000);\n', 'utf8');
  const t0 = Date.now();
  const r = spawnSync(process.execPath, [VERIFY, '--stub-gate', `node "${slowCmd}"`], {
    encoding: 'utf8',
    timeout: 20000, // 看门狗（修复前此处强杀挂死的 verify → RED）
    env: { ...process.env, CHECK_LOOP_ROOT: root, RUN_E2E: '' },
  });
  const ms = Date.now() - t0;
  check('场景 18：慢门被超时中止、verify 自行返回（修复前挂死 → 看门狗击杀）',
    r.status !== null, `wd-kill exit=${r.status} err=${r.error && r.error.code}`);
  check('场景 18：门超时 = 门红 fail-closed（exit 1，不放行不静默）',
    r.status === 1, `exit=${r.status}\n${r.stdout}\n${r.stderr}`);
  check('场景 18：超时响亮出账（stderr 含「超时/不放行」）且用时 ≪ 慢门时长',
    /超时|不放行/.test(String(r.stderr)) && ms < 25000, `ms=${ms}\n${r.stderr}`);
  const vp = path.join(root, '.agents', 'verifications.jsonl');
  const lines = fs.existsSync(vp) ? fs.readFileSync(vp, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [];
  check('场景 18：失败行留痕（suite=stub、note=gate-timeout）',
    lines.length === 1 && lines[0].suite === 'stub' && lines[0].note === 'gate-timeout', JSON.stringify(lines));
  try { fs.rmSync(root, { recursive: true, force: true, maxRetries: 3 }); } catch { /* RED 路径看门狗击杀后孤儿 stub 可能暂占目录——尽力清理 */ }
  try { fs.rmSync(slowDir, { recursive: true, force: true }); } catch { /* 同上 */ }
}

// ---- 场景 19：机制退役摘要（retire-summary 2026-11-09，设计稿 ai-native-retire-universe 步骤 C）----
// verify 尾部附 mechanism-retire-watch 动作项摘要（纯提示——不改裁决、不改退出码）：
//   ① 夹具登记表行（.agents/config/mechanism-registry.md）+ judgments 数据月使 evaluate 产
//      threshold 动作 → 输出含摘要标题与该行动作行；
//   ② 登记表在场但 judgments 无数据月（无动作）→ 不出段（治理提示不是门，静默）。
// 月份相对运行时刻构造（锚 = 上月）：新鲜度守卫（锚距今 ≤ 2 月）与观测史守卫（首数据月早于
// 窗口起点）恒满足，断言不随日历漂移；命中月由 warm 规则制造，cold 规则窗口内恒零命中。
{
  const ymShift = (base, k) => {
    const [y, m] = base.split('-').map(Number);
    const d = new Date(Date.UTC(y, m - 1 + k, 1));
    return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
  };
  const nowYm = new Date().toISOString().slice(0, 7);
  const anchor = ymShift(nowYm, -1);   // 末数据月（锚）
  const first = ymShift(anchor, -3);   // 首数据月——早于 3 月窗起点（anchor-2），观测史守卫不触发
  const registry = [
    '| 机制 | 门禁位置 | 触发统计口径 | 退役阈值 | 最近触发 | 状态 | 处置期限 |',
    '| --- | --- | --- | --- | --- | --- | --- |',
    '| e2e冷机制 | verify | 「retire-e2e-cold」 | 连续 3 月 = 0 | — | 现役 | — |',
  ].join('\n');
  const jline = (ym) => JSON.stringify({ ts: `${ym}-01T00:00:00.000Z`, mode: 'monthly', rules: [{ rule: 'retire-e2e-warm', level: 'WARN', count: 1 }] });

  const root = mkfix();
  fs.writeFileSync(path.join(root, '.agents', 'config', 'mechanism-registry.md'), registry, 'utf8');
  fs.writeFileSync(path.join(root, '.agents', 'judgments.jsonl'), `${jline(first)}\n${jline(anchor)}\n`, 'utf8');
  const r = run(['--test-cmd', `node ${mkCmd(0)}`], { env: { ...process.env, CHECK_LOOP_ROOT: root } });
  check('场景 19：threshold 动作 → 尾部出摘要标题且 exit 0 不变（纯提示不改裁决）',
    r.status === 0 && r.stdout.includes('机制退役摘要'), `exit=${r.status}\n${r.stdout}\n${r.stderr}`);
  check('场景 19：摘要含该机制的动作行（[threshold] + 机制名）',
    r.stdout.includes('- [threshold] e2e冷机制'), r.stdout.split('机制退役摘要')[1] || '');
  fs.rmSync(root, { recursive: true, force: true });

  const root2 = mkfix();
  fs.writeFileSync(path.join(root2, '.agents', 'config', 'mechanism-registry.md'), registry, 'utf8');
  const r2 = run(['--test-cmd', `node ${mkCmd(0)}`], { env: { ...process.env, CHECK_LOOP_ROOT: root2 } });
  check('场景 19：登记表在场但 judgments 无数据月（无动作）→ 不出摘要段',
    r2.status === 0 && !r2.stdout.includes('机制退役摘要'), `exit=${r2.status}\n${r2.stdout}\n${r2.stderr}`);
  fs.rmSync(root2, { recursive: true, force: true });

  // ③ no-fuel（@src:none，kind 由另一单元 F4 步骤 B 落地）→ 只聚合计数一行，不逐条展开（开放问题 1 落地）。
  const root3 = mkfix();
  fs.writeFileSync(path.join(root3, '.agents', 'config', 'mechanism-registry.md'), [
    '| 机制 | 门禁位置 | 触发统计口径 | 退役阈值 | 最近触发 | 状态 | 处置期限 |',
    '| --- | --- | --- | --- | --- | --- | --- |',
    '| e2e无燃料机制 | verify | 超限计数（月） @src:none | 连续 3 月 = 0 | — | 现役 | — |',
  ].join('\n'), 'utf8');
  const r3 = run(['--test-cmd', `node ${mkCmd(0)}`], { env: { ...process.env, CHECK_LOOP_ROOT: root3 } });
  check('场景 19：no-fuel（@src:none）→ 摘要只计一行数、机制名不逐条展开',
    r3.status === 0 && r3.stdout.includes('机制退役摘要') && r3.stdout.includes('另 no-fuel 判据无燃料 1 条')
      && !r3.stdout.includes('- [no-fuel] e2e无燃料机制'),
    `exit=${r3.status}\n${r3.stdout.split('机制退役摘要')[1] || ''}\n${r3.stderr}`);
  fs.rmSync(root3, { recursive: true, force: true });
}

// ---- 场景 20：retireSummaryLines 纯函数（优先级排序 / 截断 / 未知 kind 聚合 / 空不出行）----
// no-fuel 动作 kind 由另一单元（mechanism-retire-watch 种子回退批）落地；此处以同名 kind 的假动作
// 锁「名单外 kind 不逐条展开、只聚合计数一行」的防御面（设计稿开放问题 1「聚合降噪」的落地）。
{
  const { retireSummaryLines } = await import('../scripts/verify.mjs');
  const prio = [
    { kind: 'revisit', name: 'R1', detail: '' },
    { kind: 'threshold', name: 'T1', detail: '' },
    { kind: 'overdue', name: 'O1', detail: '' },
    { kind: 'no-deadline', name: 'N1', detail: '' },
  ];
  const lines = retireSummaryLines(prio);
  check('场景 20：优先级排序 overdue > no-deadline > threshold > revisit',
    lines[1].includes('[overdue] O1') && lines[2].includes('[no-deadline] N1')
    && lines[3].includes('[threshold] T1') && lines[4].includes('[revisit] R1'),
    JSON.stringify(lines));
  const many = ['A', 'B', 'C', 'D', 'E', 'F'].map((n) => ({ kind: 'revisit', name: n, detail: '' }));
  const trunc = retireSummaryLines(many);
  check('场景 20：最多 4 条动作行，超出以「…另 N 条」收尾',
    trunc.length === 5 && trunc[4].includes('[revisit] D') && trunc[4].includes('…另 2 条'),
    JSON.stringify(trunc));
  const nf = retireSummaryLines([{ kind: 'threshold', name: 'T1', detail: '' }, { kind: 'no-fuel', name: 'F1' }, { kind: 'no-fuel', name: 'F2' }]);
  check('场景 20：no-fuel（名单外 kind）只聚合计数一行、不逐条展开',
    nf.length === 3 && nf[1].includes('[threshold] T1') && nf[2].includes('另 no-fuel 判据无燃料 2 条'),
    JSON.stringify(nf));
  check('场景 20：纯 no-fuel（无白名单动作）→ 标题 + 计数行',
    retireSummaryLines([{ kind: 'no-fuel', name: 'F1' }]).some((l) => l.includes('机制退役摘要'))
      && retireSummaryLines([{ kind: 'no-fuel', name: 'F1' }]).some((l) => l.includes('另 no-fuel 判据无燃料 1 条')),
    JSON.stringify(retireSummaryLines([{ kind: 'no-fuel', name: 'F1' }])));
  check('场景 20：空 / 非数组 actions → 无任何行（不出段）',
    retireSummaryLines([]).length === 0 && retireSummaryLines(null).length === 0);
}

// ---- 场景 21（判据移植 outputs 并 stderr）：loud-skip 声明走 **stderr**（loud-skip 契约的真实通道
// 是 console.error）→ GATE_SKIPPED 标记仍被识别、绿行 envSkips 记录——只存 stdout 时该通道整条失明。 ----
{
  const root = mkfix();
  const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'verify-cmd-')), 'skipstderr.mjs');
  fs.writeFileSync(f, 'process.stderr.write("GATE_SKIPPED:self-skip\\n");process.exit(0);', 'utf8');
  const r = run(['--test-cmd', `node ${f}`], { env: { ...process.env, CHECK_LOOP_ROOT: root } });
  const vp = path.join(root, '.agents', 'verifications.jsonl');
  const line = fs.existsSync(vp) ? JSON.parse(fs.readFileSync(vp, 'utf8').trim()) : null;
  check('场景 21：stderr 声明的 GATE_SKIPPED 被识别（警告行 + 绿行 envSkips 记录）',
    r.status === 0 && r.stdout.includes('自报未执法') && line !== null
      && Array.isArray(line.envSkips) && line.envSkips.includes('test:self-skip'),
    `exit=${r.status} line=${JSON.stringify(line)}\n${r.stdout.slice(-400)}`);
  fs.rmSync(root, { recursive: true, force: true });
}

// ---- 场景 22（判据移植 溢出归因）：输出超限中止 → 失败行恒带 attribution（溢出前已捕获输出喂
// classifyFailure，无签名保守 real）——失败行不留无归因空洞。verify 会回显门输出（~33MB），
// 外层 spawnSync 须显式放大 maxBuffer（默认 1MB 会 ENOBUFS，spawn 失败吞掉全部断言现场）。 ----
{
  const root = mkfix();
  const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'verify-cmd-')), 'flood.mjs');
  // 夹具必须等 write 回调（缓冲刷完）再置退出码：POSIX 管道下「写完即 exit」会丢掉未刷完的
  // 异步残余（>64KB 首缓冲之外全进队列），verify 实收不足 32MB 溢出线 → 走普通门红而非溢出判红
  //（2026-12-05 CI ubuntu/node22 暴露；Windows 管道写是阻塞语义所以本地恒过）。
  fs.writeFileSync(f, 'process.stdout.write("x".repeat(33 * 1024 * 1024), () => { process.exitCode = 1; });', 'utf8');
  const r = spawnSync(process.execPath, [VERIFY, '--test-cmd', `node ${f}`], {
    encoding: 'utf8', maxBuffer: 96 * 1024 * 1024, env: { ...process.env, CHECK_LOOP_ROOT: root },
  });
  const vp = path.join(root, '.agents', 'verifications.jsonl');
  const lines = fs.existsSync(vp) ? fs.readFileSync(vp, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [];
  check('场景 22：溢出判红（exit 1 + 「输出超上限」标记）',
    r.status === 1 && r.stderr.includes('输出超'), `exit=${r.status}\n${r.stderr.slice(-400)}`);
  check('场景 22：溢出失败行带归因 real（无签名保守默认，不落无归因空洞）',
    lines.length === 1 && lines[0].note === 'output-overflow' && lines[0].attribution === 'real',
    JSON.stringify(lines));
  fs.rmSync(root, { recursive: true, force: true });
}

// ---- 场景 23：生成物漂移门自愈（2026-11 S3 判据移植，源仓 engine-artifacts 自愈档模式）----
// 23a 自愈态：git 夹具根（生成物缺席 = 首检必漂移）生产档全量跑 → 三漂移门各自「--check 红 →
//   原地重生成 → 复检绿」→ exit 0、输出三行 ♻️、绿行 selfHeal 记三门（审计可对质，不挡关单）；
//   密钥门以 SECRETS_SCAN_LITE=1 强制（机器装没装 gitleaks 都走 lite，断言确定性）→ 绿行
//   secretsEnforcer=lite（恒执法，不再是跳过）。
// 23b 真红态：生成物落点被目录占位 → --check 判漂移、重生成写盘 EISDIR 失败 → 自愈失败真红
//   （exit 1 + 「自愈失败」响亮出账 + 失败行 note=self-heal: …），不出全绿。
{
  const git = (args, cwd) => spawnSync('git', args, { cwd, encoding: 'utf8' });
  const mkHealFix = () => {
    const root = mkfix();
    git(['init', '-q'], root);
    git(['config', 'user.email', 't@t'], root);
    git(['config', 'user.name', 't'], root);
    fs.writeFileSync(path.join(root, 'README.md'), 'base\n');
    fs.writeFileSync(path.join(root, '.gitleaks-baseline.json'), '[]', 'utf8'); // 密钥门 lite 档的豁免清单
    fs.writeFileSync(path.join(root, 'workflow', 'metrics.md'), `<!-- 快照生成：${new Date().toISOString()} -->\n# metrics\n`, 'utf8'); // 时效门（非漂移门，不自愈）须新鲜
    git(['add', '-A'], root);
    git(['commit', '-qm', 'base'], root);
    git(['update-ref', 'refs/remotes/origin/main', git(['rev-parse', 'HEAD'], root).stdout.trim()], root);
    return root;
  };
  {
    const root = mkHealFix();
    const r = run([], { env: { ...process.env, CHECK_LOOP_ROOT: root, RUN_E2E: '', SECRETS_SCAN_LITE: '1' }, maxBuffer: 64 * 1024 * 1024 });
    const vp = path.join(root, '.agents', 'verifications.jsonl');
    const rows = fs.existsSync(vp) ? fs.readFileSync(vp, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [];
    const green = rows.find((l) => l.exitCode === 0 && l.suite === 'all-gates') || null;
    const healed = (r.stdout.match(/已原地重生成并复检通过/g) || []).length;
    check('场景 23a：三漂移门自愈 → exit 0 全绿（首检漂移不再挡关单）',
      r.status === 0 && healed === 3 && r.stdout.includes('♻️'), `exit=${r.status} healed=${healed}\n${r.stdout.slice(-1200)}`);
    check('场景 23a：绿行 selfHeal 记三门（effective-policy/engine-map/workflow-index）',
      green !== null && Array.isArray(green.selfHeal)
        && ['effective-policy', 'engine-map', 'workflow-index'].every((id) => green.selfHeal.includes(id)),
      `line=${JSON.stringify(green)}`);
    check('场景 23a：密钥门 lite 兜底 → 绿行 secretsEnforcer=lite（不再 envSkips，保留全量锚资格）',
      green !== null && green.secretsEnforcer === 'lite' && !(Array.isArray(green.envSkips) && green.envSkips.some((s) => String(s).startsWith('secrets-scan'))),
      `line=${JSON.stringify(green)}`);
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 3 });
  }
  {
    const root = mkHealFix();
    fs.mkdirSync(path.join(root, 'workflow', 'effective-policy.md')); // 生成物落点被目录占位 → 重生成写盘必败
    const r = run([], { env: { ...process.env, CHECK_LOOP_ROOT: root, RUN_E2E: '', SECRETS_SCAN_LITE: '1' }, maxBuffer: 64 * 1024 * 1024 });
    const vp = path.join(root, '.agents', 'verifications.jsonl');
    const rows = fs.existsSync(vp) ? fs.readFileSync(vp, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [];
    check('场景 23b：重生成异常 → 自愈失败真红（exit 1 + 响亮出账，不出全绿）',
      r.status === 1 && r.stderr.includes('自愈失败') && !r.stdout.includes('全绿'), `exit=${r.status}\n${r.stderr.slice(-600)}`);
    check('场景 23b：失败行留痕 note=self-heal: …（suite=effective-policy）',
      rows.length >= 1 && rows.some((l) => l.suite === 'effective-policy' && l.exitCode !== 0 && String(l.note).startsWith('self-heal:')),
      `rows=${JSON.stringify(rows)}`);
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 3 });
  }
}

// ---- 场景 24：回归清单 [prompt-only] 挂债摘要（enforcer-debt-summary 2026-11-12，设计稿步骤 D）----
// 两态：①锚（policy v16）+ 清单 [prompt-only] 挂债行 → 尾部出摘要（计 N 行 + 催办去处）；
// ②无挂债（自动化执法者行）→ 静默不出段。纯提示面：exit 0 / 全绿裁决不变（同 retire-summary
// 场景 19 口径）；≤5 行截断（6 行夹具 → 3 明细 + 「…另 3 行」）。
{
  const REGR = (rows) => [
    '# regression-checklist — 回归清单', '',
    '## 防复发验证', '',
    '| 来源 incident | 回归条目 | 落点 | 执法者 |',
    '|---|---|---|---|',
    ...rows, '',
  ].join('\n');
  const withAnchor = (rows) => {
    const root = mkfix();
    fs.writeFileSync(path.join(root, '.agents', 'config', 'engine.json'), '{"policyVersion":16}\n', 'utf8');
    fs.writeFileSync(path.join(root, 'workflow', 'regression-checklist.md'), REGR(rows), 'utf8');
    return root;
  };
  const tailAfter = (r) => r.stdout.split('全绿——可以关单')[1] || r.stdout.slice(-700);

  const root = withAnchor([
    '| 2026-11-12 事故甲 | 显式挂债条目一 | 落点甲 | [prompt-only] |',
    '| 2026-11-12 事故乙 | 显式挂债条目二 | 落点乙 | [prompt-only] |',
  ]);
  const r = run(['--test-cmd', `node ${mkCmd(0)}`], { env: { ...process.env, CHECK_LOOP_ROOT: root } });
  check('场景 24：挂债两行 → 尾部出摘要（计 2 行 + 催办去处）且 exit 0（纯提示不改裁决）',
    r.status === 0 && r.stdout.includes('[prompt-only] 挂债 2 行') && r.stdout.includes('催办去处'),
    `exit=${r.status}\n${tailAfter(r)}\n${r.stderr.slice(-200)}`);
  check('场景 24：摘要明细点名挂债行（日期 + 条目 + 台账名）',
    r.stdout.includes('- 2026-11-12「显式挂债条目一」（regression-checklist.md）'), tailAfter(r));
  fs.rmSync(root, { recursive: true, force: true });

  const root2 = withAnchor(['| 2026-11-12 事故丙 | 自动化条目 | 落点丙 | 门禁 §29 |']);
  const r2 = run(['--test-cmd', `node ${mkCmd(0)}`], { env: { ...process.env, CHECK_LOOP_ROOT: root2 } });
  check('场景 24：无 [prompt-only] 挂债 → 不出摘要段（静默）',
    r2.status === 0 && !r2.stdout.includes('挂债'), `exit=${r2.status}\n${tailAfter(r2)}`);
  fs.rmSync(root2, { recursive: true, force: true });

  const root3 = withAnchor(Array.from({ length: 6 }, (_, i) => `| 2026-11-2${i} 事故 | 批量挂债条目${i} | 落点 | [prompt-only] |`));
  const r3 = run(['--test-cmd', `node ${mkCmd(0)}`], { env: { ...process.env, CHECK_LOOP_ROOT: root3 } });
  const debtLines = r3.stdout.split('\n').filter((l) => l.includes('[prompt-only] 挂债') || /- 2026-11-2\d「/.test(l) || l.includes('…另'));
  check('场景 24：挂债 6 行 → 摘要 ≤5 行（3 明细 + …另 3 行 收尾）',
    r3.status === 0 && debtLines.length === 5 && r3.stdout.includes('…另 3 行'),
    `exit=${r3.status} lines=${JSON.stringify(debtLines)}`);
  fs.rmSync(root3, { recursive: true, force: true });
}

// ---- 场景 25：dirtyTree 脏树摘要（判据移植蓝本 66bf13a BACKLOG 34）——绿/失败行绑脏树 + 模块三态 ----
// 口径（verify.mjs 头注「凭证落账」段）：dirtyTree = sha256(`git status --porcelain` + `git diff HEAD`)
// 前 16 位；干净树 = ''（可判定零值）、脏树 = 16hex、git 不可用 / 非 git 根 = null（调用方省键）。
// 夹具 gitignore tmp/ 与 .agents/——verify 自写产物（失败门日志、本地台账）不算树脏，与真实装机一致。
{
  const readVp = (root) => fs.existsSync(path.join(root, '.agents', 'verifications.jsonl'))
    ? fs.readFileSync(path.join(root, '.agents', 'verifications.jsonl'), 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l))
    : [];
  const mkGitFix = () => {
    const d = mkfix();
    fs.writeFileSync(path.join(d, '.gitignore'), 'tmp/\n.agents/\n');
    fs.writeFileSync(path.join(d, 'README.md'), 'x\n');
    const git = (args) => spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd: d, encoding: 'utf8' });
    git(['init', '-q']);
    git(['add', '-A']);
    git(['commit', '-qm', 'c0']);
    return d;
  };
  // 25a 模块三态直达（lib/kit-kernel.mjs 适配缝 → kit kernel 无副作用单源）
  const clean = mkGitFix();
  check('场景 25a：干净树 digest = 空串（可判定零值）', dirtyTreeDigest(clean) === '', `got=${dirtyTreeDigest(clean)}`);
  fs.writeFileSync(path.join(clean, 'README.md'), 'y\n');
  const d1 = dirtyTreeDigest(clean);
  fs.writeFileSync(path.join(clean, 'README.md'), 'z\n');
  const d2 = dirtyTreeDigest(clean);
  check('场景 25a：脏树 digest = 16 位 hex 且随未提交内容变化',
    /^[0-9a-f]{16}$/.test(d1) && /^[0-9a-f]{16}$/.test(d2) && d1 !== d2, `d1=${d1} d2=${d2}`);
  fs.rmSync(clean, { recursive: true, force: true });
  const plain = mkfix();
  check('场景 25a：非 git 根 digest = null（调用方省键，不伪造）', dirtyTreeDigest(plain) === null, `got=${dirtyTreeDigest(plain)}`);
  fs.rmSync(plain, { recursive: true, force: true });
  const nocommit = mkfix();
  spawnSync('git', ['init', '-q'], { cwd: nocommit });
  fs.writeFileSync(path.join(nocommit, 'README.md'), 'x\n'); // 未提交未跟踪：diff HEAD 失败
  check('场景 25a：零提交仓（diff HEAD 失败）→ 仅 porcelain 入摘要 16hex',
    /^[0-9a-f]{16}$/.test(dirtyTreeDigest(nocommit)), `got=${dirtyTreeDigest(nocommit)}`);
  fs.rmSync(nocommit, { recursive: true, force: true });
  // 25b stub 生产尾段全绿：干净树 → 绿行 dirtyTree = ''，渲染行不带「非干净树」
  {
    const root = mkGitFix();
    const r = run(['--stub-gate', `node ${mkCmd(0)}`], { env: { ...process.env, CHECK_LOOP_ROOT: root, RUN_E2E: '' } });
    const green = readVp(root).find((e) => e.exitCode === 0 && e.suite === 'all-gates');
    const headShort = spawnSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: root, encoding: 'utf8' }).stdout.trim();
    check('场景 25b：干净树全绿行 dirtyTree = 空串（headShort 照常锚基线）',
      r.status === 0 && green && green.dirtyTree === '' && green.headShort === headShort,
      `exit=${r.status} green=${JSON.stringify(green)}`);
    const md = fs.existsSync(path.join(root, 'workflow', 'verify-evidence.md'))
      ? fs.readFileSync(path.join(root, 'workflow', 'verify-evidence.md'), 'utf8') : '';
    const row = md.split(/\r?\n/).find((l) => l.includes(`\`${headShort}\``));
    check('场景 25b：干净凭证渲染行不带「非干净树」标注', row && !row.includes('非干净树'), `row=${row}`);
    fs.rmSync(root, { recursive: true, force: true });
  }
  // 25c 脏树全绿：绿行落 16hex，未提交内容变化 → 摘要随之变化
  {
    const root = mkGitFix();
    fs.writeFileSync(path.join(root, 'README.md'), 'v1\n');
    const r1 = run(['--stub-gate', `node ${mkCmd(0)}`], { env: { ...process.env, CHECK_LOOP_ROOT: root, RUN_E2E: '' } });
    const g1 = readVp(root).filter((e) => e.exitCode === 0 && e.suite === 'all-gates').at(-1);
    fs.writeFileSync(path.join(root, 'README.md'), 'v2\n');
    const r2 = run(['--stub-gate', `node ${mkCmd(0)}`], { env: { ...process.env, CHECK_LOOP_ROOT: root, RUN_E2E: '' } });
    const g2 = readVp(root).filter((e) => e.exitCode === 0 && e.suite === 'all-gates').at(-1);
    check('场景 25c：脏树绿行落 16hex 且随内容变化',
      r1.status === 0 && r2.status === 0 && /^[0-9a-f]{16}$/.test(g1.dirtyTree) && /^[0-9a-f]{16}$/.test(g2.dirtyTree) && g1.dirtyTree !== g2.dirtyTree,
      `exit1=${r1.status} exit2=${r2.status} g1=${JSON.stringify(g1 && g1.dirtyTree)} g2=${JSON.stringify(g2 && g2.dirtyTree)}`);
    fs.rmSync(root, { recursive: true, force: true });
  }
  // 25d 失败行同口径：干净树红行 dirtyTree = ''（红/绿可对质）
  {
    const root = mkGitFix();
    const r = run(['--stub-gate', `node ${mkCmd(1)}`], { env: { ...process.env, CHECK_LOOP_ROOT: root, RUN_E2E: '' } });
    const failRow = readVp(root).find((e) => e.exitCode !== 0);
    check('场景 25d：stub 失败行留痕且 dirtyTree = 空串（干净树）',
      r.status === 1 && failRow && failRow.dirtyTree === '',
      `exit=${r.status} failRow=${JSON.stringify(failRow)}`);
    fs.rmSync(root, { recursive: true, force: true });
  }
  // 25e 非 git 夹具根：绿行省 dirtyTree 键（未知口径，同 headShort 降级风格）
  {
    const root = mkfix();
    const r = run(['--stub-gate', `node ${mkCmd(0)}`], { env: { ...process.env, CHECK_LOOP_ROOT: root, RUN_E2E: '' } });
    const green = readVp(root).find((e) => e.exitCode === 0 && e.suite === 'all-gates');
    check('场景 25e：非 git 根绿行省 dirtyTree 键（不伪造）',
      r.status === 0 && green && !('dirtyTree' in green) && !('headShort' in green),
      `exit=${r.status} green=${JSON.stringify(green)}`);
    fs.rmSync(root, { recursive: true, force: true });
  }
}

console.log(`\n合计: PASS ${pass} / FAIL ${fail}`);
if (fail) {
  console.log('\n用法：node .agents/scripts/verify.test.mjs');
  process.exit(1);
}
process.exit(0);
