// tools/gate.js — テスト・lint・変更ファイルのチェックをまとめて実行
const { execSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');
const baselineFile = path.join(root, 'tools', 'baseline.json');
const currentFile = path.join(root, 'tasks', 'current.md');

function parseBaseline() {
  try {
    return JSON.parse(fs.readFileSync(baselineFile, 'utf8'));
  } catch (e) {
    return { pass: 0 };
  }
}

let baseline;
try { baseline = parseBaseline(); } catch (e) { baseline = { pass: 0 }; }

const updateBaseline = process.argv.includes('--update-baseline');
const taskIdx = process.argv.indexOf('--task');
const taskName = taskIdx >= 0 ? process.argv[taskIdx + 1] : null;

// ===== 1. テスト =====
const testFiles = fs.readdirSync(path.join(root, 'tests')).filter(f => f.endsWith('.test.js')).sort().map(f => 'tests/' + f);
let testOutput;
let testExitedWithCode = false;
try {
  testOutput = execSync('node --test --test-reporter=tap ' + testFiles.map(f => '"' + f + '"').join(' '), { cwd: root, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] });
} catch (e) {
  testOutput = (e && e.stdout) ? e.stdout : '';
  testExitedWithCode = true;
}

function sumTapCounts(output, label) {
  const re = new RegExp('^# ' + label + ' (\\d+)', 'gm');
  let sum = 0;
  let found = false;
  for (const m of output.matchAll(re)) {
    found = true;
    const n = parseInt(m[1], 10);
    if (!Number.isFinite(n)) return { sum: NaN, found: true };
    sum += n;
  }
  return { sum, found };
}

const passInfo = sumTapCounts(testOutput, 'pass');
const failInfo = sumTapCounts(testOutput, 'fail');
let testPass = passInfo.sum;
let testFail = failInfo.sum;

// 数字が取れない／NaN になったときは進まず不合格
if (!passInfo.found || !failInfo.found || !Number.isFinite(testPass) || !Number.isFinite(testFail)) {
  console.log('gate: テスト 通過 ' + testPass + ' / 失敗 ' + testFail + '（基準 ' + baseline.pass + '） … NG（テスト結果を集計できない）');
  process.exit(1);
}

// node --test が失敗の終了コードを返したら、数字が0でも不合格にする
if (testExitedWithCode && testFail === 0) {
  testFail = -1;
}

let testStr = 'NG';
if (testFail <= 0 && testPass >= baseline.pass) {
  testStr = 'OK';
}

if (updateBaseline && testFail === 0) {
  fs.writeFileSync(baselineFile, JSON.stringify({ pass: testPass }, null, 2) + '\n');
}

console.log('gate: テスト 通過 ' + testPass + ' / 失敗 ' + testFail + '（基準 ' + baseline.pass + '） … ' + testStr);

if (testFail > 0 || testFail < 0 || (baseline.pass > 0 && testPass < baseline.pass)) {
  process.exit(1);
}

// ===== 2. lint =====
try {
  execSync('node tools/lint.js', { cwd: root, stdio: 'inherit' });
  console.log('gate: lint … OK');
} catch (e) {
  console.log('gate: lint … NG');
  process.exit(1);
}

// ===== 3. 変更ファイル =====
function getAllowedFiles(tn) {
  if (!fs.existsSync(currentFile)) return [];
  const content = fs.readFileSync(currentFile, 'utf8');
  // --- で区切る
  const parts = content.split(/---/);
  const result = [];
  for (const part of parts) {
    let sectionTask;
    if ((sectionTask = part.match(/###?\s+([A-Z0-9]+)/)) === null) continue;
    const sName = sectionTask[1];
    if (tn && sName !== tn) continue;

    const fileBlock = part.match(/変更してよいファイル\s*\r?\n((?:- .+\r?\n?)*)/);
    if (!fileBlock) continue;
    const content = fileBlock[1].trim();
    if (content.length === 0) continue;
    const lines = content.split('\n');
    for (const line of lines) {
      const m = line.match(/^\s*-\s+(.+?)\r?\s*$/);
      if (m) {
        const fn = m[1].trim();
        if (!result.includes(fn)) result.push(fn);
      }
    }
  }
  return result;
}

const allowedFiles = getAllowedFiles(taskName);
const allowedSet = new Set(allowedFiles);

let changedFilesRaw = '';
try { changedFilesRaw += execSync('git diff --name-only origin/main...HEAD', { cwd: root, encoding: 'utf8' }); } catch (e) {}
try { changedFilesRaw += execSync('git status --porcelain', { cwd: root, encoding: 'utf8' }); } catch (e) {}

const changedFiles = [...new Set(
  changedFilesRaw.trim().split('\n').filter(f => f.length > 0).map(f => f.replace(/^\s*\??[ABMCDRTU]+\s+/, '').trim())
)].filter(Boolean);

// untracked files を実ファイル名に展開（ディレクトリ ?? は配下を列挙）
const expanded = [];
for (const f of changedFiles) {
  if (f.endsWith('/')) {
    // untracked directory — git ls-files --others で配下を取得
    try {
      const sub = execSync('git -c core.safecrlf=false ls-files --others --exclude-standard "' + path.join(root, f.slice(0, -1)) + '"', { cwd: root, encoding: 'utf8' }).trim().split('\n').filter(Boolean).map(s => s.replace(root + '/', ''));
      expanded.push(...sub);
    } catch (e) {}
  } else {
    expanded.push(f);
  }
}

const allExpanded = [...new Set(expanded)];

if (allExpanded.length === 0) {
  console.log('gate: 変更ファイル ' + allExpanded.length + '件 … OK');
} else {
  const outside = allExpanded.filter(f => !allowedSet.has(f));
  if (outside.length > 0) {
    console.log('gate: 変更ファイル ' + allExpanded.length + '件 … NG（以下のファイルが対象外: ' + outside.join(', ') + ')');
    process.exit(1);
  }
  console.log('gate: 変更ファイル ' + allExpanded.length + '件 … OK');
}

console.log('gate: 合格');
process.exit(0);
