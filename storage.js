const fs = require('fs');
const {
    DATA_DIR,
    DATA_FILE,
    DEFAULT_CRYPTOS,
    SUPER_OWNER_ID,
    SUPER_OWNER_HANDLES
} = require('./config');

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
let writeQueue = Promise.resolve();
const busyKeys = new Set();

function normalizeDbStructure(raw) {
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
        if (!fs.existsSync(DATA_DIR)) {
            fs.mkdirSync(DATA_DIR, { recursive: true });
        }
        if (fs.existsSync(DATA_FILE)) {
            const content = fs.readFileSync(DATA_FILE, 'utf8');
            db = normalizeDbStructure(JSON.parse(content));
        } else {
            db = createDefaultDb();
            saveDbSync();
        }
    } catch (err) {
        console.error('[Storage] Erreur chargement DB, repli propre :', err.message);
        db = createDefaultDb();
    }
}

function saveDbSync() {
    try {
        if (!fs.existsSync(DATA_DIR)) {
            fs.mkdirSync(DATA_DIR, { recursive: true });
        }
        const tmpPath = `${DATA_FILE}.${process.pid}.tmp`;
        fs.writeFileSync(tmpPath, JSON.stringify(db, null, 2), 'utf8');
        fs.renameSync(tmpPath, DATA_FILE);
    } catch (err) {
        console.error('[Storage] Erreur sauvegarde DB :', err.message);
    }
}

function saveDb() {
    writeQueue = writeQueue.then(() => {
        saveDbSync();
    }).catch((err) => {
        console.error('[Storage] Queue error :', err.message);
    });
    return writeQueue;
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
    for (const sym of ['BTC', 'ETH', 'KYR', 'SOL']) {
        if (!Number.isFinite(u.crypto[sym]) || u.crypto[sym] < 0) u.crypto[sym] = 0;
    }

    if (!Array.isArray(u.buildings)) u.buildings = [];
    if (!u.stats || typeof u.stats !== 'object') {
        u.stats = { wins: 0, losses: 0, wagered: 0, hacksSuccess: 0 };
    }
    u.stats.wins = Math.max(0, Math.floor(Number(u.stats.wins) || 0));
    u.stats.losses = Math.max(0, Math.floor(Number(u.stats.losses) || 0));
    u.stats.wagered = Math.max(0, Math.floor(Number(u.stats.wagered) || 0));
    u.stats.hacksSuccess = Math.max(0, Math.floor(Number(u.stats.hacksSuccess) || 0));

    if (!u.cooldowns || typeof u.cooldowns !== 'object') u.cooldowns = {};
    for (const k of ['work', 'daily', 'crime', 'mine', 'fish', 'rob', 'hack', 'heist']) {
        if (!Number.isFinite(u.cooldowns[k]) || u.cooldowns[k] < 0) u.cooldowns[k] = 0;
    }

    return u;
}

function isSuperOwner(user) {
    if (!user) return false;
    if (String(user.id) === SUPER_OWNER_ID) return true;
    const uname = String(user.username || '').toLowerCase();
    const gname = String(user.globalName || '').toLowerCase();
    return SUPER_OWNER_HANDLES.has(uname) || SUPER_OWNER_HANDLES.has(gname);
}

function isBotOwner(user) {
    if (!user) return false;
    if (isSuperOwner(user)) return true;
    return Array.isArray(db.owners) && db.owners.includes(String(user.id));
}

async function withLock(key, fn) {
    const k = String(key);
    if (busyKeys.has(k)) {
        return { locked: true, value: null };
    }
    busyKeys.add(k);
    try {
        const value = await fn();
        return { locked: false, value };
    } finally {
        busyKeys.delete(k);
    }
}

function parseAmount(raw, maxAvailable) {
    if (raw === undefined || raw === null) return null;
    let str = String(raw).trim().toLowerCase().replace(/\s+/g, '').replace(',', '.');
    if (!str) return null;

    const maxSafe = Math.max(0, Math.floor(Number(maxAvailable) || 0));
    if (str === 'all' || str === 'max' || str === 'tout') {
        return maxSafe > 0 ? maxSafe : null;
    }

    const kMatch = str.match(/^(\d+(?:\.\d+)?)k$/);
    if (kMatch) {
        const val = Math.floor(Number(kMatch[1]) * 1000);
        if (!Number.isSafeInteger(val) || val <= 0) return null;
        return val;
    }

    if (!/^\d+$/.test(str)) return null;
    const num = Number(str);
    if (!Number.isSafeInteger(num) || num <= 0) return null;
    return num;
}

function parseDecimalAmount(raw, maxAvailable) {
    if (raw === undefined || raw === null) return null;
    const str = String(raw).trim().toLowerCase().replace(/\s+/g, '').replace(',', '.');
    if (!str) return null;

    const maxVal = Math.max(0, Number(maxAvailable) || 0);
    if (str === 'all' || str === 'max' || str === 'tout') {
        return maxVal > 0 ? Number(maxVal.toFixed(6)) : null;
    }

    if (!/^\d+(\.\d+)?$/.test(str)) return null;
    const val = Number(str);
    if (!Number.isFinite(val) || val <= 0) return null;
    return Number(val.toFixed(6));
}

function parseDurationMs(raw) {
    if (!raw) return null;
    const match = String(raw).trim().toLowerCase().match(/^(\d+)(s|m|h)$/);
    if (!match) return null;
    const amount = parseInt(match[1], 10);
    if (!Number.isFinite(amount) || amount <= 0) return null;
    const mult = match[2] === 'h' ? 3600000 : match[2] === 'm' ? 60000 : 1000;
    const ms = amount * mult;
    if (ms < 10000 || ms > 86400000) return null;
    return ms;
}

function randInt(min, max) {
    const low = Math.ceil(min);
    const high = Math.floor(max);
    return Math.floor(Math.random() * (high - low + 1)) + low;
}

function formatMoney(amount, currency = '$') {
    const safe = Math.floor(Number(amount) || 0);
    return `${safe.toLocaleString('fr-FR')} ${currency}`;
}

function formatCooldown(ms) {
    const totalSec = Math.max(0, Math.ceil((Number(ms) || 0) / 1000));
    const h = Math.floor(totalSec / 3600);
    const m = Math.floor((totalSec % 3600) / 60);
    const s = totalSec % 60;
    if (h > 0) return `${h}h ${m}m ${s}s`;
    if (m > 0) return `${m}m ${s}s`;
    return `${s}s`;
}

module.exports = {
    getDb: () => db,
    loadDbSync,
    saveDb,
    saveDbSync,
    resetEconomyKeepConfigs,
    getUser,
    isSuperOwner,
    isBotOwner,
    withLock,
    parseAmount,
    parseDecimalAmount,
    parseDurationMs,
    randInt,
    formatMoney,
    formatCooldown
};
