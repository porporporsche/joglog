// tools/lint.js — lint-rules.json に書かれた禁止パターンをチェック
const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');
const rulesFile = path.join(root, 'tools', 'lint-rules.json');

let rules;
try {
  rules = JSON.parse(fs.readFileSync(rulesFile, 'utf8'));
} catch (e) {
  console.error('lint: lint-rules.json の読み込みに失敗した: ' + e.message);
  process.exit(1);
}

let foundAny = false;

for (const [fileName, patterns] of Object.entries(rules)) {
  const filePath = path.join(root, fileName);
  if (!fs.existsSync(filePath)) continue;

  const lines = fs.readFileSync(filePath, 'utf8').split('\n');

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    for (const pattern of patterns) {
      const re = new RegExp(pattern);
      if (re.test(line)) {
        console.log(fileName + ':' + (i + 1) + ': ' + pattern);
        foundAny = true;
      }
    }
  }
}

if (foundAny) {
  process.exit(1);
} else {
  console.log('lint: OK');
  process.exit(0);
}
