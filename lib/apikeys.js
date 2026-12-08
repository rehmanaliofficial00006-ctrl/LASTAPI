'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const ownerauth = require('./ownerauth');

const DIR = process.env.DATA_DIR || process.env.RAILWAY_VOLUME_MOUNT_PATH || path.join(__dirname, '..', 'data');
const FILE = path.join(DIR, 'api-keys.json');

const MAX_KEYS = 200;
const MAX_BODY_BYTES = 32 * 1024; // 32 KB strict JSON cap

const DEFAULT_KEY_LIMIT = () => Math.max(1, parseInt(process.env.KEY_RATE_LIMIT || '60', 10) || 60);
const sha256 = s => crypto.createHash('sha256').update(String(s)).digest();
const sha256Hex = s => crypto.createHash('sha256').update(String(s)).digest('hex');
const todayKey = (ts = Date.now()) => new Date(ts).toISOString().slice(0, 10);

function activeBoost(rec) {
  if (!rec || !rec.boost || typeof rec.boost !== 'object') return null;
  const lim = Number(rec.boost.limit);
  const exp = Date.parse(String(rec.boost.expiresAt || ''));
  if (!Number.isFinite(lim) || lim < 1 || !Number.isFinite(exp) || exp <= Date.now()) return null;
  return { limit: Math.floor(lim), expiresAt: new Date(exp).toISOString() };
}

function pruneDaily(map) {
  if (!map || typeof map !== 'object') return {};
  const keys = Object.keys(map).filter(k => /^\d{4}-\d{2}-\d{2}$/.test(k)).sort().slice(-14);
  const out = {};
  for (const k of keys) {
    const v = Number(map[k]);
    if (Number.isFinite(v) && v >= 0) out[k] = Math.floor(v);
  }
  return out;
}

function pruneEndpoints(map) {
  if (!map || typeof map !== 'object') return {};
  const entries = Object.entries(map)
    .filter(([k, v]) => k && Number.isFinite(Number(v)) && Number(v) > 0)
    .sort((a, b) => Number(b[1]) - Number(a[1]))
    .slice(0, 30);
  const out = {};
  for (const [k, v] of entries) out[String(k).slice(0, 48)] = Math.floor(Number(v));
  return out;
}

let cache = null;
let dirty = false;

function getEnvKeys() {
  return String(process.env.API_KEYS || '').split(',').map(s => s.trim()).filter(Boolean);
}

function maskKey(k) {
  const s = String(k || '');
  if (s.length <= 8) return '••••' + s.slice(-2);
  if (s.length <= 16) return s.slice(0, 4) + '••••' + s.slice(-4);
  return s.slice(0, 10) + '••••••' + s.slice(-4);
}

function generateKeyValue() {
  return 'abdul_api_' + crypto.randomBytes(16).toString('hex');
}

function generateKeyId() {
  return 'k_' + crypto.randomBytes(6).toString('hex');
}

function normalizeRecord(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const key = String(raw.key || '').trim();
  if (!key) return null;
  const id = typeof raw.id === 'string' && /^k_[a-f0-9]{12}$/.test(raw.id) ? raw.id : generateKeyId();
  const name = String(raw.name || 'Unnamed Key').trim().slice(0, 64) || 'Unnamed Key';
  const enabled = raw.enabled !== false;
  const rlNum = parseInt(raw.rateLimit, 10);
  const rateLimit = Number.isFinite(rlNum) && rlNum >= 1 && rlNum <= 10000 ? rlNum : DEFAULT_KEY_LIMIT();
  let expiresAt = null;
  if (raw.expiresAt) {
    const ts = Date.parse(String(raw.expiresAt));
    if (Number.isFinite(ts)) expiresAt = new Date(ts).toISOString();
  }
  const notes = String(raw.notes || '').trim().slice(0, 300);
  const usageCount = Number.isFinite(Number(raw.usageCount)) && Number(raw.usageCount) >= 0 ? Math.floor(Number(raw.usageCount)) : 0;
  const lastUsedAt = raw.lastUsedAt && Number.isFinite(Date.parse(String(raw.lastUsedAt))) ? new Date(Date.parse(String(raw.lastUsedAt))).toISOString() : null;
  const nowIso = new Date().toISOString();
  const createdAt = raw.createdAt && Number.isFinite(Date.parse(String(raw.createdAt))) ? new Date(Date.parse(String(raw.createdAt))).toISOString() : nowIso;
  const updatedAt = raw.updatedAt && Number.isFinite(Date.parse(String(raw.updatedAt))) ? new Date(Date.parse(String(raw.updatedAt))).toISOString() : createdAt;
  const dailyUsage = pruneDaily(raw.dailyUsage);
  const endpointUsage = pruneEndpoints(raw.endpointUsage);
  const boost = activeBoost(raw);
  return { id, name, key, enabled, rateLimit, expiresAt, notes, usageCount, lastUsedAt, dailyUsage, endpointUsage, boost, createdAt, updatedAt };
}

function loadKeys() {
  if (cache !== null) return cache;
  try {
    const raw = fs.readFileSync(FILE, 'utf8');
    const parsed = JSON.parse(raw);
    const list = Array.isArray(parsed?.keys) ? parsed.keys : (Array.isArray(parsed) ? parsed : []);
    cache = list.map(normalizeRecord).filter(Boolean);
  } catch {
    cache = [];
  }
  return cache;
}

function saveNow() {
  if (cache === null) return;
  fs.mkdirSync(DIR, { recursive: true });
  const tmp = FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify({ version: 1, updatedAt: new Date().toISOString(), keys: cache }, null, 2), { mode: 0o600 });
  fs.renameSync(tmp, FILE);
  dirty = false;
}

function flushIfDirty() {
  if (!dirty) return;
  try { saveNow(); } catch {}
}

setInterval(flushIfDirty, 30000).unref();
process.prependListener('SIGTERM', () => { flushIfDirty(); });
process.on('beforeExit', flushIfDirty);

function isExpired(rec) {
  return !!(rec && rec.expiresAt && Date.parse(rec.expiresAt) <= Date.now());
}

function hasAnyKey() {
  return getEnvKeys().length > 0 || loadKeys().length > 0;
}

function authenticate(given, fallbackLimit = DEFAULT_KEY_LIMIT()) {
  if (!given || typeof given !== 'string') {
    return { ok: false, reason: 'Invalid or missing API key' };
  }
  const gBuf = sha256(given);
  const managed = loadKeys();

  for (const item of managed) {
    if (crypto.timingSafeEqual(gBuf, sha256(item.key))) {
      if (!item.enabled) return { ok: false, reason: 'API key is disabled' };
      if (isExpired(item)) return { ok: false, reason: 'API key has expired' };
      item.usageCount = (item.usageCount || 0) + 1;
      item.lastUsedAt = new Date().toISOString();
      if (!item.dailyUsage || typeof item.dailyUsage !== 'object') item.dailyUsage = {};
      const day = todayKey();
      item.dailyUsage[day] = (item.dailyUsage[day] || 0) + 1;
      if (Object.keys(item.dailyUsage).length > 16) item.dailyUsage = pruneDaily(item.dailyUsage);
      const b = activeBoost(item);
      if (!b && item.boost) item.boost = null;
      dirty = true;
      return {
        ok: true,
        id: item.id,
        key: item.key,
        name: item.name,
        source: 'managed',
        rateLimit: b ? Math.max(item.rateLimit || fallbackLimit, b.limit) : (item.rateLimit || fallbackLimit)
      };
    }
  }

  for (const k of getEnvKeys()) {
    if (crypto.timingSafeEqual(gBuf, sha256(k))) {
      return {
        ok: true,
        id: 'env_' + sha256Hex(k).slice(0, 12),
        key: k,
        name: 'Environment Key',
        source: 'env',
        rateLimit: fallbackLimit
      };
    }
  }

  return { ok: false, reason: 'Invalid or missing API key' };
}

function recordEndpointUsage(keyId, toolName) {
  if (!keyId || !toolName) return;
  const rec = loadKeys().find(x => x.id === keyId);
  if (!rec) return;
  if (!rec.endpointUsage || typeof rec.endpointUsage !== 'object') rec.endpointUsage = {};
  const tn = String(toolName).slice(0, 48);
  rec.endpointUsage[tn] = (rec.endpointUsage[tn] || 0) + 1;
  if (Object.keys(rec.endpointUsage).length > 40) rec.endpointUsage = pruneEndpoints(rec.endpointUsage);
  dirty = true;
}

function boostKey(input = {}) {
  const id = String(input.id || '').trim();
  if (!id) { const e = new Error("Parameter 'id' is required."); e.status = 400; throw e; }
  const rec = loadKeys().find(x => x.id === id);
  if (!rec) { const e = new Error('API key not found.'); e.status = 404; throw e; }
  if (input.clear === true) {
    rec.boost = null;
    rec.updatedAt = new Date().toISOString();
    saveNow();
    return serializeKey(rec);
  }
  const minutes = Math.max(5, Math.min(1440, parseInt(input.minutes, 10) || 60));
  const defaultBoost = Math.min(10000, Math.max(rec.rateLimit * 2, rec.rateLimit + 60));
  const limit = input.limit !== undefined && input.limit !== ''
    ? validateRateLimit(input.limit, defaultBoost)
    : defaultBoost;
  rec.boost = { limit, expiresAt: new Date(Date.now() + minutes * 60000).toISOString() };
  rec.updatedAt = new Date().toISOString();
  saveNow();
  return serializeKey(rec);
}

function serializeKey(rec) {
  const b = activeBoost(rec);
  const daily = rec.dailyUsage || {};
  const dailySeries = [];
  for (let i = 6; i >= 0; i--) {
    const d = todayKey(Date.now() - i * 86400000);
    dailySeries.push({ date: d, count: daily[d] || 0 });
  }
  const topEndpoints = Object.entries(rec.endpointUsage || {})
    .sort((a, b2) => b2[1] - a[1])
    .slice(0, 5)
    .map(([tool, count]) => ({ tool, count }));
  return {
    id: rec.id,
    name: rec.name,
    key: rec.key,
    masked: maskKey(rec.key),
    enabled: rec.enabled,
    expired: isExpired(rec),
    rateLimit: rec.rateLimit,
    effectiveRateLimit: b ? Math.max(rec.rateLimit, b.limit) : rec.rateLimit,
    boost: b,
    expiresAt: rec.expiresAt,
    notes: rec.notes,
    usageCount: rec.usageCount || 0,
    todayUsage: daily[todayKey()] || 0,
    dailySeries,
    topEndpoints,
    lastUsedAt: rec.lastUsedAt || null,
    createdAt: rec.createdAt,
    updatedAt: rec.updatedAt
  };
}

function validateKeyValue(raw) {
  const s = String(raw || '').trim();
  if (s.length < 8 || s.length > 128) {
    const e = new Error('API key must be 8 to 128 characters long.');
    e.status = 400;
    throw e;
  }
  if (!/^[A-Za-z0-9._-]+$/.test(s)) {
    const e = new Error('API key can only contain letters, numbers, dots (.), underscores (_), and hyphens (-).');
    e.status = 400;
    throw e;
  }
  return s;
}

function validateRateLimit(raw, fallback) {
  if (raw === undefined || raw === null || raw === '') return fallback;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 1 || n > 10000) {
    const e = new Error('rateLimit must be an integer between 1 and 10000.');
    e.status = 400;
    throw e;
  }
  return n;
}

function validateExpiry(raw) {
  if (raw === undefined || raw === null || String(raw).trim() === '') return null;
  const ts = Date.parse(String(raw).trim());
  if (!Number.isFinite(ts)) {
    const e = new Error('Invalid expiresAt date.');
    e.status = 400;
    throw e;
  }
  return new Date(ts).toISOString();
}

function keyExists(keyVal, excludeId = null) {
  const target = sha256(keyVal);
  for (const item of loadKeys()) {
    if (excludeId && item.id === excludeId) continue;
    if (crypto.timingSafeEqual(target, sha256(item.key))) return true;
  }
  for (const k of getEnvKeys()) {
    if (crypto.timingSafeEqual(target, sha256(k))) return true;
  }
  return false;
}

function listAll() {
  const managed = loadKeys().map(serializeKey);
  const envKeys = getEnvKeys().map((k, idx) => ({
    index: idx + 1,
    masked: maskKey(k),
    rateLimit: DEFAULT_KEY_LIMIT()
  }));
  const active = managed.filter(k => k.enabled && !k.expired).length;
  const disabled = managed.filter(k => !k.enabled).length;
  const expired = managed.filter(k => k.enabled && k.expired).length;
  return {
    default_rate_limit: DEFAULT_KEY_LIMIT(),
    keys: managed,
    env_keys: envKeys,
    stats: {
      total: managed.length,
      active,
      disabled,
      expired,
      env: envKeys.length
    }
  };
}

function createKey(input = {}) {
  const list = loadKeys();
  if (list.length >= MAX_KEYS) {
    const e = new Error(`Maximum limit of ${MAX_KEYS} saved API keys reached.`);
    e.status = 400;
    throw e;
  }
  const name = String(input.name || '').trim().slice(0, 64);
  if (!name) {
    const e = new Error("Parameter 'name' is required.");
    e.status = 400;
    throw e;
  }
  const customRaw = input.key !== undefined ? input.key : input.customKey;
  let keyVal;
  if (customRaw !== undefined && String(customRaw).trim() !== '') {
    keyVal = validateKeyValue(customRaw);
  } else {
    keyVal = generateKeyValue();
    while (keyExists(keyVal)) keyVal = generateKeyValue();
  }
  if (keyExists(keyVal)) {
    const e = new Error('This API key already exists.');
    e.status = 409;
    throw e;
  }

  const rateLimit = validateRateLimit(input.rateLimit, DEFAULT_KEY_LIMIT());
  const expiresAt = validateExpiry(input.expiresAt);
  const notes = String(input.notes || '').trim().slice(0, 300);
  const enabled = input.enabled === undefined ? true : Boolean(input.enabled);
  const now = new Date().toISOString();

  const rec = {
    id: generateKeyId(),
    name,
    key: keyVal,
    enabled,
    rateLimit,
    expiresAt,
    notes,
    usageCount: 0,
    lastUsedAt: null,
    dailyUsage: {},
    endpointUsage: {},
    boost: null,
    createdAt: now,
    updatedAt: now
  };
  list.unshift(rec);
  saveNow();
  return serializeKey(rec);
}

function updateKey(input = {}) {
  const id = String(input.id || '').trim();
  if (!id) {
    const e = new Error("Parameter 'id' is required.");
    e.status = 400;
    throw e;
  }
  const list = loadKeys();
  const rec = list.find(x => x.id === id);
  if (!rec) {
    const e = new Error('API key not found.');
    e.status = 404;
    throw e;
  }

  if (input.name !== undefined) {
    const name = String(input.name || '').trim().slice(0, 64);
    if (!name) {
      const e = new Error('Name cannot be empty.');
      e.status = 400;
      throw e;
    }
    rec.name = name;
  }

  if (input.regenerate === true) {
    let nextKey = generateKeyValue();
    while (keyExists(nextKey, rec.id)) nextKey = generateKeyValue();
    rec.key = nextKey;
  } else if (input.key !== undefined && String(input.key).trim() !== '' && String(input.key).trim() !== rec.key) {
    const nextKey = validateKeyValue(input.key);
    if (keyExists(nextKey, rec.id)) {
      const e = new Error('Another API key already uses this value.');
      e.status = 409;
      throw e;
    }
    rec.key = nextKey;
  }

  if (input.enabled !== undefined) rec.enabled = Boolean(input.enabled);
  if (input.rateLimit !== undefined) rec.rateLimit = validateRateLimit(input.rateLimit, rec.rateLimit);
  if (input.expiresAt !== undefined) rec.expiresAt = validateExpiry(input.expiresAt);
  if (input.notes !== undefined) rec.notes = String(input.notes || '').trim().slice(0, 300);
  if (input.resetUsage === true) {
    rec.usageCount = 0;
    rec.lastUsedAt = null;
    rec.dailyUsage = {};
    rec.endpointUsage = {};
  }
  rec.updatedAt = new Date().toISOString();
  saveNow();
  return serializeKey(rec);
}

function deleteKey(id) {
  const keyId = String(id || '').trim();
  if (!keyId) {
    const e = new Error("Parameter 'id' is required.");
    e.status = 400;
    throw e;
  }
  const list = loadKeys();
  const idx = list.findIndex(x => x.id === keyId);
  if (idx === -1) {
    const e = new Error('API key not found.');
    e.status = 404;
    throw e;
  }
  const [removed] = list.splice(idx, 1);
  saveNow();
  return removed.id;
}

// ---- Admin HTTP Handling (delegates auth to lib/ownerauth.js: Owner Session + CSRF or x-admin-key) ----

function readJsonBody(req, maxBytes = MAX_BODY_BYTES) {
  return new Promise((resolve, reject) => {
    const cl = Number(req.headers['content-length'] || 0);
    if (Number.isFinite(cl) && cl > maxBytes) {
      const e = new Error(`Payload too large (max ${Math.round(maxBytes / 1024)} KB).`);
      e.status = 413;
      return reject(e);
    }
    const chunks = [];
    let size = 0;
    let done = false;
    req.on('data', chunk => {
      if (done) return;
      size += chunk.length;
      if (size > maxBytes) {
        done = true;
        const e = new Error(`Payload too large (max ${Math.round(maxBytes / 1024)} KB).`);
        e.status = 413;
        req.resume();
        return reject(e);
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (done) return;
      done = true;
      const raw = Buffer.concat(chunks).toString('utf8').trim();
      if (!raw) return resolve({});
      try {
        const parsed = JSON.parse(raw);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          const e = new Error('JSON payload must be an object.');
          e.status = 400;
          return reject(e);
        }
        resolve(parsed);
      } catch {
        const e = new Error('Invalid JSON payload.');
        e.status = 400;
        reject(e);
      }
    });
    req.on('error', () => {
      if (!done) {
        done = true;
        const e = new Error('Request stream error.');
        e.status = 400;
        reject(e);
      }
    });
  });
}

function jsonReply(res, status, obj, extraHeaders = {}) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    ...extraHeaders
  });
  res.end(JSON.stringify(obj));
}

async function handleAdminRoute(req, res, pathname, ip) {
  const admin = ownerauth.requireAdmin(req, res, ip);
  if (!admin) return;

  try {
    const body = await readJsonBody(req);
    if (pathname === '/admin/api/keys/list') {
      return jsonReply(res, 200, { status: true, ...listAll() });
    }
    if (pathname === '/admin/api/keys/create') {
      const item = createKey(body);
      return jsonReply(res, 201, { status: true, item });
    }
    if (pathname === '/admin/api/keys/update') {
      const item = updateKey(body);
      return jsonReply(res, 200, { status: true, item });
    }
    if (pathname === '/admin/api/keys/boost') {
      const item = boostKey(body);
      return jsonReply(res, 200, { status: true, item });
    }
    if (pathname === '/admin/api/keys/delete') {
      const deletedId = deleteKey(body.id);
      return jsonReply(res, 200, { status: true, deleted_id: deletedId });
    }
    return jsonReply(res, 404, { status: false, error: 'Not found' });
  } catch (e) {
    const code = e.status >= 400 && e.status < 600 ? e.status : 500;
    const msg = e.status ? e.message : 'Failed to process API key request.';
    return jsonReply(res, code, { status: false, error: msg });
  }
}

module.exports = {
  hasAnyKey,
  authenticate,
  listAll,
  createKey,
  updateKey,
  deleteKey,
  boostKey,
  recordEndpointUsage,
  handleAdminRoute,
  generateKeyValue,
  maskKey,
  flushIfDirty
};
