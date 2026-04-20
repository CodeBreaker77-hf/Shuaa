/**
 * 解析题库 Markdown：支持「作业详情」格式与微信导出格式（字母单独一行 + 下一行题干）。
 */

function fillAnswerTextFromOptions(q) {
  q.answerText = (q.answer || []).map((l) => {
    const o = q.options.find((x) => x.label === l);
    return o ? o.text : '';
  }).filter((t) => t.length > 0);
}

function parseMarkdownQuestions(text) {
  const lines = text.split('\n');
  const questions = [];
  let current = null;
  let skipUntilNext = false;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();

    if (skipUntilNext) {
      const resume = line.match(/^(\d+)\.\s*\((单选题|多选题)\)(.*)/);
      if (!resume) continue;
      skipUntilNext = false;
      if (current) questions.push(current);
      current = {
        id: parseInt(resume[1], 10),
        type: resume[2] === '单选题' ? 'single' : 'multi',
        question: resume[3].trim(),
        options: [],
        answer: [],
        answerText: []
      };
      continue;
    }

    if (/^\d+\.\s*\(简答题\)/.test(line)) {
      if (current) questions.push(current);
      current = null;
      skipUntilNext = true;
      continue;
    }

    const qMatch = line.match(/^(\d+)\.\s*\((单选题|多选题)\)(.*)/);
    if (qMatch) {
      if (current) questions.push(current);
      current = {
        id: parseInt(qMatch[1], 10),
        type: qMatch[2] === '单选题' ? 'single' : 'multi',
        question: qMatch[3].trim(),
        options: [],
        answer: [],
        answerText: []
      };
      continue;
    }

    if (!current) continue;

    const ansMatchOld = line.match(/正确答案[:：]([A-E]+)\s*:\s*(.*)/);
    if (ansMatchOld) {
      current.answer = ansMatchOld[1].split('');
      current.answerText = ansMatchOld[2].split(';').map((s) => s.trim()).filter(Boolean);
      continue;
    }

    if (/^正确答案[:：]\s*$/.test(line)) {
      let j = i + 1;
      while (j < lines.length && !lines[j].trim()) j++;
      const nextTrim = (lines[j] || '').trim();
      const mAns = nextTrim.match(/^([A-E]+)$/);
      if (mAns) {
        current.answer = mAns[1].split('');
        fillAnswerTextFromOptions(current);
        i = j;
        continue;
      }
    }

    const ansWechat = line.match(/正确答案[:：]\s*([A-E]+)/);
    if (ansWechat) {
      current.answer = ansWechat[1].split('');
      fillAnswerTextFromOptions(current);
      continue;
    }

    const optMatch = line.match(/^([A-E])[.、．]\s*(.*)/);
    if (optMatch) {
      current.options.push({ label: optMatch[1], text: optMatch[2].trim() });
      continue;
    }

    const optOnly = line.match(/^([A-E])$/);
    if (optOnly) {
      const label = optOnly[1];
      let j = i + 1;
      while (j < lines.length && !lines[j].trim()) j++;
      const textLine = (lines[j] || '').trim();
      if (!textLine || /^\d+\.\s*\(/.test(textLine)) continue;
      if (/我的答案:|正确答案[:：]/.test(textLine)) continue;
      current.options.push({ label, text: textLine });
      i = j;
      continue;
    }
  }

  if (current) questions.push(current);

  questions.forEach((q) => {
    q.question = q.question
      .replace(/\(\s*\)/, '______')
      .replace(/\{\s*\}/, '______')
      .replace(/（\s*）/, '______');
  });

  return questions;
}

module.exports = { parseMarkdownQuestions };
