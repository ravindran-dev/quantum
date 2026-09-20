/**
 * QuantumIDE — Offline-First Local Workspace Store & Synchronization Engine
 * 
 * Provides persistent local browser storage that survives page refreshes,
 * navigation, and offline network disconnects.
 */

// Simple synchronous SHA-256 for browser environments
function sha256Sync(ascii) {
  function rightRotate(value, amount) {
    return (value >>> amount) | (value << (32 - amount));
  }
  
  const mathPow = Math.pow;
  const maxWord = mathPow(2, 32);
  let lengthProperty = 'length';
  let i, j;
  let result = '';

  const words = [];
  const asciiBitLength = ascii[lengthProperty] * 8;
  
  let hash = [
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
    0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19
  ];

  const k = [
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
  ];

  let compositeClearance = 0;
  for (i = 0; i < ascii[lengthProperty]; i++) {
    j = ascii.charCodeAt(i);
    if (j >> 8) return ''; // ASCII only
    words[i >> 2] |= j << ((3 - i % 4) * 8);
  }
  words[asciiBitLength >> 5] |= 0x80 << (24 - asciiBitLength % 32);
  words[(((asciiBitLength + 64) >> 9) << 4) + 15] = asciiBitLength;
  
  for (i = 0; i < words[lengthProperty]; i += 16) {
    const w = words.slice(i, i + 16);
    const oldHash = hash.slice(0);
    hash = hash.slice(0);

    for (j = 0; j < 64; j++) {
      const i2 = j + i;
      const w15 = w[j - 15], w2 = w[j - 2];

      const a = hash[0], e = hash[4];
      const temp1 = hash[7]
        + (rightRotate(e, 6) ^ rightRotate(e, 11) ^ rightRotate(e, 25))
        + ((e & hash[5]) ^ ((~e) & hash[6]))
        + k[j]
        + (w[j] = (j < 16) ? w[j] : (
            w[j - 16]
            + (rightRotate(w15, 7) ^ rightRotate(w15, 18) ^ (w15 >>> 3))
            + w[j - 7]
            + (rightRotate(w2, 17) ^ rightRotate(w2, 19) ^ (w2 >>> 10))
          ) | 0
        );
      const temp2 = (rightRotate(a, 2) ^ rightRotate(a, 13) ^ rightRotate(a, 22))
        + ((a & hash[1]) ^ (a & hash[2]) ^ (hash[1] & hash[2]));
      
      hash = [(temp1 + temp2) | 0, a, hash[1], hash[2], (hash[3] + temp1) | 0, hash[4], hash[5], hash[6]];
    }

    for (j = 0; j < 8; j++) {
      hash[j] = (hash[j] + oldHash[j]) | 0;
    }
  }

  for (i = 0; i < 8; i++) {
    for (j = 3; j >= 0; j--) {
      const b = (hash[i] >> (8 * j)) & 255;
      result += (b < 16 ? '0' : '') + b.toString(16);
    }
  }
  return result;
}

/**
 * Normalizes string line endings to LF (\n).
 * Crucial to prevent false conflicts between Windows CRLF and Unix LF.
 */
export function normalizeContent(str) {
  if (typeof str !== 'string') return '';
  return str.replace(/\r\n/g, '\n');
}

/**
 * Computes canonical SHA-256 hash of normalized content.
 */
export function computeContentHash(str) {
  const norm = normalizeContent(str);
  try {
    return sha256Sync(norm);
  } catch (_) {
    let hash = 0;
    for (let i = 0; i < norm.length; i++) {
      hash = ((hash << 5) - hash) + norm.charCodeAt(i);
      hash |= 0;
    }
    return Math.abs(hash).toString(16).padStart(16, '0');
  }
}

/**
 * Gets localStorage key for user workspace
 */
function getStorageKey(uid = 'guest', projectId = 'default') {
  return `quantum_workspace_${uid || 'guest'}_${projectId || 'default'}`;
}

function getQueueKey(uid = 'guest', projectId = 'default') {
  return `quantum_sync_queue_${uid || 'guest'}_${projectId || 'default'}`;
}

function getHistoryKey(uid = 'guest', projectId = 'default') {
  return `quantum_history_${uid || 'guest'}_${projectId || 'default'}`;
}

/**
 * Load workspace from browser localStorage
 */
export function loadLocalWorkspace(uid = 'guest', projectId = 'default') {
  try {
    const raw = localStorage.getItem(getStorageKey(uid, projectId));
    if (!raw) return null;
    return JSON.parse(raw);
  } catch (err) {
    console.warn('Failed to parse local workspace:', err);
    return null;
  }
}

/**
 * Save workspace to browser localStorage
 */
export function saveLocalWorkspace(uid = 'guest', projectId = 'default', data = {}) {
  try {
    const payload = {
      files: data.files || [],
      folders: data.folders || [],
      openTabs: data.openTabs || [],
      activeFileName: data.activeFileName || '',
      input: data.input || '',
      savedAt: new Date().toISOString()
    };
    localStorage.setItem(getStorageKey(uid, projectId), JSON.stringify(payload));
    return true;
  } catch (err) {
    console.error('Failed to save local workspace:', err);
    return false;
  }
}

/**
 * Update single file in local workspace
 */
export function updateLocalFile(uid = 'guest', projectId = 'default', fileName, content, extraFields = {}) {
  const ws = loadLocalWorkspace(uid, projectId) || { files: [] };
  const norm = normalizeContent(content);
  const hash = computeContentHash(content);

  let updated = false;
  const files = (ws.files || []).map(f => {
    if (f.name === fileName) {
      updated = true;
      const curRev = Number(f.revision) || 1;
      const newRev = extraFields.revision !== undefined ? Number(extraFields.revision) : curRev;
      return {
        ...f,
        ...extraFields,
        content,
        contentHash: hash,
        revision: newRev,
        localRevision: newRev,
        pendingSync: extraFields.pendingSync !== undefined ? extraFields.pendingSync : true,
        updatedAt: new Date().toISOString()
      };
    }
    return f;
  });

  if (!updated) {
    files.push({
      name: fileName,
      language: extraFields.language || 'cpp',
      content,
      contentHash: hash,
      revision: 1,
      localRevision: 1,
      cloudRevision: 1,
      baseRevision: 1,
      baseContentHash: hash,
      pendingSync: true,
      updatedAt: new Date().toISOString(),
      ...extraFields
    });
  }

  ws.files = files;
  saveLocalWorkspace(uid, projectId, ws);
  return files.find(f => f.name === fileName);
}

/**
 * Record action in pending sync queue
 */
export function queuePendingAction(uid = 'guest', projectId = 'default', action) {
  try {
    const key = getQueueKey(uid, projectId);
    const existing = JSON.parse(localStorage.getItem(key) || '[]');
    // Deduplicate queued actions for the same file
    const filtered = existing.filter(a => !(a.name === action.name && a.type === action.type));
    filtered.push({ ...action, queuedAt: Date.now() });
    localStorage.setItem(key, JSON.stringify(filtered));
  } catch (e) {
    console.warn('Queue action error:', e);
  }
}

/**
 * Get pending sync queue
 */
export function getPendingQueue(uid = 'guest', projectId = 'default') {
  try {
    const key = getQueueKey(uid, projectId);
    return JSON.parse(localStorage.getItem(key) || '[]');
  } catch (_) {
    return [];
  }
}

/**
 * Clear pending sync queue
 */
export function clearPendingQueue(uid = 'guest', projectId = 'default') {
  try {
    localStorage.removeItem(getQueueKey(uid, projectId));
  } catch (_) {}
}

/**
 * Remove specific item from sync queue
 */
export function dequeuePendingAction(uid = 'guest', projectId = 'default', fileName, type) {
  try {
    const key = getQueueKey(uid, projectId);
    const existing = JSON.parse(localStorage.getItem(key) || '[]');
    const updated = existing.filter(a => !(a.name === fileName && (!type || a.type === type)));
    localStorage.setItem(key, JSON.stringify(updated));
  } catch (_) {}
}

/**
 * Record local history snapshot
 * Deduplicates identical content hashes to prevent duplicate entries
 */
export function recordLocalHistory(uid = 'guest', projectId = 'default', historyItem) {
  try {
    const key = getHistoryKey(uid, projectId);
    const existing = JSON.parse(localStorage.getItem(key) || '[]');
    
    const hash = historyItem.contentHash || computeContentHash(historyItem.code || '');
    
    // Check if the most recent snapshot for this file already has this identical hash
    const fileSnapshots = existing.filter(h => h.filename === historyItem.filename);
    if (fileSnapshots.length > 0 && fileSnapshots[0].contentHash === hash) {
      return null; // Skip duplicate snapshot
    }

    const newItem = {
      id: `local_hist_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
      filename: historyItem.filename,
      language: historyItem.language || 'cpp',
      code: historyItem.code || '',
      input: historyItem.input || '',
      output: historyItem.output || '',
      revision: historyItem.revision || 1,
      diffSummary: historyItem.diffSummary || '+0 -0 =0',
      message: historyItem.message || 'Saved Snapshot',
      changeSource: historyItem.changeSource || 'USER_SAVE',
      status: historyItem.status || 'saved',
      contentHash: hash,
      timestamp: new Date().toISOString()
    };

    const updated = [newItem, ...existing].slice(0, 100);
    localStorage.setItem(key, JSON.stringify(updated));
    return newItem;
  } catch (e) {
    console.warn('Local history error:', e);
    return null;
  }
}

/**
 * Get local history snapshots
 */
export function getLocalHistory(uid = 'guest', projectId = 'default') {
  try {
    const key = getHistoryKey(uid, projectId);
    return JSON.parse(localStorage.getItem(key) || '[]');
  } catch (_) {
    return [];
  }
}
