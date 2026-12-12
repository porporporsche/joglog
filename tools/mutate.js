// tools/mutate.js — サバイバルミューテーション（文字列/コメントを除く）
const { execSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const targetFile = process.argv[2];
const testFile = process.argv[3];
if (!targetFile || !testFile) {
  console.error('usage: node mutate.js <target-file> <test-file>');
  process.exit(1);
}

const root = path.resolve(__dirname, '..');
const targetPath = path.join(root, targetFile);
let original = fs.readFileSync(targetPath, 'utf8');

// トークン化：コメントと文字列を除いた位置を取得
function tokenize(code) {
  const tokens = [];
  let i = 0;
  while (i < code.length) {
    // 行コメント
    if (code[i] === '/' && code[i + 1] === '/') {
      let j = i;
      while (j < code.length && code[j] !== '\n') j++;
      tokens.push({ type: 'comment', start: i, end: j });
      i = j;
    }
    // ブロックコメント
    else if (code[i] === '/' && code[i + 1] === '*') {
      let j = i + 2;
      while (j < code.length - 1 && !(code[j] === '*' && code[j + 1] === '/')) j++;
      tokens.push({ type: 'comment', start: i, end: j + 2 });
      i = j + 2;
    }
    // 文字列リテラル
    else if (code[i] === '"' || code[i] === "'" || code[i] === '`') {
      const q = code[i];
      let j = i + 1;
      while (j < code.length && code[j] !== q) {
        if (code[j] === '\\') j++;
        j++;
      }
      tokens.push({ type: 'string', start: i, end: j + 1 });
      i = j + 1;
    }
    else {
      i++;
    }
  }
  return tokens;
}

const inCommentOrString = new Set();
function markRange(tokens, kind) {
  for (let i = 0; i < tokens.length; i++) {
    if (tokens[i].type === kind) {
      for (let p = tokens[i].start; p < tokens[i].end; p++) {
        inCommentOrString.add(p);
      }
    }
  }
}

function isInRange(pos, start, end) {
  return pos >= start && pos < end;
}

// ミューテーションのペア（双方向）
const pairs = [
  ['+', '-'],
  ['*', '/'],
  ['<', '<='],
  ['>', '>='],
  ['===', '!=='],
  ['&&', '||'],
];

const bools = [
  ['true', 'false'],
  ['false', 'true'],
];

// 書き換え候補を探す
function findMutations(code, tokens) {
  const reps = [];

  // シンボル（単一文字が先、複数文字が後に来るようにする）
  const multiChars = ['===', '!==', '<=', '>=', '&&', '||'];

  // まず複数文字のシンボルを検索（コメント/文字列外）
  for (const mc of multiChars) {
    let si = 0;
    while ((si = code.indexOf(mc, si)) >= 0) {
      if (!inCommentOrString.has(si)) {
        const opposite = pairs.find(p => p.includes(mc));
        if (opposite) {
          reps.push({ pos: si, from: mc, to: opposite[1] === mc ? opposite[0] : opposite[1] });
        }
      }
      si += mc.length;
    }
  }

  // 次に単一文字（+ のみ複数回追加）
  const singleChars = [['+', '-'], ['-', '+'], ['<', '>'], ['>', '<']];
  for (const [a, b] of singleChars) {
    let si = 0;
    while ((si = code.indexOf(a, si)) >= 0) {
      // この位置が既に複数文字の範囲に含まれていないか確認
      const inMultiRange = multiChars.some(mc => isInRange(si, code.indexOf(mc), code.indexOf(mc) + mc.length));
      if (!inCommentOrString.has(si) && !inMultiRange) {
        reps.push({ pos: si, from: a, to: b });
      }
      si += 1;
    }
  }

  // 数値リテラル（コメント/文字列外）
  const numRe = /\b(\d+\.?\d*)\b/g;
  let nm;
  while ((nm = numRe.exec(code)) !== null) {
    if (inCommentOrString.has(nm.index)) continue;
    const numVal = parseFloat(nm[1]);
    // 指数記法はスキップ
    if (code[nm.index + nm[1].length].toLowerCase() === 'e') continue;
    reps.push({ pos: nm.index, from: nm[1], to: String(numVal + 1), isNumber: true });
  }

  // true/false（コメント/文字列外）
  const boolRe = /\btrue\b|\bfalse\b/g;
  let bm;
  while ((bm = boolRe.exec(code)) !== null) {
    if (inCommentOrString.has(bm.index)) continue;
    reps.push({ pos: bm.index, from: bm[0], to: bm[0] === 'true' ? 'false' : 'true', isBool: true });
  }

  return reps;
}

function applyMutation(code, rep) {
  const before = code.slice(0, rep.pos);
  const after = code.slice(rep.pos + rep.from.length);
  return before + rep.to + after;
}

let tokens;
try {
  tokens = tokenize(original);
} catch (e) {
  console.error('tokenize error: ' + e.message);
  process.exit(1);
}
markRange(tokens, 'comment');
markRange(tokens, 'string');

const mutations = findMutations(original, tokens);
console.log('mutate: 対象位置 ' + mutations.length + '件');

let killed = 0;
const survivors = [];

try {
  for (let idx = 0; idx < mutations.length; idx++) {
    process.stdout.write('\rmutate: ' + (idx + 1) + ' / ' + mutations.length);

    const rep = mutations[idx];
    const mutated = applyMutation(original, rep);

    let isKilled = false;
    // 壊したコードを対象ファイルに書いてからテストを実行する（終了コード0なら生き残り）
    fs.writeFileSync(targetPath, mutated);
    try {
      execSync('node --test "' + testFile + '"', { cwd: root, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'], timeout: 10000 });
      isKilled = false;
    } catch (e) {
      // テストが失敗した → 倒した（タイムアウト含む）
      isKilled = true;
    }

    if (!isKilled) {
      survivors.push(rep.pos + ': ' + rep.from + ' → ' + rep.to);
    } else {
      killed++;
    }
  }

} finally {
  // 途中で止まっても対象ファイルを必ず元に戻す
  fs.writeFileSync(targetPath, original);
}

console.log('\nmutate: 倒した ' + killed + ' / 生き残り ' + survivors.length);
if (survivors.length > 0) {
  console.log('生き残り:');
  for (const s of survivors) {
    console.log(s);
  }
}

process.exit(0);
