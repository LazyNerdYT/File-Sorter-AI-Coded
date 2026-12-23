'use strict';

/**
 * Fuzzy name matching.
 *
 * A file matches a folder when the meaningful part of the file name is close
 * to the folder name. Common trailing noise ("final", "- Copy (2)", months)
 * is ignored when it helps the match.
 */

const NOISE_WORDS = new Set([
  'copy', 'final', 'draft', 'edited', 'scan', 'scanned', 'version', 'rev',
  'revised', 'update', 'updated', 'latest', 'export', 'exported'
]);

const MONTHS = new Set([
  'jan', 'january', 'feb', 'february', 'mar', 'march', 'apr', 'april',
  'may', 'jun', 'june', 'jul', 'july', 'aug', 'august', 'sep', 'sept',
  'september', 'oct', 'october', 'nov', 'november', 'dec', 'december'
]);

const AMBIGUITY_GAP = 0.02;

function stripCopySuffix(value) {
  let text = String(value);
  let previous;
  do {
    previous = text;
    text = text
      .replace(/\s*\(\d+\)\s*$/u, '')
      .replace(/\s*\[\d+\]\s*$/u, '')
      .replace(/\s+(?:-\s*)?copy(?:\s+\d+)?$/iu, '')
      .trim();
  } while (text !== previous);
  return text;
}

function stripCopyPrefix(value) {
  let text = String(value).trim();
  let previous;
  do {
    previous = text;
    text = text.replace(/^copy\s+of\s+/iu, '').trim();
  } while (text !== previous);
  return text;
}

function fileStem(fileName) {
  const name = String(fileName);
  const dot = name.lastIndexOf('.');
  const stem = dot > 0 ? name.slice(0, dot) : name;
  return stripCopySuffix(stripCopyPrefix(stem));
}

function splitCamelCase(value) {
  return value
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2');
}

function normalizeTokens(value) {
  const text = splitCamelCase(String(value))
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/&/g, ' and ')
    .replace(/['\u2019]/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .toLowerCase()
    .trim();
  return text ? text.split(/\s+/) : [];
}

/**
 * Edit distance that counts an adjacent swap ("ie" -> "ei") as one change.
 * This catches common typing mistakes such as "reciepts" for "receipts".
 */
function levenshtein(a, b) {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;

  const rows = a.length + 1;
  const cols = b.length + 1;
  const matrix = Array.from({ length: rows }, () => new Array(cols).fill(0));
  for (let i = 0; i < rows; i += 1) matrix[i][0] = i;
  for (let j = 0; j < cols; j += 1) matrix[0][j] = j;

  for (let i = 1; i < rows; i += 1) {
    for (let j = 1; j < cols; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      matrix[i][j] = Math.min(
        matrix[i - 1][j] + 1,
        matrix[i][j - 1] + 1,
        matrix[i - 1][j - 1] + cost
      );
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        matrix[i][j] = Math.min(matrix[i][j], matrix[i - 2][j - 2] + 1);
      }
    }
  }
  return matrix[a.length][b.length];
}

function tokenSimilarity(a, b) {
  if (a === b) return 1;
  // Short tokens and numbers must match exactly.
  if (a.length < 3 || b.length < 3) return 0;
  if (/^\d+$/.test(a) || /^\d+$/.test(b)) return 0;
  const similarity = 1 - levenshtein(a, b) / Math.max(a.length, b.length);
  return similarity >= 0.8 ? similarity : 0;
}

function matchedTokenWeight(fileTokens, folderTokens) {
  const pairs = [];
  for (let i = 0; i < fileTokens.length; i += 1) {
    for (let j = 0; j < folderTokens.length; j += 1) {
      const similarity = tokenSimilarity(fileTokens[i], folderTokens[j]);
      if (similarity > 0) pairs.push({ i, j, similarity });
    }
  }
  pairs.sort((x, y) => y.similarity - x.similarity || x.i - y.i || x.j - y.j);

  const usedFile = new Set();
  const usedFolder = new Set();
  let weight = 0;
  for (const pair of pairs) {
    if (usedFile.has(pair.i) || usedFolder.has(pair.j)) continue;
    usedFile.add(pair.i);
    usedFolder.add(pair.j);
    weight += pair.similarity;
  }
  return weight;
}

/**
 * Score two token lists. Precision (how much of the folder name appears in the
 * file name) matters more than recall (how much of the file name is used).
 */
function scoreTokens(fileTokens, folderTokens) {
  if (!fileTokens.length || !folderTokens.length) return 0;

  const matched = matchedTokenWeight(fileTokens, folderTokens);
  const precision = matched / folderTokens.length;
  const recall = matched / fileTokens.length;
  const tokenScore = 0.7 * precision + 0.3 * recall;

  const a = fileTokens.join('');
  const b = folderTokens.join('');
  const charScore = 1 - levenshtein(a, b) / Math.max(a.length, b.length);
  const baseScore = 0.72 * tokenScore + 0.28 * charScore;

  // If the file name starts with the whole folder name, extra words at the end
  // ("Project Alpha 2 final notes") should still be a strong match. Each extra
  // word costs a little, so the more specific folder wins when both exist.
  // The same applies when the leading words are close, not exact
  // ("Draft budget.xlsx" -> "Drafts", "Report Q1.pdf" -> "Reports").
  if (fileTokens.length > folderTokens.length) {
    let similaritySum = 0;
    let isFuzzyPrefix = true;
    for (let index = 0; index < folderTokens.length; index += 1) {
      const similarity = tokenSimilarity(fileTokens[index], folderTokens[index]);
      if (!similarity) {
        isFuzzyPrefix = false;
        break;
      }
      similaritySum += similarity;
    }
    if (isFuzzyPrefix) {
      const extras = fileTokens.length - folderTokens.length;
      const averageSimilarity = similaritySum / folderTokens.length;
      const prefixScore = Math.max(0.7, 1 - 0.025 * extras - 0.5 * (1 - averageSimilarity));
      return Math.max(baseScore, prefixScore);
    }
  }

  return baseScore;
}

function isSoftNoise(token) {
  return NOISE_WORDS.has(token) || MONTHS.has(token) || /^v\d+$/u.test(token);
}

function removeNoise(tokens, includeNumbers) {
  const kept = tokens.filter((token) => {
    if (isSoftNoise(token)) return false;
    if (includeNumbers && /^\d+$/.test(token)) return false;
    return true;
  });
  return kept.length && kept.length < tokens.length ? kept : tokens;
}

// Kept as a small helper for callers that trim only from the end.
function trimTrailing(tokens, includeNumbers) {
  let end = tokens.length;
  while (end > 1) {
    const token = tokens[end - 1];
    const removable = isSoftNoise(token) || (includeNumbers && /^\d+$/.test(token));
    if (!removable) break;
    end -= 1;
  }
  return end === tokens.length ? tokens : tokens.slice(0, end);
}

/**
 * Compare one file name with one folder name.
 *
 * rankScore decides which folder wins.
 * qualifyScore decides whether the best match passes the chosen threshold.
 * A suffix made only of dates/numbers can make a match qualify, but does not
 * change which folder wins.
 */
function compareNames(fileName, folderName) {
  const fileTokens = normalizeTokens(fileStem(fileName));
  const folderTokens = normalizeTokens(folderName);

  if (!fileTokens.length || !folderTokens.length) {
    return { rankScore: 0, fullScore: 0, qualifyScore: 0, exact: false };
  }

  const full = scoreTokens(fileTokens, folderTokens);
  const exact = full >= 1 - 1e-12;

  // Noise words ("final", "copy", months) may be removed from anywhere in the
  // file name. A small penalty keeps a full match ahead of a trimmed match.
  const softTokens = removeNoise(fileTokens, false);
  const softRaw = softTokens === fileTokens ? full : Math.max(full, scoreTokens(softTokens, folderTokens));
  const soft = softTokens === fileTokens ? full : Math.max(full, softRaw - 0.01);

  // A suffix of dates/numbers can help a match qualify, but it must not change
  // which folder is the more specific winner.
  const shortTokens = removeNoise(fileTokens, true);
  const suffix = shortTokens === fileTokens ? softRaw : Math.max(softRaw, scoreTokens(shortTokens, folderTokens));

  return {
    rankScore: soft,
    fullScore: full,
    qualifyScore: suffix,
    exact
  };
}

function displayConfidence(result) {
  if (result.exact) return 1;
  return Math.min(0.99, result.qualifyScore);
}

/**
 * Pick the best folder for a file.
 *
 * @param {string} fileName
 * @param {Array<{name: string, path: string, relPath: string, depth: number}>} folders
 * @param {number} threshold number between 0 and 1
 */
function findBestFolder(fileName, folders, threshold) {
  const scored = [];

  for (const folder of folders) {
    const result = compareNames(fileName, folder.name);
    if (result.qualifyScore <= 0 && result.rankScore <= 0) continue;
    scored.push({ folder, ...result });
  }

  scored.sort((a, b) => (
    b.rankScore - a.rankScore ||
    b.fullScore - a.fullScore ||
    b.qualifyScore - a.qualifyScore ||
    a.folder.depth - b.folder.depth ||
    a.folder.relPath.localeCompare(b.folder.relPath, undefined, { sensitivity: 'base' }) ||
    a.folder.path.localeCompare(b.folder.path)
  ));

  const best = scored[0];
  if (!best || best.qualifyScore + 1e-9 < threshold) {
    return {
      status: 'unmatched',
      best: best || null,
      runnerUp: null,
      score: 0,
      rankScore: best ? best.rankScore : 0
    };
  }

  const runnerUp = scored[1] || null;
  const closeCall = Boolean(
    runnerUp &&
    runnerUp.qualifyScore + 1e-9 >= threshold &&
    best.rankScore - runnerUp.rankScore < AMBIGUITY_GAP
  );

  return {
    status: closeCall ? 'review' : 'ready',
    best,
    runnerUp: closeCall ? runnerUp : null,
    score: displayConfidence(best),
    rankScore: best.rankScore
  };
}

module.exports = {
  AMBIGUITY_GAP,
  MONTHS,
  NOISE_WORDS,
  compareNames,
  displayConfidence,
  fileStem,
  findBestFolder,
  levenshtein,
  normalizeTokens,
  removeNoise,
  scoreTokens,
  stripCopyPrefix,
  stripCopySuffix,
  tokenSimilarity,
  trimTrailing
};
