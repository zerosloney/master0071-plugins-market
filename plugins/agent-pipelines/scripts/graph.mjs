#!/usr/bin/env node
// agent-pipelines 依赖图检查：拓扑顺序、循环依赖与子任务预算。
// 用法：node scripts/graph.mjs --pipeline coding --file .loop-cli/state/coding-pipeline.json [--json]
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { parseArgs } from "./args.mjs";
import { analyzeDependencies } from "./dag.mjs";
import { PIPELINES, effectiveMaxCycles } from "./pipelines.mjs";

function fail(message) {
  process.stderr.write(`[agent-pipelines] ${message}\n`);
  process.exit(2);
}

function main() {
  const args = parseArgs(process.argv.slice(2), { boolean: ["json"], value: ["pipeline", "file"] });
  const pipeline = typeof args.pipeline === "string" ? args.pipeline : "coding";
  const spec = PIPELINES[pipeline];
  if (!spec) fail(`--pipeline must be one of: ${Object.keys(PIPELINES).join(", ")}`);
  const file = args.file ? path.resolve(String(args.file)) : path.resolve(".loop-cli", "state", `${pipeline}-pipeline.json`);
  if (!existsSync(file)) fail(`state file not found: ${file}`);

  let state;
  try {
    state = JSON.parse(readFileSync(file, "utf8"));
  } catch (err) {
    fail(`state file is not valid JSON: ${err.message}`);
  }
  // 根形状 fail-closed（2026-11-05，与 state.mjs validateState / render.mjs loadState 同款口径）：
  // null/标量根此前让 state.tasks 抛未捕获 TypeError，崩栈退出码 1 恰是契约里的 graph FAIL 码，
  // 调用方会误读成「检查通过但有环」；根为数组此前反而 ok=true。形状不对走 fail()（退出码 2，
  // 参数或环境错误），不与 graph FAIL（1：有环/未知依赖/超预算）混用；tasks 为空数组是合法空图。
  if (!state || typeof state !== "object" || Array.isArray(state)) {
    fail(`state must be a JSON object: ${file}`);
  }
  const tasks = Array.isArray(state.tasks) ? state.tasks : [];
  // 依赖图分析（未知依赖 / 拓扑序 / 环）走 dag.mjs 单源——与 render.mjs 的看板分层共用同一份算法。
  const { order, cycles, errors } = analyzeDependencies(tasks);
  // max_iterations > 0 覆盖默认 maxCycles 的规则单源于 pipelines.mjs
  const maxCycles = effectiveMaxCycles(state, pipeline);
  const limit = Math.floor(maxCycles * spec.factor);
  const budget = { limit, count: tasks.length, overflow: tasks.length > limit };
  const ok = errors.length === 0 && cycles.length === 0 && !budget.overflow;
  const result = { ok, file, order, cycles, budget, errors };

  if (args.json) console.log(JSON.stringify(result));
  else {
    console.log(`graph=${ok ? "OK" : "FAIL"} order=${order.join(" -> ") || "(empty)"}`);
    if (cycles.length) console.log(`cycles: ${cycles.join(", ")}`);
    if (budget.overflow) console.log(`budget overflow: ${budget.count} > ${budget.limit}`);
    for (const error of errors) console.log(`- ${error}`);
  }
  // 2026-12-05 CI ubuntu/node22 回归锁暴露：深链 --json 输出 ~170KB 超过 POSIX 管道缓冲（64KB），
  // console.log 后同步 process.exit 会丢掉未刷完的异步残余（libuv 对管道只尽力同步写一段），
  // 消费方拿到被截断的 JSON。改用 exitCode 走自然退出，事件循环把 stdout 刷完再退，退出码语义不变。
  process.exitCode = ok ? 0 : 1;
}

main();
