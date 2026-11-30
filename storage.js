const fs = require('fs');
const path = require('path');
const { CURRENCY, DEFAULT_CRYPTOS } = require('./config');

const DATA_DIR = process.env.KYURO_DATA_DIR
    || (fs.existsSync('/var/data') ? path.join('/var/data', 'kyuro-casino') : path.join(__dirname, 'data'));
const DATA_FILE = path.join(DATA_DIR, 'kyuro-casino-db.json');

function createDefaultDb() {
    return {
        users: {},
        cryptos: JSON.parse(JSON.stringify(DEFAULT_CRYPTOS)),
        casinoCategories: {},
        casinoVoiceChannels: {},
        casinoRoles: {},
        owners: []
    };
}

let db = createDefaultDb();
let saveQueue = Promise.resolve();
const busyLocks = new Set();

function normalizeDb(raw) {
    const base = createDefaultDb();
    if (!raw || typeof raw !== 'object') return base;
    base.users = raw.users && typeof raw.users === 'object' ? raw.users : {};
    base.cryptos = raw.cryptos && typeof raw.cryptos === 'object' && Object.keys(raw.cryptos).length > 0
        ? raw.cryptos
        : JSON.parse(JSON.stringify(DEFAULT_CRYPTOS));
    base.casinoCategories = raw.casinoCategories && typeof raw.casinoCategories === 'object' ? raw.casinoCategories : {};
    base.casinoVoiceChannels = raw.casinoVoiceChannels && typeof raw.casinoVoiceChannels === 'object' ? raw.casinoVoiceChannels : {};
    base.casinoRoles = raw.casinoRoles && typeof raw.casinoRoles === 'object' ? raw.casinoRoles : {};
    base.owners = Array.isArray(raw.owners) ? [...new Set(raw.owners.map(String))] : [];
    return base;
}

function loadDbSync() {
    try {
        if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
        if (fs.existsSync(DATA_FILE)) {
            db = normalizeDb(JSON.parse(fs.readFileSync(DATA_FILE, 'utf8')));
        } else {
            db = createDefaultDb();
            writeDbSyncNow();
        }
    } catch (err) {
        console.error('[DB] Erreur chargement :', err.message);
        db = createDefaultDb();
    }
    return db;
}

function writeDbSyncNow() {
    try {
        if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
        const tmp = `${DATA_FILE}.${process.pid}.tmp`;
        fs.writeFileSync(tmp, JSON.stringify(db, null, 2), 'utf8');
        fs.renameSync(tmp, DATA_FILE);
    } catch (err) {
        console.error('[DB] Erreur écriture :', err.message);
    }
}

function saveDb() {
    saveQueue = saveQueue.then(() => {
        writeDbSyncNow();
    }).catch((err) => {
        console.error('[DB] Queue error :', err.message);
    });
    return saveQueue;
}

function getDb() {
    return db;
}

function exportDbSnapshot() {
    return Buffer.from(JSON.stringify(db), 'utf8').toString('base64');
}

async function importDbSnapshot(base64Str) {
    const clean = String(base64Str || '').replace(/```/g, '').trim();
    if (!clean) throw new Error('Snapshot vide.');
    const jsonText = Buffer.from(clean, 'base64').toString('utf8');
    const parsed = JSON.parse(jsonText);
    db = normalizeDb(parsed);
    await saveDb();
    return db;
}
function resetEconomyKeepConfigs() {
    db = {
        users: {},
        cryptos: JSON.parse(JSON.stringify(DEFAULT_CRYPTOS)),
        casinoCategories: { ...(db.casinoCategories || {}) },
        casinoVoiceChannels: { ...(db.casinoVoiceChannels || {}) },
        casinoRoles: { ...(db.casinoRoles || {}) },
        owners: Array.isArray(db.owners) ? [...db.owners] : []
    };
    return saveDb();
}

function getUser(userId, discordUser = null) {
    const id = String(userId);
    let created = false;
    if (!db.users[id] || typeof db.users[id] !== 'object') {
        db.users[id] = {
            username: discordUser ? (discordUser.globalName || discordUser.username) : `Joueur_${id.slice(-4)}`,
            avatarUrl: discordUser ? discordUser.displayAvatarURL({ extension: 'png', size: 256 }) : null,
            cash: 0,
            bank: 0,
            crypto: { BTC: 0, ETH: 0, KYR: 0, SOL: 0 },
            buildings: [],
            stats: { wins: 0, losses: 0, wagered: 0, hacksSuccess: 0 },
            cooldowns: { work: 0, daily: 0, crime: 0, mine: 0, fish: 0, rob: 0, hack: 0, heist: 0 }
        };
        created = true;
    }
    const u = db.users[id];
    if (discordUser) {
        u.username = discordUser.globalName || discordUser.username || u.username;
        u.avatarUrl = discordUser.displayAvatarURL({ extension: 'png', size: 256 });
    }
    if (!u.username) u.username = `Joueur_${id.slice(-4)}`;
    if (!Number.isFinite(u.cash) || u.cash < 0) u.cash = 0;
    if (!Number.isFinite(u.bank) || u.bank < 0) u.bank = 0;
    if (!u.crypto || typeof u.crypto !== 'object') u.crypto = {};
    for (const s of ['BTC', 'ETH', 'KYR', 'SOL']) {
        if (!Number.isFinite(u.crypto[s]) || u.crypto[s] < 0) u.crypto[s] = 0;
    }
    if (!Array.isArray(u.buildings)) u.buildings = [];
    if (!u.stats || typeof u.stats !== 'object') u.stats = { wins: 0, losses: 0, wagered: 0, hacksSuccess: 0 };
    u.stats.wins = Math.max(0, Math.floor(Number(u.stats.wins) || 0));
    u.stats.losses = Math.max(0, Math.floor(Number(u.stats.losses) || 0));
    u.stats.wagered = Math.max(0, Math.floor(Number(u.stats.wagered) || 0));
    u.stats.hacksSuccess = Math.max(0, Math.floor(Number(u.stats.hacksSuccess) || 0));
    if (!u.cooldowns || typeof u.cooldowns !== 'object') u.cooldowns = {};
    for (const k of ['work', 'daily', 'crime', 'mine', 'fish', 'rob', 'hack', 'heist']) {
        if (!Number.isFinite(u.cooldowns[k]) || u.cooldowns[k] < 0) u.cooldowns[k] = 0;
    }
    if (created) saveDb();
    return u;
}

async function withLock(key, fn) {
    const k = String(key);
    if (busyLocks.has(k)) return { locked: true, value: null };
    busyLocks.add(k);
    try {
        const value = await fn();
        return { locked: false, value };
    } finally {
        busyLocks.delete(k);
    }
}

function parseAmount(raw, maxAvailable) {
    if (raw === undefined || raw === null) return null;
    const str = String(raw).trim().toLowerCase().replace(/\s+/g, '').replace(',', '.');
    if (!str) return null;
    const maxSafe = Math.max(0, Math.floor(Number(maxAvailable) || 0));
    if (str === 'all' || str === 'max' || str === 'tout') return maxSafe > 0 ? maxSafe : null;
    const kMatch = str.match(/^(\d+(?:\.\d+)?)k$/);
    if (kMatch) {
        const v = Math.floor(Number(kMatch[1]) * 1000);
        return Number.isSafeInteger(v) && v > 0 ? v : null;
    }
    if (!/^\d+$/.test(str)) return null;
    const n = Number(str);
    return Number.isSafeInteger(n) && n > 0 ? n : null;
}

function parseDecimalAmount(raw, maxAvailable) {
    if (raw === undefined || raw === null) return null;
    const str = String(raw).trim().toLowerCase().replace(/\s+/g, '').replace(',', '.');
    if (!str) return null;
    const maxVal = Math.max(0, Number(maxAvailable) || 0);
    if (str === 'all' || str === 'max' || str === 'tout') return maxVal > 0 ? Number(maxVal.toFixed(6)) : null;
    if (!/^\d+(\.\d+)?$/.test(str)) return null;
    const v = Number(str);
    return Number.isFinite(v) && v > 0 ? Number(v.toFixed(6)) : null;
}

function parseDurationMs(raw) {
    if (!raw) return null;
    const m = String(raw).trim().toLowerCase().match(/^(\d+)(s|m|h)$/);
    if (!m) return null;
    const amt = parseInt(m[1], 10);
    if (!Number.isFinite(amt) || amt <= 0) return null;
    const mult = m[2] === 'h' ? 3600000 : m[2] === 'm' ? 60000 : 1000;
    const ms = amt * mult;
    return ms >= 10000 && ms <= 86400000 ? ms : null;
}

function randInt(min, max) {
    return Math.floor(Math.random() * (Math.floor(max) - Math.ceil(min) + 1)) + Math.ceil(min);
}

function formatMoney(v) {
    return `${Math.floor(Number(v) || 0).toLocaleString('fr-FR')} ${CURRENCY}`;
}

function formatCooldown(ms) {
    const sec = Math.max(0, Math.ceil((Number(ms) || 0) / 1000));
    const h = Math.floor(sec / 3600);
    const m = Math.floor((sec % 3600) / 60);
    const s = sec % 60;
    if (h > 0) return `${h}h ${m}m ${s}s`;
    if (m > 0) return `${m}m ${s}s`;
    return `${s}s`;
}

module.exports = {
    DATA_DIR,
    DATA_FILE,
    loadDbSync,
    saveDb,
    getDb,
    exportDbSnapshot,
    importDbSnapshot,
    resetEconomyKeepConfigs,
    getUser,
    withLock,
    parseAmount,
    parseDecimalAmount,
    parseDurationMs,
    randInt,
    formatMoney,
    formatCooldown
};
