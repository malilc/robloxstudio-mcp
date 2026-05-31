# Live Test Harness V2 Visual Review Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Expand the MCP smoke harness into suite-based live testing with structured artifacts, and add a visual review pipeline for animation frame evidence.

**Architecture:** Keep Studio behavior unchanged and build the new review pipeline in Node/core first. The smoke harness owns suite selection, artifact persistence, blocked/skipped classification, and cleanup reporting; existing animation tools keep returning image content that the harness can save for human or AI review.

**Tech Stack:** Node.js ESM smoke script, MCP SDK client, TypeScript/Jest tests, existing PNG image content returned by core animation tools.

---

## File Structure

- Modify `scripts/smoke-mcp.mjs`: add suite parsing, structured report summaries, blocked/skipped classification, artifact directory support, image artifact writing, and dry-run coverage for the visual pipeline.
- Modify `packages/core/src/__tests__/smoke-harness.test.ts`: add failing tests for CLI suite/artifact behavior, report schema, blocked classification, and image artifact writing.
- Modify `package.json`: keep existing smoke scripts working and optionally add a focused visual smoke command if useful.
- Modify `README.md`: document the new smoke harness options and visual artifact output.

---

## Task 1: Harness CLI and Report Schema

**Files:**
- Modify: `packages/core/src/__tests__/smoke-harness.test.ts`
- Modify: `scripts/smoke-mcp.mjs`

- [x] **Step 1: Write failing tests for `--suite`, `--artifacts`, and report summary**
- [x] **Step 2: Run `npm test -w packages/core -- smoke-harness --runInBand` and confirm the new tests fail**
- [x] **Step 3: Implement CLI parsing and report summary fields**
- [x] **Step 4: Re-run the targeted smoke harness tests and confirm they pass**

## Task 2: Blocked and Skipped Classification

**Files:**
- Modify: `packages/core/src/__tests__/smoke-harness.test.ts`
- Modify: `scripts/smoke-mcp.mjs`

- [x] **Step 1: Write failing tests that known unavailable tools report `blocked` instead of `failed`**
- [x] **Step 2: Run the targeted smoke harness tests and confirm failure**
- [x] **Step 3: Implement `recordCheck`, `summarizeReport`, and known blocker metadata**
- [x] **Step 4: Re-run the targeted smoke harness tests and confirm they pass**

## Task 3: Visual Artifact Pipeline

**Files:**
- Modify: `packages/core/src/__tests__/smoke-harness.test.ts`
- Modify: `scripts/smoke-mcp.mjs`

- [x] **Step 1: Write failing tests that MCP image content is written as PNG artifacts with metadata**
- [x] **Step 2: Run the targeted smoke harness tests and confirm failure**
- [x] **Step 3: Implement image extraction and artifact writing**
- [x] **Step 4: Re-run the targeted smoke harness tests and confirm they pass**

## Task 4: Live Suites and Cleanup

**Files:**
- Modify: `scripts/smoke-mcp.mjs`
- Modify: `README.md`
- Modify: `package.json` if adding convenience scripts

- [x] **Step 1: Add dry-run suite records for `core`, `read`, `animation`, and `visual`**
- [x] **Step 2: Add live execution for connect/list tools/instances plus optional animation visual capture when fixtures are available**
- [x] **Step 3: Update README smoke testing documentation**
- [x] **Step 4: Run core tests, typecheck, build, and live smoke command against `http://localhost:58741` if Studio is connected**

## Verification

- [x] `npm test -w packages/core -- smoke-harness --runInBand`
- [x] `npm test -w packages/core -- --runInBand`
- [x] `npm run typecheck`
- [x] `npm run build`
- [x] `node scripts/smoke-mcp.mjs --mode dry-run --suite all --artifacts tmp/smoke-artifacts --json tmp/smoke-report.json`
- [x] `node scripts/smoke-mcp.mjs --mode live --suite core,animation,visual --url http://localhost:58741 --artifacts tmp/live-smoke-artifacts --json tmp/live-smoke-report.json`
