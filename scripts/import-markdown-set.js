#!/usr/bin/env node
/**
 * 从 Markdown 生成题库 JSON + meta。
 * 用法: node scripts/import-markdown-set.js <源.md路径> <setId> "显示名称"
 * 例: node scripts/import-markdown-set.js ./data/import/数据安全.md data-security "数据安全"
 */
const fs = require('fs');
const path = require('path');
const { parseMarkdownQuestions } = require('../lib/markdownQuestions');

const [, , srcPath, setId, displayName] = process.argv;
if (!srcPath || !setId || !displayName) {
  console.error('用法: node scripts/import-markdown-set.js <源.md> <setId> "显示名称"');
  process.exit(1);
}

const abs = path.isAbsolute(srcPath) ? srcPath : path.join(__dirname, '..', srcPath);
const raw = fs.readFileSync(abs, 'utf-8');
const questions = parseMarkdownQuestions(raw);
if (questions.length === 0) {
  console.error('未能解析出题目');
  process.exit(1);
}

const outDir = path.join(__dirname, '..', 'data', 'questions');
if (!fs.existsSync(outDir)) fs.mkdirSync(outDir, { recursive: true });

const jsonPath = path.join(outDir, `${setId}.json`);
const metaPath = path.join(outDir, `${setId}.meta.json`);

fs.writeFileSync(jsonPath, JSON.stringify(questions, null, 2), 'utf-8');
fs.writeFileSync(
  metaPath,
  JSON.stringify(
    {
      name: displayName,
      createdAt: new Date().toISOString(),
      sourceFile: path.basename(abs)
    },
    null,
    2
  ),
  'utf-8'
);

const singleCount = questions.filter((q) => q.type === 'single').length;
const multiCount = questions.filter((q) => q.type === 'multi').length;
console.log(`已写入 ${jsonPath}`);
console.log(`共 ${questions.length} 题（单选 ${singleCount} / 多选 ${multiCount}）`);
