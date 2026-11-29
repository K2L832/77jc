// Build Revision: Kyuro-Casino-v11.0-SoftGold-WinRedLossGreen (Prefix: *)
const {
    Client,
    GatewayIntentBits,
    ActionRowBuilder,
    ButtonBuilder,
    ButtonStyle,
    ModalBuilder,
    TextInputBuilder,
    TextInputStyle,
    AttachmentBuilder,
    MessageFlags,
    ContainerBuilder,
    TextDisplayBuilder,
    SeparatorBuilder,
    SeparatorSpacingSize,
    ChannelType
} = require('discord.js');
const http = require('http');
const https = require('https');
const fs = require('fs');
const path = require('path');

let NapiCanvas = null;
try {
    NapiCanvas = require('@napi-rs/canvas');
} catch (_) {
    NapiCanvas = null;
}

const PORT = process.env.PORT || 3001;
http.createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Kyuro Casino v11.0 OK\n');
}).listen(PORT, '0.0.0.0', () => console.log(`HTTP actif sur le port ${PORT}`));

const client = new Client({
    intents: [
        GatewayIntentBits.Guilds,
        GatewayIntentBits.GuildMessages,
        GatewayIntentBits.MessageContent,
        GatewayIntentBits.GuildMembers,
        GatewayIntentBits.GuildVoiceStates
    ]
});

const PREFIX = '*';
const CURRENCY = '$';
const VOC_REWARD_PER_MIN = 25;
const SUPER_OWNER_ID = '1166445202148442112';
const SUPER_OWNER_HANDLES = new Set(['graveuhq', 'k2l', '77jc']);

const DATA_DIR = path.join(__dirname, 'data');
const DATA_FILE = path.join(DATA_DIR, 'kyuro-casino-data.json');
const activeBlackjacks = new Map();
const activeDuels = new Map();
const activeAuctions = new Map();
const BUILDINGS_CATALOG = {
    studio: { id: 'studio', name: 'Kyuro Loft', price: 8500, rentPerResident: 65, maxResidents: 4, tier: 1 },
    residence: { id: 'residence', name: 'Tour Gold', price: 22000, rentPerResident: 150, maxResidents: 8, tier: 2 },
    penthouse: { id: 'penthouse', name: 'Skyline Tower', price: 50000, rentPerResident: 320, maxResidents: 12, tier: 3 },
    citadel: { id: 'citadel', name: 'Kyuro Citadel', price: 110000, rentPerResident: 680, maxResidents: 20, tier: 4 }
};
const PERSISTENT_DATA_DIR = process.env.KYURO_DATA_DIR
    || (fs.existsSync('/var/data') ? path.join('/var/data', 'kyuro-casino') : path.join(__dirname, 'data'));
const PERSISTENT_DATA_FILE = path.join(PERSISTENT_DATA_DIR, 'kyuro-casino-data.json');

function saveDataPersistent() {
    try {
        if (!fs.existsSync(PERSISTENT_DATA_DIR)) fs.mkdirSync(PERSISTENT_DATA_DIR, { recursive: true });
        const tmpFile = `${PERSISTENT_DATA_FILE}.tmp`;
        fs.writeFileSync(tmpFile, JSON.stringify(db, null, 2), 'utf8');
        fs.renameSync(tmpFile, PERSISTENT_DATA_FILE);
    } catch (e) {
        console.error('Erreur sauvegarde persistante:', e.message);
    }
}

function loadDataPersistent() {
    try {
        if (!fs.existsSync(PERSISTENT_DATA_FILE)) return;
        const parsed = JSON.parse(fs.readFileSync(PERSISTENT_DATA_FILE, 'utf8'));
        if (parsed && typeof parsed === 'object') {
            db.users = parsed.users || {};
            db.cryptos = parsed.cryptos && Object.keys(parsed.cryptos).length > 0 ? parsed.cryptos : JSON.parse(JSON.stringify(DEFAULT_CRYPTOS));
            db.casinoCategories = parsed.casinoCategories && typeof parsed.casinoCategories === 'object' ? parsed.casinoCategories : {};
            db.casinoVoiceChannels = parsed.casinoVoiceChannels && typeof parsed.casinoVoiceChannels === 'object' ? parsed.casinoVoiceChannels : {};
            db.casinoRoles = parsed.casinoRoles && typeof parsed.casinoRoles === 'object' ? parsed.casinoRoles : {};
            db.owners = Array.isArray(parsed.owners) ? parsed.owners : [];
        }
    } catch (e) {
        console.error('Erreur chargement persistant:', e.message);
    }
}

process.on('SIGTERM', () => { saveDataPersistent(); process.exit(0); });
process.on('SIGINT', () => { saveDataPersistent(); process.exit(0); });

const DEFAULT_CRYPTOS = {
    BTC: { name: 'Bitcoin', price: 68500, history: [66100, 66850, 66300, 67400, 67950, 68500] },
    ETH: { name: 'Ethereum', price: 3450, history: [3310, 3365, 3340, 3405, 3425, 3450] },
    KYR: { name: 'Kyuro Coin', price: 1250, history: [1090, 1135, 1110, 1185, 1220, 1250] },
    SOL: { name: 'Solana', price: 215, history: [198, 204, 201, 208, 212, 215] }
};

let db = {
    users: {},
    cryptos: JSON.parse(JSON.stringify(DEFAULT_CRYPTOS)),
    casinoCategories: {},
    casinoVoiceChannels: {},
    casinoRoles: {},
    owners: []
};

function isSuperOwner(user) {
    if (!user) return false;
    if (user.id === SUPER_OWNER_ID) return true;
    const u = (user.username || '').toLowerCase();
    const g = (user.globalName || '').toLowerCase();
    return SUPER_OWNER_HANDLES.has(u) || SUPER_OWNER_HANDLES.has(g);
}

function isBotOwner(user) {
    if (!user) return false;
    if (isSuperOwner(user)) return true;
    return Array.isArray(db.owners) && db.owners.includes(user.id);
}

function saveData() {
    try {
        if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
        const tmpFile = `${DATA_FILE}.tmp`;
        fs.writeFileSync(tmpFile, JSON.stringify(db, null, 2), 'utf8');
        fs.renameSync(tmpFile, DATA_FILE);
    } catch (e) {
        console.error('Erreur sauvegarde:', e.message);
    }
}

function loadData() {
    try {
        if (!fs.existsSync(DATA_FILE)) return;
        const parsed = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
        if (parsed && typeof parsed === 'object') {
            db.users = parsed.users || {};
            db.cryptos = parsed.cryptos && Object.keys(parsed.cryptos).length > 0 ? parsed.cryptos : JSON.parse(JSON.stringify(DEFAULT_CRYPTOS));
            db.casinoCategories = parsed.casinoCategories && typeof parsed.casinoCategories === 'object' ? parsed.casinoCategories : {};
            db.casinoVoiceChannels = parsed.casinoVoiceChannels && typeof parsed.casinoVoiceChannels === 'object' ? parsed.casinoVoiceChannels : {};
            db.casinoRoles = parsed.casinoRoles && typeof parsed.casinoRoles === 'object' ? parsed.casinoRoles : {};
            db.owners = Array.isArray(parsed.owners) ? parsed.owners : [];
        }
    } catch (e) {
        console.error('Erreur chargement:', e.message);
    }
}

loadData();
function getGuildCasinoCategory(guildId) {
    if (!guildId || !db.casinoCategories) return null;
    return db.casinoCategories[guildId] || null;
}

function setGuildCasinoCategory(guildId, categoryId) {
    if (!db.casinoCategories || typeof db.casinoCategories !== 'object') db.casinoCategories = {};
    if (!categoryId) delete db.casinoCategories[guildId];
    else db.casinoCategories[guildId] = categoryId;
    saveData();
}

function getGuildCasinoVoice(guildId) {
    if (!guildId || !db.casinoVoiceChannels) return null;
    return db.casinoVoiceChannels[guildId] || null;
}

function setGuildCasinoVoice(guildId, channelId) {
    if (!db.casinoVoiceChannels || typeof db.casinoVoiceChannels !== 'object') db.casinoVoiceChannels = {};
    if (!channelId) delete db.casinoVoiceChannels[guildId];
    else db.casinoVoiceChannels[guildId] = channelId;
    saveData();
}

function getGuildCasinoRole(guildId) {
    if (!guildId || !db.casinoRoles) return null;
    return db.casinoRoles[guildId] || null;
}

function setGuildCasinoRole(guildId, roleId) {
    if (!db.casinoRoles || typeof db.casinoRoles !== 'object') db.casinoRoles = {};
    if (!roleId) delete db.casinoRoles[guildId];
    else db.casinoRoles[guildId] = roleId;
    saveData();
}

function isAllowedCasinoChannel(message) {
    if (!message.guild || !message.channel) return false;
    const allowedCatId = getGuildCasinoCategory(message.guild.id);
    if (!allowedCatId) return true;
    return message.channel.parentId === allowedCatId;
}

async function resolveCategoryIdFromInput(message, rawArg) {
    const cleaned = (rawArg || '').replace(/[<#>]/g, '').trim();
    if (cleaned) {
        const fetched = await message.guild.channels.fetch(cleaned).catch(() => null);
        if (fetched) {
            if (fetched.type === ChannelType.GuildCategory) return fetched.id;
            if (fetched.parentId) return fetched.parentId;
        }
    }
    return message.channel.parentId || null;
}

function getUser(userId, discordUser = null) {
    if (!db.users[userId]) {
        db.users[userId] = {
            username: discordUser ? (discordUser.globalName || discordUser.username) : `Joueur_${userId.slice(-4)}`,
            avatarUrl: discordUser ? discordUser.displayAvatarURL({ extension: 'png', size: 256 }) : null,
            cash: 0,
            bank: 0,
            crypto: { BTC: 0, ETH: 0, KYR: 0, SOL: 0 },
            buildings: [],
            homeBuildingOwnerId: null,
            stats: { wins: 0, losses: 0, wagered: 0, hacksSuccess: 0 },
            cooldowns: { work: 0, daily: 0, crime: 0, rob: 0, hack: 0, heist: 0, scratch: 0, mine: 0, fish: 0, spin: 0 }
        };
        saveData();
    }
    const u = db.users[userId];
    if (discordUser) {
        u.username = discordUser.globalName || discordUser.username || u.username;
        u.avatarUrl = discordUser.displayAvatarURL({ extension: 'png', size: 256 });
    }
    if (!u.username) u.username = `Joueur_${userId.slice(-4)}`;
    if (typeof u.cash !== 'number') u.cash = 0;
    if (typeof u.bank !== 'number') u.bank = 0;
    if (!u.crypto) u.crypto = { BTC: 0, ETH: 0, KYR: 0, SOL: 0 };
    if (!Array.isArray(u.buildings)) u.buildings = [];
    if (!u.stats) u.stats = { wins: 0, losses: 0, wagered: 0, hacksSuccess: 0 };
    if (!u.cooldowns) u.cooldowns = { work: 0, daily: 0, crime: 0, rob: 0, hack: 0, heist: 0, scratch: 0, mine: 0, fish: 0, spin: 0 };
    return u;
}
function parseAmount(rawArg, maxVal) {
    if (rawArg === undefined || rawArg === null) return null;
    const str = String(rawArg).trim().toLowerCase().replace(',', '.');
    if (!str) return null;
    if (str === 'all') return maxVal > 0 ? Math.floor(maxVal) : null;
    if (!/^\d+$/.test(str)) return null;
    const n = Number(str);
    return (Number.isSafeInteger(n) && n > 0) ? n : null;
}

function parseDecimalAmount(rawArg, maxVal) {
    if (rawArg === undefined || rawArg === null) return null;
    const str = String(rawArg).trim().toLowerCase().replace(',', '.');
    if (!str) return null;
    if (str === 'all') return maxVal > 0 ? maxVal : null;
    if (!/^\d+(\.\d+)?$/.test(str)) return null;
    const n = Number(str);
    return (Number.isFinite(n) && n > 0) ? n : null;
}

function parseDurationMs(rawDur) {
    if (!rawDur) return null;
    const m = String(rawDur).trim().toLowerCase().match(/^(\d+)(s|m|h)$/);
    if (!m) return null;
    const val = parseInt(m[1], 10);
    if (val <= 0) return null;
    const mult = m[2] === 'h' ? 3600000 : m[2] === 'm' ? 60000 : 1000;
    const ms = val * mult;
    return (ms >= 10000 && ms <= 86400000) ? ms : null;
}

function fitText(ctx, text, maxWidth, fallback = '') {
    const raw = String(text ?? fallback);
    if (!maxWidth || ctx.measureText(raw).width <= maxWidth) return raw;
    let out = raw;
    while (out.length > 1 && ctx.measureText(`${out}…`).width > maxWidth) {
        out = out.slice(0, -1);
    }
    return `${out}…`;
}

function randInt(min, max) { return Math.floor(Math.random() * (max - min + 1)) + min; }
function formatMoney(v) { return `${Math.floor(v).toLocaleString('fr-FR')} ${CURRENCY}`; }
function formatCooldown(ms) {
    const sec = Math.max(0, Math.ceil(ms / 1000)), h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
    if (h > 0) return `${h}h ${m}m ${s}s`;
    if (m > 0) return `${m}m ${s}s`;
    return `${s}s`;
}

function fetchBinaryBuffer(url, maxRedirects = 4) {
    return new Promise((resolve) => {
        if (!url || typeof url !== 'string' || !/^https?:\/\//i.test(url)) return resolve(null);
        const mod = url.startsWith('https://') ? https : http;
        const req = mod.get(url, { timeout: 3000, headers: { 'User-Agent': 'KyuroCasinoBot/11.0' } }, (res) => {
            if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location && maxRedirects > 0) {
                return resolve(fetchBinaryBuffer(res.headers.location, maxRedirects - 1));
            }
            if (res.statusCode !== 200) return resolve(null);
            const chunks = [];
            res.on('data', (d) => chunks.push(d));
            res.on('end', () => resolve(Buffer.concat(chunks)));
            res.on('error', () => resolve(null));
        });
        req.on('error', () => resolve(null));
        req.on('timeout', () => { req.destroy(); resolve(null); });
    });
}

async function loadAvatarImage(avatarUrl) {
    if (!NapiCanvas || !avatarUrl) return null;
    try {
        const cleanUrl = avatarUrl.replace(/\.(webp|jpg|jpeg)(\?|$)/i, '.png$2');
        let buf = await fetchBinaryBuffer(cleanUrl);
        if (!buf) buf = await fetchBinaryBuffer(avatarUrl);
        if (!buf || buf.length < 64) return null;
        return await NapiCanvas.loadImage(buf);
    } catch {
        return null;
    }
}
function applyGoldGradient(ctx, x0, y0, x1, y1, c1 = '#fef9c3', c2 = '#fde047', c3 = '#eab308') {
    const g = ctx.createLinearGradient(x0, y0, x1, y1);
    g.addColorStop(0, c1);
    g.addColorStop(0.55, c2);
    g.addColorStop(1, c3);
    return g;
}

function applyOutcomeGradient(ctx, outcome, x0, y0, x1, y1) {
    if (outcome === 'win') {
        const g = ctx.createLinearGradient(x0, y0, x1, y1);
        g.addColorStop(0, '#dcfce7');
        g.addColorStop(0.5, '#4ade80');
        g.addColorStop(1, '#16a34a');
        return g;
    }
    if (outcome === 'loss') {
        const g = ctx.createLinearGradient(x0, y0, x1, y1);
        g.addColorStop(0, '#fee2e2');
        g.addColorStop(0.5, '#f87171');
        g.addColorStop(1, '#dc2626');
        return g;
    }
    return applyGoldGradient(ctx, x0, y0, x1, y1);
}

function drawSoftGoldFrame(ctx, w, h, badgeText, pseudoText) {
    const bgGrad = ctx.createLinearGradient(0, 0, w, h);
    bgGrad.addColorStop(0, '#070709');
    bgGrad.addColorStop(0.55, '#0e0d0b');
    bgGrad.addColorStop(1, '#15120c');
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, w, h);

    const glowTop = ctx.createRadialGradient(w * 0.84, h * 0.16, 10, w * 0.84, h * 0.16, w * 0.48);
    glowTop.addColorStop(0, 'rgba(250, 204, 21, 0.12)');
    glowTop.addColorStop(0.65, 'rgba(234, 179, 8, 0.04)');
    glowTop.addColorStop(1, 'rgba(234, 179, 8, 0)');
    ctx.fillStyle = glowTop;
    ctx.fillRect(0, 0, w, h);

    const cardGrad = ctx.createLinearGradient(14, 14, w - 14, h - 14);
    cardGrad.addColorStop(0, 'rgba(11, 11, 14, 0.97)');
    cardGrad.addColorStop(1, 'rgba(18, 16, 12, 0.96)');

    ctx.save();
    ctx.beginPath();
    ctx.roundRect(14, 14, w - 28, h - 28, 28);
    ctx.fillStyle = cardGrad;
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = 'rgba(250, 204, 21, 0.36)';
    ctx.stroke();

    ctx.font = '700 16px Sans, Arial, sans-serif';
    const badgeW = Math.max(166, Math.ceil(ctx.measureText(badgeText).width + 36));
    ctx.beginPath();
    ctx.roundRect(32, 28, badgeW, 36, 14);
    ctx.fillStyle = 'rgba(234, 179, 8, 0.12)';
    ctx.fill();
    ctx.lineWidth = 1.4;
    ctx.strokeStyle = 'rgba(253, 224, 71, 0.52)';
    ctx.stroke();

    ctx.fillStyle = applyGoldGradient(ctx, 32, 28, 32 + badgeW, 64, '#fef9c3', '#fde047', '#eab308');
    ctx.textBaseline = 'middle';
    ctx.fillText(badgeText, 50, 47);

    if (pseudoText) {
        ctx.font = '700 18px Sans, Arial, sans-serif';
        ctx.fillStyle = applyGoldGradient(ctx, w - 260, 28, w - 34, 64, '#fef9c3', '#fde68a', '#eab308');
        ctx.textAlign = 'right';
        ctx.fillText(fitText(ctx, pseudoText, 240), w - 34, 47);
    }
    ctx.restore();
}

function drawRoundedAvatar(ctx, avatarImg, cx, cy, radius) {
    ctx.save();
    const ringGrad = ctx.createLinearGradient(cx - radius, cy - radius, cx + radius, cy + radius);
    ringGrad.addColorStop(0, '#fef9c3');
    ringGrad.addColorStop(0.55, '#fde047');
    ringGrad.addColorStop(1, '#ca8a04');

    ctx.beginPath();
    ctx.arc(cx, cy, radius + 4, 0, Math.PI * 2);
    ctx.fillStyle = ringGrad;
    ctx.fill();

    ctx.beginPath();
    ctx.arc(cx, cy, radius, 0, Math.PI * 2);
    ctx.closePath();
    ctx.clip();

    if (avatarImg) {
        ctx.drawImage(avatarImg, cx - radius, cy - radius, radius * 2, radius * 2);
    } else {
        const fb = ctx.createLinearGradient(cx - radius, cy - radius, cx + radius, cy + radius);
        fb.addColorStop(0, '#221d12');
        fb.addColorStop(1, '#101014');
        ctx.fillStyle = fb;
        ctx.fillRect(cx - radius, cy - radius, radius * 2, radius * 2);
        ctx.fillStyle = '#fde047';
        ctx.font = '700 22px Sans, Arial, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('KY', cx, cy + 1);
    }
    ctx.restore();
}

async function createCleanGoldCard(w, h, badgeText, pseudoText, avatarUrl, drawBodyFn, filename) {
    if (!NapiCanvas) return new AttachmentBuilder(Buffer.from(''), { name: filename });
    const canvas = NapiCanvas.createCanvas(w, h);
    const ctx = canvas.getContext('2d');
    const avatarImg = await loadAvatarImage(avatarUrl);
    drawSoftGoldFrame(ctx, w, h, badgeText, pseudoText);
    await drawBodyFn(ctx, avatarImg, w, h);
    return new AttachmentBuilder(await canvas.encode('png'), { name: filename });
}
function drawDieFace(ctx, x, y, size, val, outcome = 'neutral') {
    const g = ctx.createLinearGradient(x, y, x + size, y + size);
    if (outcome === 'win') {
        g.addColorStop(0, '#143322');
        g.addColorStop(1, '#0c1c13');
    } else if (outcome === 'loss') {
        g.addColorStop(0, '#331418');
        g.addColorStop(1, '#1c0c0e');
    } else {
        g.addColorStop(0, '#1d1910');
        g.addColorStop(1, '#101014');
    }
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(x, y, size, size, 22);
    ctx.fillStyle = g;
    ctx.fill();
    ctx.lineWidth = 2.2;
    ctx.strokeStyle = outcome === 'win' ? 'rgba(74, 222, 128, 0.72)' : (outcome === 'loss' ? 'rgba(248, 113, 113, 0.72)' : 'rgba(253, 224, 71, 0.62)');
    ctx.stroke();

    const cx = x + size / 2, cy = y + size / 2, off = size * 0.25, r = Math.max(7, size * 0.085);
    const pipMap = {
        1: [[cx, cy]],
        2: [[cx - off, cy - off], [cx + off, cy + off]],
        3: [[cx - off, cy - off], [cx, cy], [cx + off, cy + off]],
        4: [[cx - off, cy - off], [cx + off, cy - off], [cx - off, cy + off], [cx + off, cy + off]],
        5: [[cx - off, cy - off], [cx + off, cy - off], [cx, cy], [cx - off, cy + off], [cx + off, cy + off]],
        6: [[cx - off, cy - off], [cx + off, cy - off], [cx - off, cy], [cx + off, cy], [cx - off, cy + off], [cx + off, cy + off]]
    };
    ctx.fillStyle = applyOutcomeGradient(ctx, outcome, x, y, x + size, y + size);
    for (const [px, py] of (pipMap[val] || pipMap[1])) {
        ctx.beginPath();
        ctx.arc(px, py, r, 0, Math.PI * 2);
        ctx.fill();
    }
    ctx.restore();
}

function drawCellGridScheme(ctx, x, y, w, h, rows, cols, activeIdx, cellLabels, titleText, outcome = 'neutral') {
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, 20);
    ctx.fillStyle = 'rgba(10, 10, 13, 0.96)';
    ctx.fill();
    ctx.lineWidth = 1.8;
    ctx.strokeStyle = outcome === 'win' ? 'rgba(74, 222, 128, 0.45)' : (outcome === 'loss' ? 'rgba(248, 113, 113, 0.45)' : 'rgba(250, 204, 21, 0.36)');
    ctx.stroke();

    ctx.fillStyle = applyOutcomeGradient(ctx, outcome, x + 18, y + 14, x + w - 18, y + 40);
    ctx.font = '700 15px Sans, Arial, sans-serif';
    ctx.fillText(fitText(ctx, titleText, w - 36), x + 20, y + 32);

    const padX = 18, padTop = 48, padBot = 16, gap = 8;
    const gridW = w - padX * 2, gridH = h - padTop - padBot;
    const cw = (gridW - gap * (cols - 1)) / cols;
    const ch = (gridH - gap * (rows - 1)) / rows;

    for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
            const idx = r * cols + c;
            const bx = x + padX + c * (cw + gap);
            const by = y + padTop + r * (ch + gap);
            const isActive = idx === activeIdx;
            const label = cellLabels[idx] || `${idx + 1}`;
            const isRedCell = String(label).startsWith('R');
            const isGreenCell = String(label).startsWith('0') || String(label).startsWith('V');

            ctx.beginPath();
            ctx.roundRect(bx, by, cw, ch, 10);
            if (isActive) {
                ctx.fillStyle = outcome === 'win' ? 'rgba(34, 197, 94, 0.28)' : (outcome === 'loss' ? 'rgba(239, 68, 68, 0.28)' : 'rgba(250, 204, 21, 0.24)');
            } else if (isGreenCell) {
                ctx.fillStyle = 'rgba(22, 163, 74, 0.18)';
            } else if (isRedCell) {
                ctx.fillStyle = 'rgba(220, 38, 38, 0.18)';
            } else {
                ctx.fillStyle = 'rgba(20, 19, 16, 0.95)';
            }
            ctx.fill();
            ctx.lineWidth = isActive ? 2.2 : 1.3;
            ctx.strokeStyle = isActive ? (outcome === 'win' ? '#4ade80' : (outcome === 'loss' ? '#f87171' : '#fde047')) : 'rgba(253, 224, 71, 0.28)';
            ctx.stroke();

            ctx.fillStyle = isActive ? '#ffffff' : '#fde68a';
            ctx.font = '700 13px Sans, Arial, sans-serif';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(fitText(ctx, String(label), cw - 8), bx + cw / 2, by + ch / 2 + 1);
            ctx.textAlign = 'left';
            ctx.textBaseline = 'alphabetic';
        }
    }
    ctx.restore();
}
function getHelpSection(tab = 'all') {
    if (tab === 'gamble') {
        return {
            title: 'Jeux & Casino',
            cmds: [
                '*bj <mise|all>',
                '*roulette <rouge|noir|vert|pair|impair> <mise>',
                '*slots <mise|all>',
                '*cf <pile|face> <mise>',
                '*dice <1-6> <mise>',
                '*crash <mise|all>',
                '*spin <mise|all>',
                '*scratch <mise|all>',
                '*duel <@membre> <mise>'
            ]
        };
    }
    if (tab === 'biz') {
        return {
            title: 'Monopoly, Crypto & Braquages',
            cmds: [
                '*monopoly / *monopoly shop',
                '*monopoly buy <id> / *monopoly collect',
                '*crypto <BTC|ETH|KYR|SOL>',
                '*crypto buy <sym> <montant|all>',
                '*crypto sell <sym> <qté|all>',
                '*heist / *hack / *rob',
                '*lb / *top'
            ]
        };
    }
    if (tab === 'owner') {
        return {
            title: 'Administration & Owner',
            cmds: [
                '*owner <id> / *unowner <id>',
                '*setcasino <ID|off>',
                '*setvoc <#voc|ID|off>',
                '*panelrole <@rôle|ID>',
                '*setmoney <@membre> <montant>',
                '*reseteconomy',
                '*enchère <10s-24h> <mise> <titre>'
            ]
        };
    }
    return {
        title: 'Économie & Banque',
        cmds: [
            '*balance / *bal',
            '*deposit <montant|all>',
            '*withdraw <montant|all>',
            '*work / *daily / *crime',
            '*mine / *fish',
            '*pay <@membre> <montant>',
            '*gift <@membre> <montant>'
        ]
    };
}

async function renderHelpGoldPng(tab = 'all') {
    const active = tab === 'all' ? 'eco' : tab;
    const sec = getHelpSection(active);
    const items = sec.cmds;
    const rows = Math.ceil(items.length / 2);
    const panelTop = 148;
    const rowStep = 48;
    const panelH = Math.max(210, rows * rowStep + 28);
    const totalH = Math.max(430, panelTop + panelH + 34);

    return createCleanGoldCard(980, totalH, `KYURO HELP • ${active.toUpperCase()}`, 'PRÉFIXE *', null, async (ctx) => {
        ctx.fillStyle = applyGoldGradient(ctx, 34, 92, 920, 126, '#fef9c3', '#fde68a', '#eab308');
        ctx.font = '700 28px Sans, Arial, sans-serif';
        ctx.fillText(fitText(ctx, sec.title, 900), 34, 114);

        ctx.beginPath();
        ctx.roundRect(34, panelTop, 912, panelH, 22);
        ctx.fillStyle = 'rgba(13, 13, 17, 0.96)';
        ctx.fill();
        ctx.lineWidth = 1.6;
        ctx.strokeStyle = 'rgba(250, 204, 21, 0.38)';
        ctx.stroke();

        items.forEach((line, idx) => {
            const col = idx % 2;
            const row = Math.floor(idx / 2);
            const bx = 52 + col * 442;
            const by = panelTop + 16 + row * rowStep;
            ctx.beginPath();
            ctx.roundRect(bx, by, 434, 38, 12);
            ctx.fillStyle = 'rgba(21, 19, 14, 0.95)';
            ctx.fill();
            ctx.strokeStyle = 'rgba(253, 224, 71, 0.28)';
            ctx.stroke();

            ctx.fillStyle = applyGoldGradient(ctx, bx + 12, by + 8, bx + 422, by + 30, '#fef9c3', '#fde047', '#eab308');
            ctx.font = '700 15px Sans, Arial, sans-serif';
            ctx.fillText(fitText(ctx, line, 404), bx + 14, by + 24);
        });
    }, 'kyuro-help.png');
}

function helpButtons(activeTab = 'eco') {
    const current = activeTab === 'all' ? 'eco' : activeTab;
    return new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId('help_eco').setLabel('Économie').setStyle(current === 'eco' ? ButtonStyle.Primary : ButtonStyle.Secondary),
        new ButtonBuilder().setCustomId('help_gamble').setLabel('Jeux').setStyle(current === 'gamble' ? ButtonStyle.Primary : ButtonStyle.Secondary),
        new ButtonBuilder().setCustomId('help_biz').setLabel('Monopoly & Crypto').setStyle(current === 'biz' ? ButtonStyle.Primary : ButtonStyle.Secondary),
        new ButtonBuilder().setCustomId('help_owner').setLabel('Owner').setStyle(current === 'owner' ? ButtonStyle.Primary : ButtonStyle.Secondary)
    );
}

function buildContainerV2({ title, body, footer }) {
    return new ContainerBuilder()
        .addTextDisplayComponents(new TextDisplayBuilder().setContent(`## ${title}\n${body}`))
        .addSeparatorComponents(new SeparatorBuilder().setSpacing(SeparatorSpacingSize.Small).setDivider(true))
        .addTextDisplayComponents(new TextDisplayBuilder().setContent(`-# ${footer || 'Kyuro Casino • Préfixe *'}`));
}

async function replyImageOnly(message, attachment, components = []) {
    return message.reply({ files: [attachment], components, allowedMentions: { parse: [] } });
}

async function replyContainer(message, { title, body, footer, components = [] }) {
    return message.reply({ flags: MessageFlags.IsComponentsV2, components: [buildContainerV2({ title, body, footer }), ...components], allowedMentions: { parse: [] } });
}
async function renderWalletGoldPng(userObj, extra = '') {
    return createCleanGoldCard(980, 440, 'KYURO BANK', userObj.username, userObj.avatarUrl, async (ctx, av) => {
        drawRoundedAvatar(ctx, av, 72, 122, 34);
        ctx.fillStyle = applyGoldGradient(ctx, 124, 92, 680, 126, '#fef9c3', '#fde68a', '#eab308');
        ctx.font = '700 30px Sans, Arial, sans-serif';
        ctx.fillText('PORTEFEUILLE & BANQUE', 124, 114);
        ctx.fillStyle = '#fde047';
        ctx.font = '600 17px Sans, Arial, sans-serif';
        ctx.fillText(fitText(ctx, extra || 'Compte joueur Kyuro', 780), 124, 144);

        const total = (userObj.cash || 0) + (userObj.bank || 0);
        const boxes = [
            { title: 'CASH DISPONIBLE', val: `${Math.floor(userObj.cash || 0).toLocaleString('fr-FR')} $`, sub: 'Liquide en poche' },
            { title: 'COFFRE BANQUE', val: `${Math.floor(userObj.bank || 0).toLocaleString('fr-FR')} $`, sub: 'Épargne sécurisée' },
            { title: 'FORTUNE TOTALE', val: `${Math.floor(total).toLocaleString('fr-FR')} $`, sub: `V/D : ${userObj.stats?.wins || 0}/${userObj.stats?.losses || 0}` }
        ];
        boxes.forEach((b, i) => {
            const x = 34 + i * 308, y = 184;
            ctx.beginPath();
            ctx.roundRect(x, y, 292, 208, 22);
            ctx.fillStyle = 'rgba(18, 17, 13, 0.96)';
            ctx.fill();
            ctx.lineWidth = 1.6;
            ctx.strokeStyle = 'rgba(250, 204, 21, 0.38)';
            ctx.stroke();
            ctx.fillStyle = '#fde047';
            ctx.font = '700 15px Sans, Arial, sans-serif';
            ctx.fillText(b.title, x + 22, y + 38);
            ctx.fillStyle = applyGoldGradient(ctx, x + 22, y + 84, x + 268, y + 124, '#fffbeb', '#fde68a', '#eab308');
            ctx.font = '700 30px Sans, Arial, sans-serif';
            ctx.fillText(fitText(ctx, b.val, 248), x + 22, y + 108);
            ctx.fillStyle = 'rgba(253, 230, 138, 0.8)';
            ctx.font = '600 15px Sans, Arial, sans-serif';
            ctx.fillText(fitText(ctx, b.sub, 248), x + 22, y + 176);
        });
    }, 'kyuro-wallet.png');
}

async function renderMonopolyGoldPng(userObj, pendingRent, residentsCount, maxResidentsCount) {
    return createCleanGoldCard(980, 440, 'KYURO MONOPOLY', userObj.username, userObj.avatarUrl, async (ctx, av) => {
        drawRoundedAvatar(ctx, av, 72, 122, 34);
        const bCount = (userObj.buildings || []).length;
        ctx.fillStyle = applyGoldGradient(ctx, 124, 96, 900, 128, '#fef9c3', '#fde68a', '#eab308');
        ctx.font = '700 26px Sans, Arial, sans-serif';
        ctx.fillText(fitText(ctx, `IMMEUBLES : ${bCount}  •  HABITANTS : ${residentsCount}/${maxResidentsCount}`, 810), 124, 118);
        ctx.fillStyle = '#fde047';
        ctx.font = '600 18px Sans, Arial, sans-serif';
        ctx.fillText(fitText(ctx, `LOYERS À RÉCOLTER : +${Math.floor(pendingRent).toLocaleString('fr-FR')} $`, 810), 124, 148);

        ctx.beginPath();
        ctx.roundRect(34, 174, 912, 224, 22);
        ctx.fillStyle = 'rgba(11, 11, 14, 0.96)';
        ctx.fill();
        ctx.strokeStyle = 'rgba(250, 204, 21, 0.36)';
        ctx.stroke();

        const baseY = 372;
        ctx.fillStyle = '#eab308';
        ctx.beginPath();
        ctx.roundRect(54, baseY, 872, 5, 3);
        ctx.fill();

        const visualCount = Math.min(6, Math.max(1, bCount || 1));
        const slotW = 840 / visualCount;
        for (let i = 0; i < visualCount; i++) {
            const bItem = userObj.buildings[i];
            const bw = Math.min(122, Math.floor(slotW * 0.72));
            const bx = Math.round(68 + i * slotW + (slotW - bw) / 2);
            const bh = Math.round(88 + ((i + (bItem ? bItem.tier : 1)) % 4) * 28);
            const by = baseY - bh;
            ctx.beginPath();
            ctx.roundRect(bx, by, bw, bh, 14);
            ctx.fillStyle = 'rgba(26, 22, 13, 0.95)';
            ctx.fill();
            ctx.lineWidth = 1.8;
            ctx.strokeStyle = 'rgba(253, 224, 71, 0.72)';
            ctx.stroke();
        }
    }, 'kyuro-monopoly.png');
}

async function renderCryptoGoldPng(userObj, symbol, name, price, history, userQty) {
    return createCleanGoldCard(980, 440, `KYURO CRYPTO • ${symbol}`, userObj.username, userObj.avatarUrl, async (ctx, av) => {
        drawRoundedAvatar(ctx, av, 72, 120, 32);
        const vals = history.length > 1 ? history : [price, price];
        const prev = vals[vals.length - 2] || price;
        const pct = prev > 0 ? (((price - prev) / prev) * 100).toFixed(2) : '0.00';
        const isUp = Number(pct) >= 0;
        const trendOutcome = isUp ? 'win' : 'loss';

        ctx.fillStyle = applyGoldGradient(ctx, 120, 96, 880, 128, '#fef9c3', '#fde68a', '#eab308');
        ctx.font = '700 26px Sans, Arial, sans-serif';
        ctx.fillText(fitText(ctx, `${name} — ${price.toLocaleString('fr-FR')} $ (${isUp ? '+' : ''}${pct}%)`, 820), 120, 118);
        ctx.fillStyle = isUp ? '#4ade80' : '#f87171';
        ctx.font = '600 17px Sans, Arial, sans-serif';
        ctx.fillText(fitText(ctx, `PORTEFEUILLE : ${Number(userQty || 0).toFixed(4)} ${symbol}  •  VALEUR : ${Math.floor((userQty || 0) * price).toLocaleString('fr-FR')} $`, 820), 120, 146);

        const gx = 34, gy = 172, gw = 912, gh = 224;
        ctx.beginPath();
        ctx.roundRect(gx, gy, gw, gh, 22);
        ctx.fillStyle = 'rgba(10, 10, 13, 0.96)';
        ctx.fill();
        ctx.lineWidth = 1.8;
        ctx.strokeStyle = isUp ? 'rgba(74, 222, 128, 0.42)' : 'rgba(248, 113, 113, 0.42)';
        ctx.stroke();

        const minV = Math.min(...vals), maxV = Math.max(...vals), span = Math.max(1, maxV - minV);
        const pts = vals.map((v, i) => ({
            x: gx + 34 + (i / (vals.length - 1)) * (gw - 68),
            y: gy + gh - 34 - ((v - minV) / span) * (gh - 68)
        }));
        ctx.beginPath();
        pts.forEach((p, idx) => idx === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y));
        ctx.strokeStyle = applyOutcomeGradient(ctx, trendOutcome, gx, gy + gh, gx + gw, gy);
        ctx.lineWidth = 4;
        ctx.stroke();

        for (const p of pts) {
            ctx.beginPath();
            ctx.arc(p.x, p.y, 4.5, 0, Math.PI * 2);
            ctx.fillStyle = isUp ? '#4ade80' : '#f87171';
            ctx.fill();
        }
    }, 'kyuro-crypto.png');
}
async function renderCrashGoldPng(userObj, crashAt, targetMult, bet, statusText, won) {
    const outcome = won ? 'win' : 'loss';
    return createCleanGoldCard(980, 430, 'KYURO CRASH', `${userObj.username} • ${bet.toLocaleString('fr-FR')} $`, userObj.avatarUrl, async (ctx, av) => {
        drawRoundedAvatar(ctx, av, 72, 120, 30);
        ctx.fillStyle = applyOutcomeGradient(ctx, outcome, 118, 98, 900, 130);
        ctx.font = '700 26px Sans, Arial, sans-serif';
        ctx.fillText(fitText(ctx, statusText, 810), 118, 126);

        const gx = 36, gy = 170, gw = 564, gh = 204;
        ctx.beginPath();
        ctx.roundRect(gx, gy, gw, gh, 20);
        ctx.fillStyle = won ? 'rgba(10, 22, 15, 0.96)' : 'rgba(24, 10, 12, 0.96)';
        ctx.fill();
        ctx.lineWidth = 2;
        ctx.strokeStyle = won ? 'rgba(74, 222, 128, 0.58)' : 'rgba(248, 113, 113, 0.58)';
        ctx.stroke();

        const curvePts = won
            ? [{ x: gx + 28, y: gy + gh - 28 }, { x: gx + 170, y: gy + gh - 64 }, { x: gx + 340, y: gy + gh - 118 }, { x: gx + gw - 34, y: gy + 32 }]
            : [{ x: gx + 28, y: gy + gh - 34 }, { x: gx + 190, y: gy + gh - 84 }, { x: gx + 360, y: gy + 58 }, { x: gx + gw - 34, y: gy + gh - 44 }];
        ctx.beginPath();
        curvePts.forEach((p, idx) => idx === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y));
        ctx.strokeStyle = applyOutcomeGradient(ctx, outcome, gx, gy + gh, gx + gw, gy);
        ctx.lineWidth = 4.2;
        ctx.stroke();

        ctx.beginPath();
        ctx.roundRect(622, 170, 324, 204, 20);
        ctx.fillStyle = won ? 'rgba(13, 28, 19, 0.96)' : 'rgba(28, 13, 16, 0.96)';
        ctx.fill();
        ctx.lineWidth = 2;
        ctx.strokeStyle = won ? 'rgba(74, 222, 128, 0.58)' : 'rgba(248, 113, 113, 0.58)';
        ctx.stroke();

        ctx.fillStyle = won ? '#86efac' : '#fca5a5';
        ctx.font = '700 17px Sans, Arial, sans-serif';
        ctx.fillText(fitText(ctx, `CIBLE : X${targetMult}  •  CRASH : X${crashAt}`, 276), 646, 222);

        ctx.fillStyle = applyOutcomeGradient(ctx, outcome, 646, 266, 924, 314);
        ctx.font = '700 23px Sans, Arial, sans-serif';
        ctx.fillText(fitText(ctx, statusText, 276), 646, 294);
    }, 'kyuro-crash.png');
}

async function renderCoinflipGoldPng(userObj, side, out, bet, statusText, won) {
    const outcome = won ? 'win' : 'loss';
    return createCleanGoldCard(980, 420, 'KYURO COINFLIP', `${userObj.username} • ${bet.toLocaleString('fr-FR')} $`, userObj.avatarUrl, async (ctx, av) => {
        drawRoundedAvatar(ctx, av, 72, 120, 30);
        ctx.fillStyle = applyOutcomeGradient(ctx, outcome, 118, 98, 900, 130);
        ctx.font = '700 26px Sans, Arial, sans-serif';
        ctx.fillText(fitText(ctx, statusText, 810), 118, 126);

        ctx.beginPath();
        ctx.arc(152, 260, 82, 0, Math.PI * 2);
        ctx.fillStyle = won ? 'rgba(14, 32, 21, 0.96)' : 'rgba(32, 14, 17, 0.96)';
        ctx.fill();
        ctx.lineWidth = 3.2;
        ctx.strokeStyle = won ? '#4ade80' : '#f87171';
        ctx.stroke();
        ctx.fillStyle = '#ffffff';
        ctx.font = '700 26px Sans, Arial, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(out.toUpperCase(), 152, 262);
        ctx.textAlign = 'left';
        ctx.textBaseline = 'alphabetic';

        drawCellGridScheme(ctx, 264, 178, 682, 166, 1, 2, out === 'pile' ? 0 : 1, ['PILE', 'FACE'], `CHOIX : ${side.toUpperCase()}  •  ${statusText}`, outcome);
    }, 'kyuro-coinflip.png');
}
async function renderSlotsGoldPng(userObj, reels, bet, statusText, won) {
    const outcome = won ? 'win' : 'loss';
    return createCleanGoldCard(980, 440, 'KYURO SLOTS', `${userObj.username} • ${bet.toLocaleString('fr-FR')} $`, userObj.avatarUrl, async (ctx, av) => {
        drawRoundedAvatar(ctx, av, 72, 116, 30);
        ctx.fillStyle = applyOutcomeGradient(ctx, outcome, 118, 96, 900, 128);
        ctx.font = '700 26px Sans, Arial, sans-serif';
        ctx.fillText(fitText(ctx, statusText, 810), 118, 122);

        const cabX = 34, cabY = 160, cabW = 866, cabH = 242;
        ctx.beginPath();
        ctx.roundRect(cabX, cabY, cabW, cabH, 22);
        ctx.fillStyle = 'rgba(13, 13, 17, 0.96)';
        ctx.fill();
        ctx.lineWidth = 1.8;
        ctx.strokeStyle = won ? 'rgba(74, 222, 128, 0.55)' : 'rgba(248, 113, 113, 0.55)';
        ctx.stroke();

        ctx.fillStyle = won ? '#4ade80' : '#f87171';
        ctx.beginPath();
        ctx.roundRect(cabX + cabW + 12, cabY + 56, 14, 126, 7);
        ctx.fill();
        ctx.beginPath();
        ctx.arc(cabX + cabW + 19, cabY + 48, 17, 0, Math.PI * 2);
        ctx.fillStyle = '#fffbeb';
        ctx.fill();

        const labels = { '💎': 'GEM', '💠': 'KYR', '🪙': 'GOLD', '⚡': 'VOLT', '🔥': 'FIRE' };
        reels.forEach((sym, i) => {
            const rx = cabX + 26 + i * 276, ry = cabY + 26, rw = 258, rh = 190;
            ctx.beginPath();
            ctx.roundRect(rx, ry, rw, rh, 18);
            ctx.fillStyle = won ? 'rgba(15, 31, 22, 0.96)' : 'rgba(30, 15, 18, 0.96)';
            ctx.fill();
            ctx.strokeStyle = won ? 'rgba(74, 222, 128, 0.55)' : 'rgba(248, 113, 113, 0.55)';
            ctx.stroke();

            ctx.fillStyle = applyOutcomeGradient(ctx, outcome, rx, ry, rx + rw, ry + rh);
            ctx.font = '700 36px Sans, Arial, sans-serif';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(labels[sym] || 'WIN', rx + rw / 2, ry + rh / 2 + 2);
            ctx.textAlign = 'left';
            ctx.textBaseline = 'alphabetic';
        });
    }, 'kyuro-slots.png');
}

async function renderDiceGoldPng(userObj, roll, guess, bet, statusText, won) {
    const outcome = won ? 'win' : 'loss';
    return createCleanGoldCard(980, 430, 'KYURO DICE', `${userObj.username} • ${bet.toLocaleString('fr-FR')} $`, userObj.avatarUrl, async (ctx, av) => {
        drawRoundedAvatar(ctx, av, 72, 120, 30);
        ctx.fillStyle = applyOutcomeGradient(ctx, outcome, 118, 98, 900, 130);
        ctx.font = '700 26px Sans, Arial, sans-serif';
        ctx.fillText(fitText(ctx, statusText, 810), 118, 126);

        drawDieFace(ctx, 50, 174, 180, roll, outcome);
        drawDieFace(ctx, 254, 174, 180, guess, outcome);
        ctx.fillStyle = won ? '#86efac' : '#fca5a5';
        ctx.font = '700 15px Sans, Arial, sans-serif';
        ctx.fillText('RÉSULTAT DÉ', 50, 378);
        ctx.fillText('TON CHOIX', 254, 378);

        drawCellGridScheme(ctx, 458, 174, 488, 180, 2, 3, Math.max(0, Math.min(5, roll - 1)), ['1', '2', '3', '4', '5', '6'], 'GRILLE DES FACES (1–6)', outcome);
    }, 'kyuro-dice.png');
}
async function renderRouletteGoldPng(userObj, num, color, choiceLabel, bet, statusText, won) {
    const outcome = won ? 'win' : 'loss';
    return createCleanGoldCard(980, 445, 'KYURO ROULETTE', `${userObj.username} • ${bet.toLocaleString('fr-FR')} $`, userObj.avatarUrl, async (ctx, av) => {
        drawRoundedAvatar(ctx, av, 72, 116, 30);
        ctx.fillStyle = applyOutcomeGradient(ctx, outcome, 118, 94, 920, 126);
        ctx.font = '700 24px Sans, Arial, sans-serif';
        ctx.fillText(fitText(ctx, `SORTIE : ${num} (${color.toUpperCase()})  •  CHOIX : ${choiceLabel.toUpperCase()}  •  ${statusText}`, 815), 118, 122);

        const reds = new Set([1,3,5,7,9,12,14,16,18,19,21,23,25,27,30,32,34,36]);
        const boardCells = ['0V'];
        for (let n = 1; n <= 11; n++) {
            boardCells.push(`${reds.has(n) ? 'R' : 'N'}${n}`);
        }
        const activeIdx = num === 0 ? 0 : (num <= 11 ? num : 1 + ((num - 1) % 11));
        drawCellGridScheme(ctx, 34, 162, 576, 242, 3, 4, activeIdx, boardCells, 'TABLEAU DES CASES (ROUGE / NOIR / VERT)', outcome);

        ctx.beginPath();
        ctx.roundRect(628, 162, 318, 242, 20);
        ctx.fillStyle = won ? 'rgba(13, 28, 19, 0.96)' : 'rgba(28, 13, 16, 0.96)';
        ctx.fill();
        ctx.lineWidth = 2;
        ctx.strokeStyle = won ? 'rgba(74, 222, 128, 0.58)' : 'rgba(248, 113, 113, 0.58)';
        ctx.stroke();

        ctx.fillStyle = won ? '#86efac' : '#fca5a5';
        ctx.font = '700 15px Sans, Arial, sans-serif';
        ctx.fillText('RÉSULTAT DU TIRAGE', 650, 196);

        ctx.fillStyle = applyOutcomeGradient(ctx, outcome, 650, 220, 920, 272);
        ctx.font = '700 38px Sans, Arial, sans-serif';
        ctx.fillText(fitText(ctx, `${num} • ${color.toUpperCase()}`, 274), 650, 254);

        ctx.fillStyle = '#fef9c3';
        ctx.font = '700 17px Sans, Arial, sans-serif';
        ctx.fillText(fitText(ctx, `TON PARI : ${choiceLabel.toUpperCase()}`, 274), 650, 304);
        ctx.fillStyle = won ? '#4ade80' : '#f87171';
        ctx.font = '700 20px Sans, Arial, sans-serif';
        ctx.fillText(fitText(ctx, statusText, 274), 650, 342);
        ctx.fillStyle = 'rgba(254, 249, 195, 0.85)';
        ctx.font = '600 16px Sans, Arial, sans-serif';
        ctx.fillText(fitText(ctx, `CASH : ${(userObj.cash || 0).toLocaleString('fr-FR')} $`, 274), 650, 378);
    }, 'kyuro-roulette.png');
}
async function renderBlackjackGoldPng(userObj, bet, pCards, pVal, dCards, dVal, statusText, outcome = 'neutral') {
    const suitSym = { S: '♠', H: '♥', D: '♦', C: '♣' };
    const isRedSuit = (c) => ['H', 'D'].includes(c.slice(-1));
    return createCleanGoldCard(980, 440, 'KYURO BLACKJACK', `${userObj.username} • ${bet.toLocaleString('fr-FR')} $`, userObj.avatarUrl, async (ctx, av) => {
        drawRoundedAvatar(ctx, av, 72, 116, 28);
        ctx.fillStyle = applyGoldGradient(ctx, 114, 100, 900, 130, '#fef9c3', '#fde68a', '#eab308');
        ctx.font = '700 24px Sans, Arial, sans-serif';
        ctx.fillText(fitText(ctx, `TA MAIN (${pVal})`, 360), 114, 124);
        ctx.fillText(fitText(ctx, `CROUPIER (${dVal})`, 380), 536, 124);

        const drawCardBox = (card, cx, cy) => {
            const hidden = card === '??';
            const red = !hidden && isRedSuit(card);
            ctx.beginPath();
            ctx.roundRect(cx, cy, 80, 122, 14);
            ctx.fillStyle = hidden ? '#18150e' : '#fffbeb';
            ctx.fill();
            ctx.lineWidth = 2.2;
            ctx.strokeStyle = hidden ? '#eab308' : (red ? '#dc2626' : '#ca8a04');
            ctx.stroke();

            if (hidden) {
                ctx.fillStyle = '#fde047';
                ctx.font = '700 24px Sans, Arial, sans-serif';
                ctx.textAlign = 'center';
                ctx.fillText('?', cx + 40, cy + 68);
                ctx.textAlign = 'left';
                return;
            }
            const rank = card.slice(0, -1);
            const sym = suitSym[card.slice(-1)] || '♠';
            ctx.fillStyle = red ? '#dc2626' : '#111115';
            ctx.font = '700 20px Sans, Arial, sans-serif';
            ctx.fillText(rank, cx + 10, cy + 26);
            ctx.font = '700 28px Sans, Arial, sans-serif';
            ctx.textAlign = 'center';
            ctx.fillText(sym, cx + 40, cy + 72);
            ctx.font = '700 18px Sans, Arial, sans-serif';
            ctx.textAlign = 'right';
            ctx.fillText(rank, cx + 70, cy + 110);
            ctx.textAlign = 'left';
        };

        pCards.slice(0, 5).forEach((card, i) => drawCardBox(card, 36 + i * 92, 150));
        dCards.slice(0, 4).forEach((card, i) => drawCardBox(card, 536 + i * 92, 150));

        ctx.beginPath();
        ctx.roundRect(36, 306, 910, 74, 18);
        ctx.fillStyle = outcome === 'win' ? 'rgba(13, 28, 19, 0.96)' : (outcome === 'loss' ? 'rgba(28, 13, 16, 0.96)' : 'rgba(18, 17, 13, 0.96)');
        ctx.fill();
        ctx.strokeStyle = outcome === 'win' ? 'rgba(74, 222, 128, 0.55)' : (outcome === 'loss' ? 'rgba(248, 113, 113, 0.55)' : 'rgba(250, 204, 21, 0.36)');
        ctx.stroke();
        ctx.fillStyle = applyOutcomeGradient(ctx, outcome, 60, 330, 920, 362);
        ctx.font = '700 24px Sans, Arial, sans-serif';
        ctx.fillText(fitText(ctx, statusText, 860), 60, 352);
    }, 'kyuro-blackjack.png');
}
async function renderFishOrMineGoldPng(userObj, mode, itemLabel, gain) {
    const isFish = mode === 'FISH';
    const slots = isFish ? ['GARDON', 'BROCHET', 'CARPE', 'PERLE', 'COFFRE', 'OR'] : ['FER', 'CUIVRE', 'OR', 'DIAMANT', 'KYR', 'TITANE'];
    const activeIdx = Math.max(0, slots.indexOf(itemLabel));
    return createCleanGoldCard(980, 420, `KYURO ${mode}`, userObj.username, userObj.avatarUrl, async (ctx, av) => {
        drawRoundedAvatar(ctx, av, 72, 120, 30);
        ctx.fillStyle = applyGoldGradient(ctx, 118, 98, 900, 130, '#fef9c3', '#fde68a', '#eab308');
        ctx.font = '700 28px Sans, Arial, sans-serif';
        ctx.fillText(fitText(ctx, `${isFish ? 'PRISE' : 'FILON'} : ${itemLabel}`, 810), 118, 126);

        drawCellGridScheme(ctx, 36, 172, 444, 186, 2, 3, activeIdx, slots, isFish ? 'CASES DE PÊCHE' : 'CASES D’EXTRACTION', 'neutral');

        ctx.beginPath();
        ctx.roundRect(500, 172, 446, 186, 20);
        ctx.fillStyle = 'rgba(18, 17, 13, 0.96)';
        ctx.fill();
        ctx.strokeStyle = 'rgba(250, 204, 21, 0.38)';
        ctx.stroke();
        ctx.fillStyle = '#fde047';
        ctx.font = '700 16px Sans, Arial, sans-serif';
        ctx.fillText(isFish ? 'RÉCOMPENSE RÉCOLTÉE' : 'MINERAI EXTRAIT', 528, 212);
        ctx.fillStyle = applyGoldGradient(ctx, 528, 262, 920, 308, '#fffbeb', '#fde68a', '#eab308');
        ctx.font = '700 30px Sans, Arial, sans-serif';
        ctx.fillText(fitText(ctx, `GAIN : +${gain.toLocaleString('fr-FR')} $`, 390), 528, 286);
        ctx.fillStyle = '#fde68a';
        ctx.font = '600 16px Sans, Arial, sans-serif';
        ctx.fillText(fitText(ctx, `CASH ACTUEL : ${(userObj.cash || 0).toLocaleString('fr-FR')} $`, 390), 528, 326);
    }, isFish ? 'kyuro-fish.png' : 'kyuro-mine.png');
}

async function renderGoldActionPng(userObj, badge, headline, subline, outcome = 'neutral') {
    return createCleanGoldCard(980, 400, `KYURO • ${badge}`, userObj.username, userObj.avatarUrl, async (ctx, av) => {
        drawRoundedAvatar(ctx, av, 74, 128, 34);
        ctx.fillStyle = applyOutcomeGradient(ctx, outcome, 126, 108, 920, 140);
        ctx.font = '700 28px Sans, Arial, sans-serif';
        ctx.fillText(fitText(ctx, headline, 800), 126, 132);

        drawCellGridScheme(ctx, 36, 178, 348, 168, 2, 2, 0, [badge, outcome === 'win' ? 'WIN' : (outcome === 'loss' ? 'LOSS' : 'ACTIF'), 'KYURO', 'OK'], `MODULE ${badge}`, outcome);

        ctx.beginPath();
        ctx.roundRect(402, 178, 544, 168, 20);
        ctx.fillStyle = outcome === 'win' ? 'rgba(13, 28, 19, 0.96)' : (outcome === 'loss' ? 'rgba(28, 13, 16, 0.96)' : 'rgba(18, 17, 13, 0.96)');
        ctx.fill();
        ctx.lineWidth = 1.8;
        ctx.strokeStyle = outcome === 'win' ? 'rgba(74, 222, 128, 0.52)' : (outcome === 'loss' ? 'rgba(248, 113, 113, 0.52)' : 'rgba(250, 204, 21, 0.38)');
        ctx.stroke();
        ctx.fillStyle = applyOutcomeGradient(ctx, outcome, 430, 248, 920, 294);
        ctx.font = '700 25px Sans, Arial, sans-serif';
        ctx.fillText(fitText(ctx, subline, 490), 430, 272);
    }, 'kyuro-action.png');
}

async function renderLeaderboardGoldPng(entries) {
    return createCleanGoldCard(980, 460, 'KYURO TOP', 'CLASSEMENT FORTUNES ($)', null, async (ctx) => {
        ctx.fillStyle = applyGoldGradient(ctx, 36, 94, 680, 126, '#fef9c3', '#fde68a', '#eab308');
        ctx.font = '700 28px Sans, Arial, sans-serif';
        ctx.fillText('TOP JOUEURS KYURO', 36, 116);
        const top = entries.slice(0, 5);
        const maxVal = Math.max(1, top[0]?.total || 1);
        top.forEach((e, idx) => {
            const y = 148 + idx * 54;
            ctx.beginPath();
            ctx.roundRect(36, y, 908, 44, 14);
            ctx.fillStyle = 'rgba(18, 17, 13, 0.95)';
            ctx.fill();
            ctx.strokeStyle = 'rgba(250, 204, 21, 0.28)';
            ctx.stroke();
            ctx.fillStyle = '#fef9c3';
            ctx.font = '700 19px Sans, Arial, sans-serif';
            ctx.fillText(fitText(ctx, `#${idx + 1}  ${e.name}`, 380), 54, y + 29);
            const ratio = Math.max(0.06, Math.min(1, e.total / maxVal));
            ctx.fillStyle = '#eab308';
            ctx.beginPath();
            ctx.roundRect(440, y + 16, Math.round(250 * ratio), 12, 6);
            ctx.fill();
            ctx.fillStyle = applyGoldGradient(ctx, 730, y + 10, 926, y + 36, '#fffbeb', '#fde68a', '#eab308');
            ctx.textAlign = 'right';
            ctx.fillText(fitText(ctx, `${Math.floor(e.total).toLocaleString('fr-FR')} $`, 210), 926, y + 29);
            ctx.textAlign = 'left';
        });
    }, 'kyuro-leaderboard.png');
}
async function handleBalance(message) {
    const target = message.mentions.users.first() || message.author;
    const u = getUser(target.id, target);
    return replyImageOnly(message, await renderWalletGoldPng(u, u.buildings.length > 0 ? `IMMEUBLES : ${u.buildings.length}` : 'AUCUN IMMEUBLE'));
}

async function handleDeposit(message, args) {
    const u = getUser(message.author.id, message.author), amt = parseAmount(args[0], u.cash);
    if (!amt || u.cash < amt) return replyContainer(message, { title: '🏦 Dépôt', body: 'Utilisation : `*deposit <montant|all>`' });
    u.cash -= amt; u.bank += amt; saveData();
    return replyImageOnly(message, await renderWalletGoldPng(u, `DÉPÔT : +${amt.toLocaleString('fr-FR')} $`));
}

async function handleWithdraw(message, args) {
    const u = getUser(message.author.id, message.author), amt = parseAmount(args[0], u.bank);
    if (!amt || u.bank < amt) return replyContainer(message, { title: '🏧 Retrait', body: 'Utilisation : `*withdraw <montant|all>`' });
    u.bank -= amt; u.cash += amt; saveData();
    return replyImageOnly(message, await renderWalletGoldPng(u, `RETRAIT : +${amt.toLocaleString('fr-FR')} $`));
}

async function handleWork(message) {
    const u = getUser(message.author.id, message.author), now = Date.now(), cd = 45 * 60 * 1000;
    if (now - u.cooldowns.work < cd) return replyContainer(message, { title: '💼 Travail', body: `Patiente **${formatCooldown(cd - (now - u.cooldowns.work))}**.` });
    u.cooldowns.work = now; const gain = randInt(45, 190); u.cash += gain; saveData();
    return replyImageOnly(message, await renderGoldActionPng(u, 'WORK', `SALAIRE : +${gain.toLocaleString('fr-FR')} $`, `CASH : ${u.cash.toLocaleString('fr-FR')} $`, 'win'));
}

async function handleDaily(message) {
    const u = getUser(message.author.id, message.author), now = Date.now(), cd = 24 * 60 * 60 * 1000;
    if (now - u.cooldowns.daily < cd) return replyContainer(message, { title: '🎁 Daily', body: `Prochain daily dans **${formatCooldown(cd - (now - u.cooldowns.daily))}**.` });
    u.cooldowns.daily = now; const gain = randInt(150, 480); u.cash += gain; saveData();
    return replyImageOnly(message, await renderGoldActionPng(u, 'DAILY', `BONUS : +${gain.toLocaleString('fr-FR')} $`, `CASH : ${u.cash.toLocaleString('fr-FR')} $`, 'win'));
}

async function handleCrime(message) {
    const u = getUser(message.author.id, message.author), now = Date.now(), cd = 30 * 60 * 1000;
    if (now - u.cooldowns.crime < cd) return replyContainer(message, { title: '🕵️ Crime', body: `Patiente **${formatCooldown(cd - (now - u.cooldowns.crime))}**.` });
    u.cooldowns.crime = now; const ok = Math.random() < 0.38;
    const amt = ok ? randInt(90, 340) : Math.min(u.cash, randInt(80, 260));
    if (ok) u.cash += amt; else u.cash -= amt; saveData();
    return replyImageOnly(message, await renderGoldActionPng(u, 'CRIME', ok ? `COUP RÉUSSI +${amt.toLocaleString('fr-FR')} $` : `AMENDE -${amt.toLocaleString('fr-FR')} $`, `CASH : ${u.cash.toLocaleString('fr-FR')} $`, ok ? 'win' : 'loss'));
}

async function handleMine(message) {
    const u = getUser(message.author.id, message.author), now = Date.now(), cd = 25 * 60 * 1000;
    if (now - u.cooldowns.mine < cd) return replyContainer(message, { title: '⛏️ Mine', body: `Patiente **${formatCooldown(cd - (now - u.cooldowns.mine))}**.` });
    u.cooldowns.mine = now; const ores = ['FER', 'CUIVRE', 'OR', 'DIAMANT', 'KYR', 'TITANE'], ore = ores[randInt(0, ores.length - 1)], gain = randInt(35, 220);
    u.cash += gain; saveData();
    return replyImageOnly(message, await renderFishOrMineGoldPng(u, 'MINE', ore, gain));
}

async function handleFish(message) {
    const u = getUser(message.author.id, message.author), now = Date.now(), cd = 25 * 60 * 1000;
    if (now - u.cooldowns.fish < cd) return replyContainer(message, { title: '🎣 Pêche', body: `Patiente **${formatCooldown(cd - (now - u.cooldowns.fish))}**.` });
    u.cooldowns.fish = now; const catches = ['GARDON', 'BROCHET', 'CARPE', 'PERLE', 'COFFRE', 'OR'], item = catches[randInt(0, catches.length - 1)], gain = randInt(30, 195);
    u.cash += gain; saveData();
    return replyImageOnly(message, await renderFishOrMineGoldPng(u, 'FISH', item, gain));
}
function getBuildingStats(ownerObj) {
    const list = Array.isArray(ownerObj.buildings) ? ownerObj.buildings : [];
    return { maxRes: list.reduce((a, b) => a + (b.maxResidents || 0), 0), residentsTotal: list.reduce((a, b) => a + (b.residents || 0), 0) };
}

function computePendingRent(ownerObj) {
    const list = Array.isArray(ownerObj.buildings) ? ownerObj.buildings : [], now = Date.now();
    return list.reduce((sum, b) => sum + Math.floor(Math.min(24, Math.max(0, (now - (b.lastCollect || now)) / 3600000)) * (b.residents || 0) * (b.rentPerResident || 65)), 0);
}

async function handleMonopoly(message, args) {
    const u = getUser(message.author.id, message.author), sub = (args[0] || 'info').toLowerCase();
    if (sub === 'shop' || sub === 'list') {
        const lines = Object.values(BUILDINGS_CATALOG).map((b) => `• **${b.name}** (\`${b.id}\`) — **${formatMoney(b.price)}** • **${formatMoney(b.rentPerResident)}/h**`);
        return replyContainer(message, { title: '🏙️ Kyuro Monopoly', body: lines.join('\n') });
    }
    if (sub === 'buy') {
        const tpl = BUILDINGS_CATALOG[(args[1] || '').toLowerCase()];
        if (!tpl || u.cash < tpl.price) return replyContainer(message, { title: '🏙️ Monopoly', body: 'Bien invalide ou cash insuffisant.' });
        u.cash -= tpl.price; u.buildings.push({ id: tpl.id, name: tpl.name, tier: tpl.tier, rentPerResident: tpl.rentPerResident, maxResidents: tpl.maxResidents, residents: 1, lastCollect: Date.now() }); saveData();
    }
    if (sub === 'collect' || sub === 'loyer') {
        const pending = computePendingRent(u), now = Date.now();
        for (const b of u.buildings) b.lastCollect = now; u.cash += pending; saveData();
    }
    const st = getBuildingStats(u);
    return replyImageOnly(message, await renderMonopolyGoldPng(u, computePendingRent(u), st.residentsTotal, st.maxRes));
}

async function handleCrypto(message, args) {
    const u = getUser(message.author.id, message.author), sub = (args[0] || 'KYR').toLowerCase();
    if (sub === 'buy' || sub === 'invest') {
        const sym = (args[1] || '').toUpperCase(), c = db.cryptos[sym];
        const rawAmt = args[2];
        if (!c || !rawAmt) return replyContainer(message, { title: '📈 Crypto Investir', body: 'Utilisation : `*crypto buy <BTC|ETH|KYR|SOL> <montant$|all>`' });
        const spend = parseAmount(rawAmt, u.cash);
        if (!spend || u.cash < spend) return replyContainer(message, { title: '📈 Crypto Investir', body: 'Montant invalide ou cash insuffisant.' });
        const qty = Number((spend / c.price).toFixed(6));
        if (qty <= 0) return replyContainer(message, { title: '📈 Crypto Investir', body: 'Montant trop faible pour ce cours.' });
        u.cash -= spend;
        u.crypto[sym] = Number(((u.crypto[sym] || 0) + qty).toFixed(6));
        saveData();
        return replyImageOnly(message, await renderCryptoGoldPng(u, sym, c.name, c.price, c.history, u.crypto[sym]));
    }
    if (sub === 'sell') {
        const sym = (args[1] || '').toUpperCase(), c = db.cryptos[sym];
        const held = Number(u.crypto[sym] || 0);
        const qty = parseDecimalAmount(args[2], held);
        if (!c || !qty || qty <= 0 || held < qty) return replyContainer(message, { title: '📉 Crypto Vendre', body: 'Utilisation : `*crypto sell <BTC|ETH|KYR|SOL> <qté|all>`' });
        const gain = Math.floor(qty * c.price);
        u.crypto[sym] = Number(Math.max(0, held - qty).toFixed(6));
        u.cash += gain;
        saveData();
        return replyImageOnly(message, await renderCryptoGoldPng(u, sym, c.name, c.price, c.history, u.crypto[sym]));
    }
    const sym = db.cryptos[sub.toUpperCase()] ? sub.toUpperCase() : 'KYR', c = db.cryptos[sym];
    return replyImageOnly(message, await renderCryptoGoldPng(u, sym, c.name, c.price, c.history, u.crypto[sym] || 0));
}

async function handlePayOrGift(message, args, badge) {
    const s = getUser(message.author.id, message.author), t = message.mentions.users.first(), amt = parseAmount(args[1], s.cash);
    if (!t || t.bot || t.id === message.author.id || !amt || s.cash < amt) return replyContainer(message, { title: `💸 ${badge}`, body: `Utilisation : \`*${badge.toLowerCase()} <@membre> <montant|all>\`` });
    const r = getUser(t.id, t); s.cash -= amt; r.cash += amt; saveData();
    return replyImageOnly(message, await renderGoldActionPng(s, badge, `TRANSFERT : -${amt.toLocaleString('fr-FR')} $`, `POUR : ${r.username}`, 'win'));
}

async function handleRob(message) {
    const u = getUser(message.author.id, message.author), target = message.mentions.users.first(), now = Date.now(), cd = 30 * 60 * 1000;
    if (!target || target.bot || target.id === message.author.id) return replyContainer(message, { title: '🥷 Rob', body: 'Mentionne un membre : `*rob <@membre>`' });
    if (now - u.cooldowns.rob < cd) return replyContainer(message, { title: '🥷 Rob', body: `Patiente **${formatCooldown(cd - (now - u.cooldowns.rob))}**.` });
    const tu = getUser(target.id, target); u.cooldowns.rob = now;
    if ((tu.cash || 0) < 25) return replyContainer(message, { title: '🥷 Rob', body: `**${tu.username}** n'a pas assez de cash.` });
    const ok = Math.random() < 0.42, amt = Math.min(tu.cash, Math.max(20, Math.floor(tu.cash * randInt(10, 28) / 100)));
    if (ok) { tu.cash -= amt; u.cash += amt; } else { const fine = Math.min(u.cash, amt); u.cash -= fine; } saveData();
    return replyImageOnly(message, await renderGoldActionPng(u, 'ROB', ok ? `VOLÉ : +${amt.toLocaleString('fr-FR')} $` : 'RATÉ / AMENDE', `CIBLE : ${tu.username}`, ok ? 'win' : 'loss'));
}

async function handleHack(message) {
    const u = getUser(message.author.id, message.author), now = Date.now(), cd = 35 * 60 * 1000;
    if (now - u.cooldowns.hack < cd) return replyContainer(message, { title: '💻 Hack', body: `Patiente **${formatCooldown(cd - (now - u.cooldowns.hack))}**.` });
    u.cooldowns.hack = now; const ok = Math.random() < 0.45, gain = ok ? randInt(110, 420) : 0;
    if (ok) { u.cash += gain; u.stats.hacksSuccess += 1; } saveData();
    return replyImageOnly(message, await renderGoldActionPng(u, 'HACK', ok ? `FAILLE : +${gain.toLocaleString('fr-FR')} $` : 'ACCÈS BLOQUÉ', `CASH : ${u.cash.toLocaleString('fr-FR')} $`, ok ? 'win' : 'loss'));
}

async function handleHeist(message) {
    const u = getUser(message.author.id, message.author), now = Date.now(), cd = 60 * 60 * 1000;
    if (now - u.cooldowns.heist < cd) return replyContainer(message, { title: '🏦 Heist', body: `Patiente **${formatCooldown(cd - (now - u.cooldowns.heist))}**.` });
    u.cooldowns.heist = now; const ok = Math.random() < 0.36, amt = ok ? randInt(220, 780) : Math.min(u.cash, randInt(100, 350));
    if (ok) u.cash += amt; else u.cash -= amt; saveData();
    return replyImageOnly(message, await renderGoldActionPng(u, 'HEIST', ok ? `BRAQUAGE : +${amt.toLocaleString('fr-FR')} $` : `ALARME : -${amt.toLocaleString('fr-FR')} $`, `CASH : ${u.cash.toLocaleString('fr-FR')} $`, ok ? 'win' : 'loss'));
}
function formatAuctionRemaining(auc) {
    if (auc.ended) return 'Terminée';
    const rem = Math.max(0, auc.endsAt - Date.now());
    return formatCooldown(rem);
}

function buildAuctionContainer(auc) {
    const minNext = auc.highestBidderId ? (auc.highestBid + 1) : auc.startBid;
    const histLines = (auc.history || []).slice(-4).map((h) => `• **${h.name}** — **${formatMoney(h.amount)}**`);

    let statusBlock = '';
    if (auc.ended) {
        statusBlock = auc.highestBidderId
            ? `\n🏆 **GAGNANT FINAL : ${auc.highestBidderName}** avec la plus haute enchère de **${formatMoney(auc.highestBid)}** !`
            : '\n❌ **ENCHÈRE TERMINÉE** : aucune enchère reçue.';
    }

    const body = [
        `• **Mise de départ (min)** : **${formatMoney(auc.startBid)}**`,
        `• **Enchère actuelle / finale** : **${formatMoney(auc.highestBid)}**`,
        `• **Meilleur offrant** : **${auc.highestBidderName}**`,
        auc.ended ? null : `• **Enchère minimum suivante** : **${formatMoney(minNext)}**`,
        `• **Temps restant** : **${formatAuctionRemaining(auc)}**`,
        histLines.length ? `\n**Dernières offres :**\n${histLines.join('\n')}` : '',
        statusBlock
    ].filter(Boolean).join('\n');

    return buildContainerV2({
        title: `🔨 Enchère : ${auc.title}`,
        body,
        footer: auc.ended ? 'Enchère clôturée • Kyuro Casino' : 'Mise à jour en temps réel • Kyuro Casino'
    });
}

function auctionButtonRow(disabled = false) {
    return new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId('auction_bid').setLabel('Enchérir').setStyle(ButtonStyle.Primary).setDisabled(disabled)
    );
}

async function finalizeAuction(auc, sentMessage) {
    if (auc.ended) return;
    auc.ended = true;
    if (auc.ticker) clearInterval(auc.ticker);
    if (auc.highestBidderId) {
        const w = getUser(auc.highestBidderId);
        if (w.cash >= auc.highestBid) {
            w.cash -= auc.highestBid;
            saveData();
        }
    }
    await sentMessage.edit({
        flags: MessageFlags.IsComponentsV2,
        components: [buildAuctionContainer(auc), auctionButtonRow(true)]
    }).catch(() => {});
}

async function handleAuctionCreate(message, args) {
    if (!isBotOwner(message.author)) return replyContainer(message, { title: '⛔ Accès refusé', body: 'Réservé aux Owners.' });
    const durMs = parseDurationMs(args[0]);
    const startBid = parseAmount(args[1], 1e9);
    const title = args.slice(2).join(' ').trim();
    if (!durMs || !startBid || !title) {
        return replyContainer(message, { title: '🔨 Enchère', body: 'Utilisation : `*enchère <10s-24h> <mise_départ> <titre>`' });
    }
    const auc = {
        messageId: null,
        title,
        startBid,
        highestBid: startBid,
        highestBidderId: null,
        highestBidderName: 'Aucun',
        history: [],
        endsAt: Date.now() + durMs,
        ended: false,
        ticker: null
    };
    const sent = await message.reply({
        flags: MessageFlags.IsComponentsV2,
        components: [buildAuctionContainer(auc), auctionButtonRow(false)]
    });
    auc.messageId = sent.id;
    activeAuctions.set(sent.id, auc);

    auc.ticker = setInterval(async () => {
        if (auc.ended || Date.now() >= auc.endsAt) {
            await finalizeAuction(auc, sent);
            return;
        }
        await sent.edit({
            flags: MessageFlags.IsComponentsV2,
            components: [buildAuctionContainer(auc), auctionButtonRow(false)]
        }).catch(() => {});
    }, 5000);

    setTimeout(() => finalizeAuction(auc, sent), durMs);
}
function buildRolePanelContainer(roleId) {
    return buildContainerV2({
        title: '🎰 Accès Casino • Kyuro',
        body: [
            'Bienvenue dans l’espace **Kyuro Casino**.',
            `Clique sur le bouton ci-dessous pour obtenir ou gérer ton accès (**<@&${roleId}>**) et profiter des jeux, de la banque, du monopoly et de la crypto.`
        ].join('\n'),
        footer: 'Kyuro • Panel Rôle Casino'
    });
}

function buildRolePanelRow() {
    return new ActionRowBuilder().addComponents(
        new ButtonBuilder()
            .setCustomId('kyuro_casino_role_btn')
            .setLabel('🎰 Accès Casino')
            .setStyle(ButtonStyle.Primary)
    );
}

async function handlePanelRole(message, args) {
    if (!isBotOwner(message.author)) {
        return replyContainer(message, { title: '⛔ Accès refusé', body: 'Réservé aux Owners.' });
    }
    const rawRole = (message.mentions.roles.first()?.id || args[0] || '').replace(/[<@&>]/g, '').trim();
    const role = rawRole ? await message.guild.roles.fetch(rawRole).catch(() => null) : null;
    if (!role) {
        return replyContainer(message, { title: '🎰 Panel Rôle', body: 'Utilisation : `*panelrole <@rôle|ID_rôle>`' });
    }
    setGuildCasinoRole(message.guild.id, role.id);
    await message.channel.send({
        flags: MessageFlags.IsComponentsV2,
        components: [buildRolePanelContainer(role.id), buildRolePanelRow()],
        allowedMentions: { roles: [] }
    });
}

async function handleSetVoc(message, args) {
    if (!isBotOwner(message.author)) {
        return replyContainer(message, { title: '⛔ Accès refusé', body: 'Réservé aux Owners.' });
    }
    const sub = (args[0] || '').toLowerCase();
    if (sub === 'off' || sub === 'reset' || sub === 'clear') {
        setGuildCasinoVoice(message.guild.id, null);
        return replyContainer(message, { title: '🔇 Vocal Casino désactivé', body: 'Les récompenses vocales par minute sont désactivées.' });
    }
    const cleaned = (args[0] || '').replace(/[<#>]/g, '').trim();
    const voiceId = cleaned || message.member?.voice?.channelId || null;
    const ch = voiceId ? await message.guild.channels.fetch(voiceId).catch(() => null) : null;
    if (!ch || (ch.type !== ChannelType.GuildVoice && ch.type !== ChannelType.GuildStageVoice)) {
        return replyContainer(message, { title: '🎙️ Vocal Casino', body: 'Indique un salon vocal valide : `*setvoc <#vocal|ID_vocal|off>`' });
    }
    setGuildCasinoVoice(message.guild.id, ch.id);
    return replyContainer(message, {
        title: '🎙️ Vocal Casino configuré',
        body: `Salon vocal actif : **${ch.name}** (+**${formatMoney(VOC_REWARD_PER_MIN)}** / minute pour les membres actifs en vocal).`
    });
}
async function handleScratch(message, args) {
    const u = getUser(message.author.id, message.author), bet = parseAmount(args[0], u.cash);
    if (!bet || u.cash < bet) return replyContainer(message, { title: '🎟️ Scratch', body: 'Mise invalide ou cash insuffisant (`*scratch <mise|all>`).' });
    u.cash -= bet; u.stats.wagered += bet;
    const mults = [0, 0, 0, 0.35, 0.75, 1.2, 2.0, 3.2], m = mults[randInt(0, mults.length - 1)], gain = Math.floor(bet * m), won = gain > 0;
    if (won) { u.cash += gain; u.stats.wins += 1; } else { u.stats.losses += 1; } saveData();
    return replyImageOnly(message, await renderGoldActionPng(u, 'SCRATCH', `MULTIPLICATEUR X${m}`, won ? `GAIN : +${gain.toLocaleString('fr-FR')} $` : `PERDU : -${bet.toLocaleString('fr-FR')} $`, won ? 'win' : 'loss'));
}

async function handleSpin(message, args) {
    const u = getUser(message.author.id, message.author), bet = parseAmount(args[0], u.cash);
    if (!bet || u.cash < bet) return replyContainer(message, { title: '🎡 Spin', body: 'Mise invalide ou cash insuffisant (`*spin <mise|all>`).' });
    u.cash -= bet; u.stats.wagered += bet;
    const wheel = [0, 0, 0.4, 0.8, 1.25, 1.85, 3.0], m = wheel[randInt(0, wheel.length - 1)], gain = Math.floor(bet * m), won = gain > 0;
    if (won) { u.cash += gain; u.stats.wins += 1; } else { u.stats.losses += 1; } saveData();
    return replyImageOnly(message, await renderGoldActionPng(u, 'SPIN', `ROUE : X${m}`, won ? `REÇU : +${gain.toLocaleString('fr-FR')} $` : `MISE PERDUE : -${bet.toLocaleString('fr-FR')} $`, won ? 'win' : 'loss'));
}

async function handleDuel(message, args) {
    const p1 = getUser(message.author.id, message.author), t = message.mentions.users.first(), bet = parseAmount(args[1], p1.cash);
    if (!t || t.bot || t.id === message.author.id || !bet || p1.cash < bet) return replyContainer(message, { title: '⚔️ Duel', body: 'Utilisation : `*duel <@membre> <mise|all>`' });
    const p2 = getUser(t.id, t); if (p2.cash < bet) return replyContainer(message, { title: '⚔️ Duel', body: `**${p2.username}** n'a pas assez de cash.` });
    const row = new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId('duel_accept').setLabel('Accepter').setStyle(ButtonStyle.Success), new ButtonBuilder().setCustomId('duel_decline').setLabel('Refuser').setStyle(ButtonStyle.Danger));
    const sent = await replyContainer(message, { title: '⚔️ Défi en duel', body: `**${p1.username}** défie **${p2.username}** pour **${formatMoney(bet)}** !`, components: [row] });
    activeDuels.set(sent.id, { p1Id: message.author.id, p2Id: t.id, bet });
}

async function handleSlots(message, args) {
    const u = getUser(message.author.id, message.author), bet = parseAmount(args[0], u.cash);
    if (!bet || u.cash < bet) return replyContainer(message, { title: '🎰 Slots', body: 'Mise invalide ou cash insuffisant (`*slots <mise|all>`).' });
    u.cash -= bet; u.stats.wagered += bet;
    const syms = ['💎', '💠', '🪙', '⚡', '🔥'], r = [0,1,2].map(() => syms[randInt(0, syms.length - 1)]);
    const mult = (r[0] === r[1] && r[1] === r[2]) ? (r[0] === '💎' ? 7 : 3.5) : ((r[0] === r[1] || r[1] === r[2] || r[0] === r[2]) ? 1.15 : 0);
    const win = Math.floor(bet * mult), won = win > 0; if (won) { u.cash += win; u.stats.wins += 1; } else { u.stats.losses += 1; } saveData();
    return replyImageOnly(message, await renderSlotsGoldPng(u, r, bet, won ? `GAIN : +${win.toLocaleString('fr-FR')} $` : `PERTE : -${bet.toLocaleString('fr-FR')} $`, won));
}

async function handleCoinflip(message, args) {
    const u = getUser(message.author.id, message.author), side = (args[0] || '').toLowerCase(), bet = parseAmount(args[1], u.cash);
    if (!['pile', 'face'].includes(side) || !bet || u.cash < bet) return replyContainer(message, { title: '🪙 Coinflip', body: 'Mise invalide ou cash insuffisant (`*coinflip <pile|face> <mise|all>`).' });
    u.cash -= bet; u.stats.wagered += bet;
    const out = Math.random() < 0.5 ? 'pile' : 'face', won = out === side, payout = Math.floor(bet * 1.8);
    if (won) { u.cash += payout; u.stats.wins += 1; } else { u.stats.losses += 1; } saveData();
    return replyImageOnly(message, await renderCoinflipGoldPng(u, side, out, bet, won ? `GAGNÉ : +${payout.toLocaleString('fr-FR')} $` : `PERDU : -${bet.toLocaleString('fr-FR')} $`, won));
}

async function handleDice(message, args) {
    const u = getUser(message.author.id, message.author), guess = parseInt(args[0], 10), bet = parseAmount(args[1], u.cash);
    if (isNaN(guess) || guess < 1 || guess > 6 || !bet || u.cash < bet) return replyContainer(message, { title: '🎲 Dice', body: 'Mise invalide ou cash insuffisant (`*dice <1-6> <mise|all>`).' });
    u.cash -= bet; u.stats.wagered += bet;
    const roll = randInt(1, 6), won = roll === guess, payout = Math.floor(bet * 3.6);
    if (won) { u.cash += payout; u.stats.wins += 1; } else { u.stats.losses += 1; } saveData();
    return replyImageOnly(message, await renderDiceGoldPng(u, roll, guess, bet, won ? `JACKPOT : +${payout.toLocaleString('fr-FR')} $` : `PERDU : -${bet.toLocaleString('fr-FR')} $`, won));
}

async function handleCrash(message, args) {
    const u = getUser(message.author.id, message.author), bet = parseAmount(args[0], u.cash);
    if (!bet || u.cash < bet) return replyContainer(message, { title: '🚀 Crash', body: 'Mise invalide ou cash insuffisant (`*crash <mise|all>`).' });
    u.cash -= bet; u.stats.wagered += bet;
    const crashAt = Number((1 + Math.random() * 2.2).toFixed(2)), targetMult = Number((1.1 + Math.random() * 1.5).toFixed(2));
    const won = crashAt >= targetMult, pay = won ? Math.floor(bet * targetMult) : 0;
    if (won) { u.cash += pay; u.stats.wins += 1; } else { u.stats.losses += 1; } saveData();
    return replyImageOnly(message, await renderCrashGoldPng(u, crashAt, targetMult, bet, won ? `ENCAISSÉ : +${pay.toLocaleString('fr-FR')} $` : `CRASH : -${bet.toLocaleString('fr-FR')} $`, won));
}

function drawCard() {
    const ranks = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'], suits = ['S', 'H', 'D', 'C'];
    return `${ranks[randInt(0, ranks.length - 1)]}${suits[randInt(0, suits.length - 1)]}`;
}

function handValue(cards) {
    let total = 0, aces = 0;
    for (const c of cards) { const r = c.slice(0, -1); if (r === 'A') { total += 11; aces++; } else if (['K', 'Q', 'J'].includes(r)) total += 10; else total += parseInt(r, 10); }
    while (total > 21 && aces > 0) { total -= 10; aces--; }
    return total;
}

async function handleBlackjack(message, args) {
    const u = getUser(message.author.id, message.author), bet = parseAmount(args[0], u.cash);
    if (!bet || u.cash < bet) return replyContainer(message, { title: '🃏 Blackjack', body: 'Mise invalide ou cash insuffisant (`*blackjack <mise|all>`).' });
    u.cash -= bet; u.stats.wagered += bet; saveData();
    const pCards = [drawCard(), drawCard()], dCards = [drawCard(), drawCard()];
    const row = new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId('bj_hit').setLabel('Tirer').setStyle(ButtonStyle.Primary), new ButtonBuilder().setCustomId('bj_stand').setLabel('Rester').setStyle(ButtonStyle.Secondary));
    const sent = await replyImageOnly(message, await renderBlackjackGoldPng(u, bet, pCards, handValue(pCards), [dCards[0], '??'], '?', 'EN COURS', 'neutral'), [row]);
    activeBlackjacks.set(sent.id, { userId: message.author.id, bet, pCards, dCards });
}

async function handleRoulette(message, args) {
    const u = getUser(message.author.id, message.author), ch = (args[0] || '').toLowerCase(), bet = parseAmount(args[1], u.cash);
    const valid = ['rouge', 'red', 'noir', 'black', 'vert', 'green', 'pair', 'even', 'impair', 'odd'];
    if (!valid.includes(ch) || !bet || u.cash < bet) return replyContainer(message, { title: '🎡 Roulette', body: 'Mise invalide ou cash insuffisant (`*roulette <rouge|noir|vert|pair|impair> <mise|all>`).' });
    u.cash -= bet; u.stats.wagered += bet;
    const num = randInt(0, 36), reds = new Set([1,3,5,7,9,12,14,16,18,19,21,23,25,27,30,32,34,36]);
    const color = num === 0 ? 'vert' : (reds.has(num) ? 'rouge' : 'noir'), parity = num === 0 ? 'zero' : (num % 2 === 0 ? 'pair' : 'impair');
    const norm = ['rouge','red'].includes(ch) ? 'rouge' : ['noir','black'].includes(ch) ? 'noir' : ['vert','green'].includes(ch) ? 'vert' : ['pair','even'].includes(ch) ? 'pair' : 'impair';
    const win = Math.floor(bet * ((norm === 'vert' && color === 'vert') ? 12 : ((norm === color || norm === parity) ? 1.75 : 0))), won = win > 0;
    if (won) { u.cash += win; u.stats.wins += 1; } else { u.stats.losses += 1; } saveData();
    return replyImageOnly(message, await renderRouletteGoldPng(u, num, color, norm, bet, won ? `GAGNÉ : +${win.toLocaleString('fr-FR')} $` : `PERDU : -${bet.toLocaleString('fr-FR')} $`, won));
}
client.on('interactionCreate', async interaction => {
    if (interaction.isModalSubmit() && interaction.customId.startsWith('auction_modal_')) {
        const auc = activeAuctions.get(interaction.customId.replace('auction_modal_', ''));
        if (!auc || auc.ended || Date.now() >= auc.endsAt) {
            return interaction.reply({ content: 'Cette enchère est terminée.', flags: MessageFlags.Ephemeral }).catch(() => {});
        }
        const u = getUser(interaction.user.id, interaction.user);
        const minAllowed = auc.highestBidderId ? (auc.highestBid + 1) : auc.startBid;
        const bid = parseAmount(interaction.fields.getTextInputValue('bid_amount').trim(), u.cash);
        if (!bid || bid < minAllowed) {
            return interaction.reply({ content: `Tu ne peux pas enchérir en dessous de **${formatMoney(minAllowed)}**.`, flags: MessageFlags.Ephemeral }).catch(() => {});
        }
        if (u.cash < bid) {
            return interaction.reply({ content: `Tu n'as pas assez de cash (**${formatMoney(u.cash)}**).`, flags: MessageFlags.Ephemeral }).catch(() => {});
        }
        auc.highestBid = bid;
        auc.highestBidderId = interaction.user.id;
        auc.highestBidderName = u.username;
        auc.history.push({ name: u.username, amount: bid });
        await interaction.message.edit({
            flags: MessageFlags.IsComponentsV2,
            components: [buildAuctionContainer(auc), auctionButtonRow(false)]
        }).catch(() => {});
        return interaction.reply({ content: `Offre acceptée : **${formatMoney(bid)}** sur **${auc.title}**.`, flags: MessageFlags.Ephemeral }).catch(() => {});
    }

    if (!interaction.isButton()) return;

    if (interaction.customId === 'kyuro_casino_role_btn') {
        const roleId = interaction.guild ? getGuildCasinoRole(interaction.guild.id) : null;
        const role = roleId ? await interaction.guild.roles.fetch(roleId).catch(() => null) : null;
        if (!role) return interaction.reply({ content: 'Aucun rôle casino configuré sur ce serveur.', flags: MessageFlags.Ephemeral }).catch(() => {});
        const member = await interaction.guild.members.fetch(interaction.user.id).catch(() => null);
        if (!member) return interaction.reply({ content: 'Membre introuvable.', flags: MessageFlags.Ephemeral }).catch(() => {});
        if (member.roles.cache.has(role.id)) {
            await member.roles.remove(role.id).catch(() => null);
            return interaction.reply({ content: `Rôle **${role.name}** retiré.`, flags: MessageFlags.Ephemeral }).catch(() => {});
        }
        await member.roles.add(role.id).catch(() => null);
        return interaction.reply({ content: `Tu as reçu le rôle **${role.name}** !`, flags: MessageFlags.Ephemeral }).catch(() => {});
    }

    if (interaction.customId === 'auction_bid') {
        const auc = activeAuctions.get(interaction.message.id);
        if (!auc || auc.ended || Date.now() >= auc.endsAt) {
            return interaction.reply({ content: 'Cette enchère est terminée.', flags: MessageFlags.Ephemeral }).catch(() => {});
        }
        const minAllowed = auc.highestBidderId ? (auc.highestBid + 1) : auc.startBid;
        const modal = new ModalBuilder().setCustomId(`auction_modal_${interaction.message.id}`).setTitle(`Enchérir • ${auc.title.slice(0, 32)}`);
        const input = new TextInputBuilder()
            .setCustomId('bid_amount')
            .setLabel(`Minimum : ${minAllowed} $ (actuel : ${auc.highestBid} $)`)
            .setStyle(TextInputStyle.Short)
            .setPlaceholder(`${minAllowed}`)
            .setRequired(true);
        return interaction.showModal(modal.addComponents(new ActionRowBuilder().addComponents(input))).catch(() => {});
    }

    if (interaction.customId.startsWith('help_')) {
        const tab = interaction.customId.replace('help_', '');
        return interaction.update({ files: [await renderHelpGoldPng(tab)], components: [helpButtons(tab)] }).catch(() => {});
    }

    const duel = activeDuels.get(interaction.message.id);
    if (duel) {
        if (interaction.user.id !== duel.p2Id) return;
        activeDuels.delete(interaction.message.id);
        const p1 = getUser(duel.p1Id), p2 = getUser(duel.p2Id, interaction.user);
        if (interaction.customId === 'duel_decline') return interaction.update({ flags: MessageFlags.IsComponentsV2, components: [buildContainerV2({ title: '⚔️ Duel refusé', body: `**${p2.username}** a décliné.` })] }).catch(() => {});
        if (p1.cash < duel.bet || p2.cash < duel.bet) return interaction.update({ flags: MessageFlags.IsComponentsV2, components: [buildContainerV2({ title: '⚔️ Duel annulé', body: 'Solde insuffisant.' })] }).catch(() => {});
        const p1Wins = Math.random() < 0.5, winAmt = Math.floor(duel.bet * 0.9);
        if (p1Wins) { p1.cash += winAmt; p2.cash -= duel.bet; p1.stats.wins += 1; p2.stats.losses += 1; } else { p2.cash += winAmt; p1.cash -= duel.bet; p2.stats.wins += 1; p1.stats.losses += 1; }
        saveData();
        return interaction.update({ flags: MessageFlags.IsComponentsV2, components: [buildContainerV2({ title: '⚔️ Résultat du duel', body: `Victoire de **${(p1Wins ? p1 : p2).username}** (+**${formatMoney(winAmt)}**) !` })] }).catch(() => {});
    }

    const game = activeBlackjacks.get(interaction.message.id);
    if (!game || interaction.user.id !== game.userId) return;
    const u = getUser(game.userId, interaction.user); let finished = false, status = 'EN COURS', bjOutcome = 'neutral';
    if (interaction.customId === 'bj_hit') { game.pCards.push(drawCard()); const pv = handValue(game.pCards); if (pv > 21) { finished = true; bjOutcome = 'loss'; u.stats.losses += 1; status = `BUST (${pv}) -${game.bet} $`; } }
    else if (interaction.customId === 'bj_stand') { finished = true; while (handValue(game.dCards) < 17) game.dCards.push(drawCard()); const pv = handValue(game.pCards), dv = handValue(game.dCards); if (dv > 21 || pv > dv) { bjOutcome = 'win'; const pay = Math.floor(game.bet * 1.8); u.cash += pay; u.stats.wins += 1; status = `WIN ${pv} VS ${dv} +${pay} $`; } else if (pv === dv) { bjOutcome = 'neutral'; u.cash += game.bet; status = `ÉGALITÉ ${pv} VS ${dv}`; } else { bjOutcome = 'loss'; u.stats.losses += 1; status = `PERDU ${pv} VS ${dv} -${game.bet} $`; } }
    saveData(); if (finished) activeBlackjacks.delete(interaction.message.id);
    await interaction.update({ files: [await renderBlackjackGoldPng(u, game.bet, game.pCards, handValue(game.pCards), finished ? game.dCards : [game.dCards[0], '??'], finished ? handValue(game.dCards) : '?', status, bjOutcome)], components: finished ? [] : interaction.message.components }).catch(() => {});
});
client.on('messageCreate', async message => {
    if (!message.author || message.author.bot || !message.guild || !message.content.startsWith(PREFIX)) return;
    const args = message.content.slice(PREFIX.length).trim().split(/ +/);
    const cmd = (args.shift() || '').toLowerCase();
    if (cmd === 'setcasino' || cmd === 'casinochannel') {
        if (!isSuperOwner(message.author)) return replyContainer(message, { title: '⛔ Accès refusé', body: 'Réservé au Super Owner.' });
        const sub = (args[0] || '').toLowerCase();
        if (sub === 'off' || sub === 'reset' || sub === 'clear') { setGuildCasinoCategory(message.guild.id, null); return replyContainer(message, { title: '🔓 Restriction désactivée', body: 'Kyuro Casino fonctionne dans tous les salons.' }); }
        const categoryId = await resolveCategoryIdFromInput(message, args[0]);
        if (!categoryId) return replyContainer(message, { title: '❌ Catégorie introuvable', body: 'Indique un ID de catégorie (`*setcasino <ID>`).' });
        const catChannel = await message.guild.channels.fetch(categoryId).catch(() => null);
        setGuildCasinoCategory(message.guild.id, categoryId);
        return replyContainer(message, { title: '🎰 Catégorie configurée', body: `Salon/catégorie actif : **${catChannel ? catChannel.name : categoryId}**.` });
    }
    if (cmd === 'owner' || cmd === 'unowner') {
        if (!isSuperOwner(message.author)) return replyContainer(message, { title: '⛔ Accès refusé', body: 'Seul le Super Owner peut gérer les owners.' });
        const targetId = (message.mentions.users.first()?.id || args[0] || '').replace(/[<@!>]/g, '').trim();
        if (!targetId) return replyContainer(message, { title: '👑 Owners', body: `Utilisation : \`*${cmd} <id>\`` });
        if (!Array.isArray(db.owners)) db.owners = [];
        if (cmd === 'owner') { if (!db.owners.includes(targetId)) { db.owners.push(targetId); saveData(); } return replyContainer(message, { title: '👑 Owner ajouté', body: `**${targetId}** est désormais Owner.` }); }
        db.owners = db.owners.filter((id) => id !== targetId); saveData();
        return replyContainer(message, { title: '👑 Owner retiré', body: `**${targetId}** n'est plus Owner.` });
    }
    if (cmd === 'setvoc') return handleSetVoc(message, args);
    if (cmd === 'panelrole') return handlePanelRole(message, args);
    if (!isAllowedCasinoChannel(message)) return;
    getUser(message.author.id, message.author);
    if (cmd === 'enchère' || cmd === 'enchere') return handleAuctionCreate(message, args);
    if (cmd === 'reseteconomy') { if (!isBotOwner(message.author)) return; db = { users: {}, cryptos: JSON.parse(JSON.stringify(DEFAULT_CRYPTOS)), casinoCategories: db.casinoCategories || {}, casinoVoiceChannels: db.casinoVoiceChannels || {}, casinoRoles: db.casinoRoles || {}, owners: db.owners || [] }; saveData(); return replyContainer(message, { title: '♻️ Reset OK', body: 'Économie remise à **0 $**.' }); }
    if (cmd === 'setmoney') { if (!isBotOwner(message.author)) return; const t = message.mentions.users.first(), amt = parseAmount(args[1], 1e9); if (!t || !amt) return; const tu = getUser(t.id, t); tu.cash = amt; saveData(); return replyContainer(message, { title: '💰 Setmoney', body: `Cash de **${tu.username}** : **${formatMoney(amt)}**.` }); }
    if (cmd === 'help') return replyImageOnly(message, await renderHelpGoldPng('eco'), [helpButtons('eco')]);
    if (cmd === 'balance' || cmd === 'bal') return handleBalance(message);
    if (cmd === 'deposit' || cmd === 'dep') return handleDeposit(message, args);
    if (cmd === 'withdraw' || cmd === 'with') return handleWithdraw(message, args);
    if (cmd === 'work') return handleWork(message);
    if (cmd === 'daily') return handleDaily(message);
    if (cmd === 'crime') return handleCrime(message);
    if (cmd === 'mine') return handleMine(message);
    if (cmd === 'fish') return handleFish(message);
    if (cmd === 'pay') return handlePayOrGift(message, args, 'PAY');
    if (cmd === 'gift') return handlePayOrGift(message, args, 'GIFT');
    if (cmd === 'rob') return handleRob(message);
    if (cmd === 'hack') return handleHack(message);
    if (cmd === 'heist') return handleHeist(message);
    if (cmd === 'scratch') return handleScratch(message, args);
    if (cmd === 'spin') return handleSpin(message, args);
    if (cmd === 'duel') return handleDuel(message, args);
    if (cmd === 'monopoly' || cmd === 'immo') return handleMonopoly(message, args);
    if (cmd === 'crypto' || cmd === 'bourse') return handleCrypto(message, args);
    if (cmd === 'blackjack' || cmd === 'bj') return handleBlackjack(message, args);
    if (cmd === 'roulette' || cmd === 'rl') return handleRoulette(message, args);
    if (cmd === 'slots' || cmd === 'slot') return handleSlots(message, args);
    if (cmd === 'coinflip' || cmd === 'cf') return handleCoinflip(message, args);
    if (cmd === 'dice') return handleDice(message, args);
    if (cmd === 'crash') return handleCrash(message, args);
    if (cmd === 'leaderboard' || cmd === 'lb' || cmd === 'top') { const entries = Object.entries(db.users).map(([id, usr]) => ({ name: usr.username || `Joueur_${id.slice(-4)}`, total: (usr.cash || 0) + (usr.bank || 0) })).sort((a, b) => b.total - a.total); return replyImageOnly(message, await renderLeaderboardGoldPng(entries)); }
});

setInterval(async () => {
    try {
        for (const [guildId, vocId] of Object.entries(db.casinoVoiceChannels || {})) {
            if (!vocId) continue;
            const guild = client.guilds.cache.get(guildId) || await client.guilds.fetch(guildId).catch(() => null);
            if (!guild) continue;
            const vocCh = guild.channels.cache.get(vocId) || await guild.channels.fetch(vocId).catch(() => null);
            if (!vocCh || !vocCh.members) continue;
            let credited = 0;
            for (const [, member] of vocCh.members) {
                if (!member || member.user.bot || member.voice.selfDeaf || member.voice.serverDeaf) continue;
                const u = getUser(member.id, member.user);
                u.cash += VOC_REWARD_PER_MIN;
                credited += 1;
            }
            if (credited > 0) saveData();
        }
    } catch (e) { console.error('Erreur tick vocal:', e.message); }
}, 60000);

setInterval(() => {
    for (const sym of Object.keys(db.cryptos)) {
        const c = db.cryptos[sym];
        const delta = 1 + ((Math.random() - 0.49) * 0.018);
        c.price = Math.max(10, Math.round(c.price * delta));
        c.history = [...(c.history || []).slice(-23), c.price];
    }
    saveData();
}, 8000);

client.on('error', err => console.error('Erreur client Discord:', err.message));
client.on('shardError', err => console.error('Erreur shard Discord:', err.message));
client.on('shardDisconnect', (event, id) => { console.warn(`Shard ${id} déconnecté. Reconnexion...`); if (process.env.DISCORD_TOKEN) client.login(process.env.DISCORD_TOKEN).catch(e => console.error('Reconnexion:', e.message)); });
setInterval(() => { if (!client.isReady() && process.env.DISCORD_TOKEN) client.login(process.env.DISCORD_TOKEN).catch(e => console.error('Relance:', e.message)); }, 240000);
process.on('unhandledRejection', reason => console.error('Unhandled Rejection:', reason));
process.on('uncaughtException', err => console.error('Uncaught Exception:', err));
client.once('clientReady', () => console.log(`Kyuro Casino v11.0 prêt : ${client.user.tag}`));
client.login(process.env.DISCORD_TOKEN);
