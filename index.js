const http = require('http');
const {
    Client,
    GatewayIntentBits,
    ActionRowBuilder,
    ButtonBuilder,
    ButtonStyle,
    MessageFlags,
    ContainerBuilder,
    TextDisplayBuilder,
    SeparatorBuilder,
    SeparatorSpacingSize,
    ChannelType
} = require('discord.js');

const {
    PORT,
    PREFIX,
    CURRENCY,
    COOLDOWNS,
    BUILDINGS_CATALOG,
    RED_NUMBERS,
    SLOT_SYMBOLS,
    VOC_REWARD_PER_MIN,
    SUPER_OWNER_ID,
    SUPER_OWNER_HANDLES
} = require('./config');

const {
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
} = require('./storage');

const {
    renderWalletCard,
    renderActionCard,
    renderGridRewardCard,
    renderRouletteCard,
    renderSlotsCard,
    renderCoinflipCard,
    renderDiceCard,
    renderCrashCard,
    renderBlackjackCard,
    renderMonopolyCard,
    renderCryptoCard,
    renderLeaderboardCard,
    renderHelpCard
} = require('./canvas');

const { handleCrypto, startCryptoLoop } = require('./crypto');
const { handleAuctionCommand, handleAuctionButton, handleAuctionModal } = require('./auctions');

loadDbSync();

if (process.env.KYURO_DB_SNAPSHOT && Object.keys(getDb().users || {}).length === 0) {
    importDbSnapshot(process.env.KYURO_DB_SNAPSHOT).catch((err) => {
        console.error('[Snapshot] Échec chargement KYURO_DB_SNAPSHOT :', err.message);
    });
}

http.createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Kyuro Casino V2 running');
}).listen(PORT, '0.0.0.0', () => {
    console.log(`[HTTP] Keep-alive actif sur le port ${PORT}`);
});

const client = new Client({
    intents: [
        GatewayIntentBits.Guilds,
        GatewayIntentBits.GuildMessages,
        GatewayIntentBits.MessageContent,
        GatewayIntentBits.GuildVoiceStates
    ]
});

const activeBlackjacks = new Map();
const activeDuels = new Map();
const pendingResets = new Map();

function makeContainer(title, body, footerText = null) {
    const c = new ContainerBuilder();
    c.addTextDisplayComponents(new TextDisplayBuilder().setContent(`## ${title}`));
    c.addSeparatorComponents(new SeparatorBuilder().setSpacing(SeparatorSpacingSize.Small).setDivider(true));
    c.addTextDisplayComponents(new TextDisplayBuilder().setContent(String(body || '')));
    if (footerText) {
        c.addSeparatorComponents(new SeparatorBuilder().setSpacing(SeparatorSpacingSize.Small).setDivider(true));
        c.addTextDisplayComponents(new TextDisplayBuilder().setContent(`-# ${footerText}`));
    }
    return c;
}

function replyV2(message, { title, body, footer = null, components = [], ephemeral = false }) {
    const payload = {
        flags: MessageFlags.IsComponentsV2 | (ephemeral ? MessageFlags.Ephemeral : 0),
        components: [makeContainer(title, body, footer), ...components],
        allowedMentions: { parse: [] }
    };
    return message.reply(payload).catch(() => message.channel.send(payload));
}

function replyPng(message, attachment, components = []) {
    const payload = { files: [attachment], components, allowedMentions: { parse: [] } };
    return message.reply(payload).catch(() => message.channel.send(payload));
}
function isSuperOwner(user) {
    if (!user) return false;
    if (String(user.id) === SUPER_OWNER_ID) return true;
    const u = String(user.username || '').toLowerCase();
    const g = String(user.globalName || '').toLowerCase();
    return SUPER_OWNER_HANDLES.has(u) || SUPER_OWNER_HANDLES.has(g);
}

function isBotOwner(user) {
    if (!user) return false;
    if (isSuperOwner(user)) return true;
    const db = getDb();
    return Array.isArray(db.owners) && db.owners.includes(String(user.id));
}

async function resolveCasinoTargetId(message, rawArg) {
    const cleaned = String(rawArg || '').replace(/[<#>]/g, '').trim();
    if (!cleaned) return null;
    const ch = await message.guild.channels.fetch(cleaned).catch(() => null);
    if (!ch) return null;
    if (ch.type === ChannelType.GuildCategory) return ch.id;
    return ch.parentId || ch.id;
}

function isChannelAllowed(message) {
    const db = getDb();
    const targetId = db.casinoCategories?.[message.guild?.id];
    if (!targetId) return true;
    const ch = message.channel;
    if (!ch) return false;
    return ch.id === targetId || ch.parentId === targetId;
}

function helpRow(activeTab = 'eco') {
    const tabs = [
        { id: 'eco', label: 'Économie' },
        { id: 'gamble', label: 'Jeux' },
        { id: 'biz', label: 'Business' },
        { id: 'owner', label: 'Owner' }
    ];
    return new ActionRowBuilder().addComponents(
        tabs.map((t) => new ButtonBuilder()
            .setCustomId(`help_${t.id}`)
            .setLabel(t.label)
            .setStyle(activeTab === t.id ? ButtonStyle.Primary : ButtonStyle.Secondary))
    );
}

function drawCard() {
    const ranks = ['2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A'];
    const suits = ['S', 'H', 'D', 'C'];
    return `${ranks[randInt(0, ranks.length - 1)]}${suits[randInt(0, suits.length - 1)]}`;
}

function evaluateHand(cards) {
    let total = 0;
    let aces = 0;
    for (const c of cards) {
        if (!c || c === '??') continue;
        const r = String(c).slice(0, -1);
        if (r === 'A') { total += 11; aces += 1; }
        else if (['K', 'Q', 'J', '10'].includes(r)) total += 10;
        else total += parseInt(r, 10) || 0;
    }
    while (total > 21 && aces > 0) { total -= 10; aces -= 1; }
    return total;
}

async function handleBalance(message) {
    const target = message.mentions.users.first() || message.author;
    const u = getUser(target.id, target);
    return replyPng(message, await renderWalletCard(u, target.id === message.author.id ? 'Ton compte' : `Compte de ${u.username}`));
}

async function handleDeposit(message, args) {
    const u = getUser(message.author.id, message.author);
    const amt = parseAmount(args[0], u.cash);
    if (!amt || u.cash < amt) {
        return replyV2(message, { title: '🏦 Dépôt', body: 'Utilisation : `*deposit <montant|all>`' });
    }
    u.cash -= amt;
    u.bank += amt;
    await saveDb();
    return replyPng(message, await renderWalletCard(u, `Dépôt : +${formatMoney(amt)} en banque`));
}

async function handleWithdraw(message, args) {
    const u = getUser(message.author.id, message.author);
    const amt = parseAmount(args[0], u.bank);
    if (!amt || u.bank < amt) {
        return replyV2(message, { title: '🏦 Retrait', body: 'Utilisation : `*withdraw <montant|all>`' });
    }
    u.bank -= amt;
    u.cash += amt;
    await saveDb();
    return replyPng(message, await renderWalletCard(u, `Retrait : +${formatMoney(amt)} en cash`));
}

async function handleWork(message) {
    const u = getUser(message.author.id, message.author);
    const rem = (u.cooldowns.work || 0) - Date.now();
    if (rem > 0) return replyV2(message, { title: '⏳ Work', body: `Patiente encore **${formatCooldown(rem)}**.` });
    u.cooldowns.work = Date.now() + COOLDOWNS.work;
    const gain = randInt(450, 1150);
    u.cash += gain;
    await saveDb();
    const jobs = ['Croupier VIP', 'Gardien du coffre', 'Analyste de table', 'Dépanneur du casino'];
    return replyPng(message, await renderActionCard(u, 'WORK', jobs[randInt(0, jobs.length - 1)], `+${formatMoney(gain)}`, 'win'));
}

async function handleDaily(message) {
    const u = getUser(message.author.id, message.author);
    const rem = (u.cooldowns.daily || 0) - Date.now();
    if (rem > 0) return replyV2(message, { title: '⏳ Daily', body: `Prochain bonus dans **${formatCooldown(rem)}**.` });
    u.cooldowns.daily = Date.now() + COOLDOWNS.daily;
    const gain = randInt(1600, 2800);
    u.cash += gain;
    await saveDb();
    return replyPng(message, await renderActionCard(u, 'DAILY', 'Bonus quotidien réclamé', `+${formatMoney(gain)}`, 'win'));
}

async function handleCrime(message) {
    const u = getUser(message.author.id, message.author);
    const rem = (u.cooldowns.crime || 0) - Date.now();
    if (rem > 0) return replyV2(message, { title: '⏳ Crime', body: `Patiente encore **${formatCooldown(rem)}**.` });
    u.cooldowns.crime = Date.now() + COOLDOWNS.crime;
    if (Math.random() < 0.56) {
        const gain = randInt(900, 2200);
        u.cash += gain;
        await saveDb();
        return replyPng(message, await renderActionCard(u, 'CRIME', 'Coup réussi dans l’ombre', `+${formatMoney(gain)}`, 'win'));
    }
    const fine = Math.min(u.cash, randInt(450, 1300));
    u.cash -= fine;
    await saveDb();
    return replyPng(message, await renderActionCard(u, 'CRIME', 'Pris par la sécurité', `-${formatMoney(fine)}`, 'loss'));
}
async function handleMine(message) {
    const u = getUser(message.author.id, message.author);
    const rem = (u.cooldowns.mine || 0) - Date.now();
    if (rem > 0) return replyV2(message, { title: '⏳ Mine', body: `Patiente encore **${formatCooldown(rem)}**.` });
    u.cooldowns.mine = Date.now() + COOLDOWNS.mine;

    const ores = [
        { label: 'CUIVRE', min: 450, max: 950, note: 'Filon de cuivre pur' },
        { label: 'OR', min: 1000, max: 1900, note: 'Pépite d’or massif' },
        { label: 'KYR', min: 1600, max: 2800, note: 'Cristal Kyuro rare' },
        { label: 'DIAMANT', min: 2500, max: 4200, note: 'Gemme taillée profonde' }
    ];
    const pick = ores[randInt(0, ores.length - 1)];
    const gain = randInt(pick.min, pick.max);
    u.cash += gain;
    await saveDb();

    return replyPng(message, await renderGridRewardCard(u, 'MINE', pick.label, gain, pick.note));
}

async function handleFish(message) {
    const u = getUser(message.author.id, message.author);
    const rem = (u.cooldowns.fish || 0) - Date.now();
    if (rem > 0) return replyV2(message, { title: '⏳ Fish', body: `Patiente encore **${formatCooldown(rem)}**.` });
    u.cooldowns.fish = Date.now() + COOLDOWNS.fish;

    const catches = [
        { label: 'PERCHE', min: 400, max: 900, note: 'Prise fraîche près du bord' },
        { label: 'BROCHET', min: 950, max: 1850, note: 'Gros spécimen ferré' },
        { label: 'PERLE', min: 1550, max: 2750, note: 'Perle nacrée de fond' },
        { label: 'COFFRE', min: 2400, max: 4100, note: 'Coffre remonté intact' }
    ];
    const pick = catches[randInt(0, catches.length - 1)];
    const gain = randInt(pick.min, pick.max);
    u.cash += gain;
    await saveDb();

    return replyPng(message, await renderGridRewardCard(u, 'FISH', pick.label, gain, pick.note));
}

async function handleTransfer(message, args, mode) {
    const sender = getUser(message.author.id, message.author);
    const target = message.mentions.users.first();
    if (!target || target.bot || target.id === message.author.id) {
        return replyV2(message, { title: mode, body: `Utilisation : \`*${mode.toLowerCase()} <@membre> <montant|all>\`` });
    }
    const amt = parseAmount(args[1], sender.cash);
    if (!amt || sender.cash < amt) {
        return replyV2(message, { title: mode, body: 'Montant invalide ou cash insuffisant.' });
    }
    const receiver = getUser(target.id, target);
    sender.cash -= amt;
    receiver.cash += amt;
    await saveDb();
    return replyPng(message, await renderActionCard(sender, mode, `${mode} → ${receiver.username}`, `-${formatMoney(amt)}`, 'neutral', amt));
}

async function handleRob(message) {
    const robber = getUser(message.author.id, message.author);
    const rem = (robber.cooldowns.rob || 0) - Date.now();
    if (rem > 0) return replyV2(message, { title: '⏳ Rob', body: `Patiente encore **${formatCooldown(rem)}**.` });
    const target = message.mentions.users.first();
    if (!target || target.bot || target.id === message.author.id) {
        return replyV2(message, { title: '🕵️ Rob', body: 'Utilisation : `*rob <@membre>`' });
    }
    const victim = getUser(target.id, target);
    if (victim.cash < 250) {
        return replyV2(message, { title: '🕵️ Rob', body: `**${victim.username}** n’a pas assez de cash à voler.` });
    }
    robber.cooldowns.rob = Date.now() + COOLDOWNS.rob;

    if (Math.random() < 0.45) {
        const stolen = Math.max(150, Math.floor(victim.cash * (0.12 + Math.random() * 0.18)));
        victim.cash -= stolen;
        robber.cash += stolen;
        await saveDb();
        return replyPng(message, await renderActionCard(robber, 'ROB', `Vol sur ${victim.username}`, `+${formatMoney(stolen)}`, 'win'));
    }
    const penalty = Math.min(robber.cash, randInt(300, 1100));
    robber.cash -= penalty;
    await saveDb();
    return replyPng(message, await renderActionCard(robber, 'ROB', `Repéré sur ${victim.username}`, `-${formatMoney(penalty)}`, 'loss'));
}

async function handleHack(message) {
    const u = getUser(message.author.id, message.author);
    const rem = (u.cooldowns.hack || 0) - Date.now();
    if (rem > 0) return replyV2(message, { title: '⏳ Hack', body: `Patiente encore **${formatCooldown(rem)}**.` });
    u.cooldowns.hack = Date.now() + COOLDOWNS.hack;

    if (Math.random() < 0.52) {
        const gain = randInt(1100, 2600);
        u.cash += gain;
        u.stats.hacksSuccess += 1;
        await saveDb();
        return replyPng(message, await renderActionCard(u, 'HACK', 'Système contourné', `+${formatMoney(gain)}`, 'win'));
    }
    const loss = Math.min(u.cash, randInt(400, 1200));
    u.cash -= loss;
    await saveDb();
    return replyPng(message, await renderActionCard(u, 'HACK', 'Trace détectée', `-${formatMoney(loss)}`, 'loss'));
}

async function handleHeist(message) {
    const u = getUser(message.author.id, message.author);
    const rem = (u.cooldowns.heist || 0) - Date.now();
    if (rem > 0) return replyV2(message, { title: '⏳ Heist', body: `Patiente encore **${formatCooldown(rem)}**.` });
    u.cooldowns.heist = Date.now() + COOLDOWNS.heist;

    if (Math.random() < 0.42) {
        const gain = randInt(2400, 5200);
        u.cash += gain;
        await saveDb();
        return replyPng(message, await renderActionCard(u, 'HEIST', 'Coffre-fort percé', `+${formatMoney(gain)}`, 'win'));
    }
    const loss = Math.min(u.cash, randInt(800, 1900));
    u.cash -= loss;
    await saveDb();
    return replyPng(message, await renderActionCard(u, 'HEIST', 'Alarme déclenchée', `-${formatMoney(loss)}`, 'loss'));
}

function computePendingRent(userObj) {
    const now = Date.now();
    let total = 0;
    for (const b of (userObj.buildings || [])) {
        const elapsedHours = Math.min(24, Math.max(0, (now - (b.lastCollect || now)) / 3600000));
        const res = Number(b.residents) || 0;
        total += Math.floor(elapsedHours * res * (Number(b.rentPerResident) || 50));
    }
    return total;
}

async function handleMonopoly(message, args) {
    const u = getUser(message.author.id, message.author);
    const sub = String(args[0] || '').toLowerCase();

    if (sub === 'shop' || sub === 'list') {
        const lines = Object.values(BUILDINGS_CATALOG).map((b) =>
            `• **${b.id}** (${b.name}) — **${formatMoney(b.price)}** • **${formatMoney(b.rentPerResident)}**/h/résident (max ${b.maxResidents})`
        );
        return replyV2(message, { title: '🏙️ Catalogue Monopoly', body: lines.join('\n') });
    }

    if (sub === 'buy') {
        const key = String(args[1] || '').toLowerCase();
        const spec = BUILDINGS_CATALOG[key];
        if (!spec) {
            return replyV2(message, { title: '🏙️ Achat bien', body: 'Biens : `studio`, `residence`, `penthouse`, `citadel`.' });
        }
        if (u.cash < spec.price) {
            return replyV2(message, { title: '🏙️ Fonds insuffisants', body: `Il te faut **${formatMoney(spec.price)}** en cash.` });
        }
        u.cash -= spec.price;
        u.buildings.push({
            type: spec.id,
            name: spec.name,
            tier: spec.tier,
            residents: Math.max(1, Math.floor(spec.maxResidents * 0.5)),
            maxResidents: spec.maxResidents,
            rentPerResident: spec.rentPerResident,
            lastCollect: Date.now()
        });
        await saveDb();
        return replyV2(message, { title: '🏙️ Bien acquis', body: `Tu possèdes maintenant **${spec.name}** !` });
    }

    if (sub === 'collect' || sub === 'loyer') {
        const rent = computePendingRent(u);
        for (const b of (u.buildings || [])) b.lastCollect = Date.now();
        u.cash += rent;
        await saveDb();
        return replyV2(message, { title: '🏙️ Loyers encaissés', body: `Tu as récupéré **${formatMoney(rent)}**.` });
    }

    const pending = computePendingRent(u);
    const residents = (u.buildings || []).reduce((acc, b) => acc + (Number(b.residents) || 0), 0);
    const maxRes = (u.buildings || []).reduce((acc, b) => acc + (Number(b.maxResidents) || 0), 0);
    return replyPng(message, await renderMonopolyCard(u, pending, residents, maxRes));
}
async function handleRoulette(message, args) {
    const u = getUser(message.author.id, message.author);
    const mapChoice = {
        rouge: 'rouge', red: 'rouge',
        noir: 'noir', black: 'noir',
        vert: 'vert', green: 'vert',
        pair: 'pair', even: 'pair',
        impair: 'impair', odd: 'impair'
    };
    const choice = mapChoice[String(args[0] || '').toLowerCase()];
    const bet = parseAmount(args[1], u.cash);
    if (!choice || !bet || u.cash < bet) {
        return replyV2(message, { title: '🎡 Roulette', body: 'Utilisation : `*roulette <rouge|noir|vert|pair|impair> <mise|all>`' });
    }

    u.cash -= bet;
    u.stats.wagered += bet;

    const num = randInt(0, 36);
    const color = num === 0 ? 'vert' : (RED_NUMBERS.has(num) ? 'rouge' : 'noir');
    const parity = num === 0 ? 'zero' : (num % 2 === 0 ? 'pair' : 'impair');

    let mult = 0;
    if (choice === 'vert' && color === 'vert') mult = 14;
    else if (choice === color || choice === parity) mult = 2;

    const payout = Math.floor(bet * mult);
    const won = payout > 0;
    if (won) { u.cash += payout; u.stats.wins += 1; } else { u.stats.losses += 1; }
    await saveDb();

    const status = won ? `Gain : +${formatMoney(payout)}` : `Perte : -${formatMoney(bet)}`;
    return replyPng(message, await renderRouletteCard(u, num, color, choice, bet, status, won));
}

async function handleSlots(message, args) {
    const u = getUser(message.author.id, message.author);
    const bet = parseAmount(args[0], u.cash);
    if (!bet || u.cash < bet) {
        return replyV2(message, { title: '🎰 Slots', body: 'Utilisation : `*slots <mise|all>`' });
    }

    u.cash -= bet;
    u.stats.wagered += bet;

    const reels = [0, 1, 2].map(() => SLOT_SYMBOLS[randInt(0, SLOT_SYMBOLS.length - 1)]);
    let mult = 0;
    if (reels[0] === reels[1] && reels[1] === reels[2]) mult = reels[0] === '💎' ? 8.5 : 4.2;
    else if (reels[0] === reels[1] || reels[1] === reels[2] || reels[0] === reels[2]) mult = 1.35;

    const payout = Math.floor(bet * mult);
    const won = payout > 0;
    if (won) { u.cash += payout; u.stats.wins += 1; } else { u.stats.losses += 1; }
    await saveDb();

    const status = won ? `Gain : +${formatMoney(payout)} (x${mult})` : `Perte : -${formatMoney(bet)}`;
    return replyPng(message, await renderSlotsCard(u, reels, bet, status, won));
}

async function handleCoinflip(message, args) {
    const u = getUser(message.author.id, message.author);
    const choice = String(args[0] || '').toLowerCase();
    const bet = parseAmount(args[1], u.cash);
    if (!['pile', 'face'].includes(choice) || !bet || u.cash < bet) {
        return replyV2(message, { title: '🪙 Coinflip', body: 'Utilisation : `*coinflip <pile|face> <mise|all>`' });
    }

    u.cash -= bet;
    u.stats.wagered += bet;

    const result = Math.random() < 0.5 ? 'pile' : 'face';
    const won = result === choice;
    const payout = won ? Math.floor(bet * 1.85) : 0;
    if (won) { u.cash += payout; u.stats.wins += 1; } else { u.stats.losses += 1; }
    await saveDb();

    const status = won ? `Gagné : +${formatMoney(payout)}` : `Perdu : -${formatMoney(bet)}`;
    return replyPng(message, await renderCoinflipCard(u, choice, result, bet, status, won));
}

async function handleDice(message, args) {
    const u = getUser(message.author.id, message.author);
    const guess = parseInt(args[0], 10);
    const bet = parseAmount(args[1], u.cash);
    if (Number.isNaN(guess) || guess < 1 || guess > 6 || !bet || u.cash < bet) {
        return replyV2(message, { title: '🎲 Dice', body: 'Utilisation : `*dice <1-6> <mise|all>`' });
    }

    u.cash -= bet;
    u.stats.wagered += bet;

    const roll = randInt(1, 6);
    const won = roll === guess;
    const payout = won ? Math.floor(bet * 3.8) : 0;
    if (won) { u.cash += payout; u.stats.wins += 1; } else { u.stats.losses += 1; }
    await saveDb();

    const status = won ? `Exact ! +${formatMoney(payout)}` : `Raté : -${formatMoney(bet)}`;
    return replyPng(message, await renderDiceCard(u, roll, guess, bet, status, won));
}

async function handleCrash(message, args) {
    const u = getUser(message.author.id, message.author);
    const bet = parseAmount(args[0], u.cash);
    if (!bet || u.cash < bet) {
        return replyV2(message, { title: '🚀 Crash', body: 'Utilisation : `*crash <mise|all> [cible_1.1-3.5]`' });
    }

    let targetMult = Number(String(args[1] || '').replace(',', '.'));
    if (!Number.isFinite(targetMult) || targetMult < 1.1 || targetMult > 3.5) {
        targetMult = Number((1.2 + Math.random() * 1.5).toFixed(2));
    } else {
        targetMult = Number(targetMult.toFixed(2));
    }

    u.cash -= bet;
    u.stats.wagered += bet;

    const crashPoint = Number((1 + Math.random() * 2.5).toFixed(2));
    const won = crashPoint >= targetMult;
    const payout = won ? Math.floor(bet * targetMult) : 0;
    if (won) { u.cash += payout; u.stats.wins += 1; } else { u.stats.losses += 1; }
    await saveDb();

    const status = won ? `Encaissé : +${formatMoney(payout)}` : `Crash : -${formatMoney(bet)}`;
    return replyPng(message, await renderCrashCard(u, crashPoint, targetMult, bet, status, won));
}

async function handleSpin(message, args) {
    const u = getUser(message.author.id, message.author);
    const bet = parseAmount(args[0], u.cash);
    if (!bet || u.cash < bet) {
        return replyV2(message, { title: '🎡 Spin', body: 'Utilisation : `*spin <mise|all>`' });
    }
    u.cash -= bet;
    u.stats.wagered += bet;
    const mult = [0, 0, 0.45, 0.85, 1.3, 1.9, 3.0][randInt(0, 6)];
    const payout = Math.floor(bet * mult);
    const won = payout > 0;
    if (won) { u.cash += payout; u.stats.wins += 1; } else { u.stats.losses += 1; }
    await saveDb();
    return replyPng(message, await renderActionCard(u, 'SPIN', `Roue : x${mult}`, won ? `Gain : +${formatMoney(payout)}` : `Perte : -${formatMoney(bet)}`, won ? 'win' : 'loss', bet));
}

async function handleScratch(message, args) {
    const u = getUser(message.author.id, message.author);
    const bet = parseAmount(args[0], u.cash);
    if (!bet || u.cash < bet) {
        return replyV2(message, { title: '🎟️ Scratch', body: 'Utilisation : `*scratch <mise|all>`' });
    }
    u.cash -= bet;
    u.stats.wagered += bet;
    const mult = [0, 0, 0, 0.4, 0.8, 1.25, 2.0, 3.2][randInt(0, 7)];
    const payout = Math.floor(bet * mult);
    const won = payout > 0;
    if (won) { u.cash += payout; u.stats.wins += 1; } else { u.stats.losses += 1; }
    await saveDb();
    return replyPng(message, await renderActionCard(u, 'SCRATCH', `Ticket : x${mult}`, won ? `Gain : +${formatMoney(payout)}` : `Perte : -${formatMoney(bet)}`, won ? 'win' : 'loss', bet));
}

async function handleBlackjack(message, args) {
    const u = getUser(message.author.id, message.author);
    const bet = parseAmount(args[0], u.cash);
    if (!bet || u.cash < bet) {
        return replyV2(message, { title: '🃏 Blackjack', body: 'Utilisation : `*blackjack <mise|all>`' });
    }
    u.cash -= bet;
    u.stats.wagered += bet;
    await saveDb();

    const pCards = [drawCard(), drawCard()];
    const dCards = [drawCard(), drawCard()];
    const row = new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId('bj_hit').setLabel('Tirer').setStyle(ButtonStyle.Primary),
        new ButtonBuilder().setCustomId('bj_stand').setLabel('Rester').setStyle(ButtonStyle.Secondary)
    );
    const sent = await replyPng(message, await renderBlackjackCard(u, bet, pCards, evaluateHand(pCards), [dCards[0], '??'], evaluateHand([dCards[0]]), 'Partie en cours — Tire ou Reste', 'neutral'), [row]);

    const timer = setTimeout(async () => {
        const state = activeBlackjacks.get(sent.id);
        if (!state) return;
        activeBlackjacks.delete(sent.id);
        const player = getUser(state.userId);
        player.cash += state.bet;
        await saveDb();
        await sent.edit({ components: [] }).catch(() => {});
    }, 120000);

    activeBlackjacks.set(sent.id, { userId: message.author.id, bet, pCards, dCards, timer });
}

async function handleDuel(message, args) {
    const p1 = getUser(message.author.id, message.author);
    const target = message.mentions.users.first();
    if (!target || target.bot || target.id === message.author.id) {
        return replyV2(message, { title: '⚔️ Duel', body: 'Utilisation : `*duel <@membre> <mise|all>`' });
    }
    const bet = parseAmount(args[1], p1.cash);
    if (!bet || p1.cash < bet) {
        return replyV2(message, { title: '⚔️ Duel', body: 'Mise invalide ou cash insuffisant.' });
    }
    const p2 = getUser(target.id, target);
    if (p2.cash < bet) {
        return replyV2(message, { title: '⚔️ Duel', body: `**${p2.username}** n’a pas assez de cash.` });
    }
    const row = new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId('duel_accept').setLabel('Accepter').setStyle(ButtonStyle.Success),
        new ButtonBuilder().setCustomId('duel_decline').setLabel('Refuser').setStyle(ButtonStyle.Danger)
    );
    const sent = await replyV2(message, {
        title: '⚔️ Défi en duel',
        body: `**${p1.username}** défie **${p2.username}** pour **${formatMoney(bet)}** !`,
        components: [row]
    });
    const timer = setTimeout(async () => {
        if (!activeDuels.has(sent.id)) return;
        activeDuels.delete(sent.id);
        await sent.edit({ flags: MessageFlags.IsComponentsV2, components: [makeContainer('⚔️ Duel expiré', 'Le défi a expiré.')] }).catch(() => {});
    }, 90000);
    activeDuels.set(sent.id, { p1Id: message.author.id, p2Id: target.id, bet, timer });
}

async function handleLeaderboard(message) {
    const db = getDb();
    const entries = Object.entries(db.users || {})
        .map(([id, usr]) => ({
            name: usr?.username || `Joueur_${id.slice(-4)}`,
            total: (Number(usr?.cash) || 0) + (Number(usr?.bank) || 0)
        }))
        .sort((a, b) => b.total - a.total);
    return replyPng(message, await renderLeaderboardCard(entries));
}
client.on('interactionCreate', async (interaction) => {
    try {
        if (interaction.isModalSubmit() && interaction.customId.startsWith('auction_modal_')) {
            await handleAuctionModal(interaction);
            return;
        }
        if (!interaction.isButton()) return;
        if (interaction.customId === 'auction_bid') {
            await handleAuctionButton(interaction);
            return;
        }
        if (interaction.customId.startsWith('help_')) {
            const tab = interaction.customId.replace('help_', '');
            await interaction.update({ files: [await renderHelpCard(tab)], components: [helpRow(tab)] });
            return;
        }
        if (interaction.customId === 'kyuro_casino_role_btn') {
            const roleId = getDb().casinoRoles?.[interaction.guild?.id];
            const role = roleId ? await interaction.guild.roles.fetch(roleId).catch(() => null) : null;
            if (!role) return interaction.reply({ content: 'Aucun rôle casino configuré.', flags: MessageFlags.Ephemeral });
            const member = await interaction.guild.members.fetch(interaction.user.id).catch(() => null);
            if (!member) return interaction.reply({ content: 'Membre introuvable.', flags: MessageFlags.Ephemeral });
            if (member.roles.cache.has(role.id)) {
                await member.roles.remove(role.id).catch(() => null);
                return interaction.reply({ content: `Rôle **${role.name}** retiré.`, flags: MessageFlags.Ephemeral });
            }
            await member.roles.add(role.id).catch(() => null);
            return interaction.reply({ content: `Rôle **${role.name}** attribué !`, flags: MessageFlags.Ephemeral });
        }
        if (interaction.customId === 'reset_confirm' || interaction.customId === 'reset_cancel') {
            const pending = pendingResets.get(interaction.message.id);
            if (!pending || pending.ownerId !== interaction.user.id) {
                return interaction.reply({ content: 'Action réservée à l’Owner.', flags: MessageFlags.Ephemeral });
            }
            clearTimeout(pending.timer);
            pendingResets.delete(interaction.message.id);
            if (interaction.customId === 'reset_cancel') {
                return interaction.update({ flags: MessageFlags.IsComponentsV2, components: [makeContainer('♻️ Reset annulé', 'Aucune donnée modifiée.')] });
            }
            await resetEconomyKeepConfigs();
            return interaction.update({ flags: MessageFlags.IsComponentsV2, components: [makeContainer('♻️ Économie réinitialisée', 'Profils remis à zéro.')] });
        }

        const duel = activeDuels.get(interaction.message.id);
        if (duel) {
            if (interaction.user.id !== duel.p2Id) {
                return interaction.reply({ content: 'Seul le joueur défié peut répondre.', flags: MessageFlags.Ephemeral });
            }
            await withLock(`duel:${interaction.message.id}`, async () => {
                if (!activeDuels.has(interaction.message.id)) return;
                clearTimeout(duel.timer);
                activeDuels.delete(interaction.message.id);
                const p1 = getUser(duel.p1Id);
                const p2 = getUser(duel.p2Id, interaction.user);
                if (interaction.customId === 'duel_decline') {
                    return interaction.update({ flags: MessageFlags.IsComponentsV2, components: [makeContainer('⚔️ Duel refusé', `**${p2.username}** a refusé.`)] });
                }
                if (p1.cash < duel.bet || p2.cash < duel.bet) {
                    return interaction.update({ flags: MessageFlags.IsComponentsV2, components: [makeContainer('⚔️ Duel annulé', 'Cash insuffisant.')] });
                }
                p1.stats.wagered += duel.bet;
                p2.stats.wagered += duel.bet;
                const p1Wins = Math.random() < 0.5;
                const prize = Math.floor(duel.bet * 1.85);
                if (p1Wins) {
                    p1.cash = Math.max(0, p1.cash - duel.bet) + prize;
                    p2.cash = Math.max(0, p2.cash - duel.bet);
                    p1.stats.wins += 1; p2.stats.losses += 1;
                } else {
                    p2.cash = Math.max(0, p2.cash - duel.bet) + prize;
                    p1.cash = Math.max(0, p1.cash - duel.bet);
                    p2.stats.wins += 1; p1.stats.losses += 1;
                }
                await saveDb();
                const winner = p1Wins ? p1 : p2;
                await interaction.update({ flags: MessageFlags.IsComponentsV2, components: [makeContainer('⚔️ Résultat du duel', `Victoire de **${winner.username}** (+**${formatMoney(prize)}**) !`)] });
            });
            return;
        }

        const bj = activeBlackjacks.get(interaction.message.id);
        if (bj) {
            if (interaction.user.id !== bj.userId) {
                return interaction.reply({ content: 'Cette partie ne t’appartient pas.', flags: MessageFlags.Ephemeral });
            }
            await withLock(`bj:${interaction.message.id}`, async () => {
                const current = activeBlackjacks.get(interaction.message.id);
                if (!current) return;
                const u = getUser(current.userId, interaction.user);
                let finished = false, outcome = 'neutral', statusText = 'Partie en cours';

                if (interaction.customId === 'bj_hit') {
                    current.pCards.push(drawCard());
                    const pv = evaluateHand(current.pCards);
                    if (pv > 21) { finished = true; outcome = 'loss'; u.stats.losses += 1; statusText = `Bust (${pv}) — Perdu ${formatMoney(current.bet)}`; }
                    else statusText = `Score ${pv} — Tire ou Reste`;
                } else if (interaction.customId === 'bj_stand') {
                    finished = true;
                    while (evaluateHand(current.dCards) < 17) current.dCards.push(drawCard());
                    const pv = evaluateHand(current.pCards), dv = evaluateHand(current.dCards);
                    if (dv > 21 || pv > dv) { outcome = 'win'; const w = Math.floor(current.bet * 2); u.cash += w; u.stats.wins += 1; statusText = `Victoire (${pv} vs ${dv}) : +${formatMoney(w)}`; }
                    else if (pv === dv) { outcome = 'neutral'; u.cash += current.bet; statusText = `Égalité (${pv} vs ${dv}) — Mise rendue`; }
                    else { outcome = 'loss'; u.stats.losses += 1; statusText = `Défaite (${pv} vs ${dv}) — -${formatMoney(current.bet)}`; }
                }

                if (finished) { clearTimeout(current.timer); activeBlackjacks.delete(interaction.message.id); }
                await saveDb();
                const dShown = finished ? current.dCards : [current.dCards[0], '??'];
                const dValShown = finished ? evaluateHand(current.dCards) : evaluateHand([current.dCards[0]]);
                await interaction.update({
                    files: [await renderBlackjackCard(u, current.bet, current.pCards, evaluateHand(current.pCards), dShown, dValShown, statusText, outcome)],
                    components: finished ? [] : interaction.message.components
                });
            });
        }
    } catch (err) {
        console.error('[Interaction] Erreur :', err.message);
    }
});

client.on('messageCreate', async (message) => {
    try {
        if (!message.author || message.author.bot || !message.guild || !message.content.startsWith(PREFIX)) return;
        const args = message.content.slice(PREFIX.length).trim().split(/\s+/);
        const cmd = (args.shift() || '').toLowerCase();
        if (!cmd) return;

        if (cmd === 'setcasino' || cmd === 'casinochannel') {
            if (!isSuperOwner(message.author)) return replyV2(message, { title: '⛔ Accès refusé', body: 'Réservé au Super Owner.' });
            const db = getDb();
            if (['off', 'reset', 'clear'].includes((args[0] || '').toLowerCase())) {
                delete db.casinoCategories[message.guild.id];
                await saveDb();
                return replyV2(message, { title: '🔓 Restriction levée', body: 'Commandes autorisées sur tout le serveur.' });
            }
            const targetId = await resolveCasinoTargetId(message, args[0]);
            if (!targetId) return replyV2(message, { title: '🎰 SetCasino', body: 'Utilisation : `*setcasino <ID|off>`' });
            db.casinoCategories[message.guild.id] = targetId;
            await saveDb();
            return replyV2(message, { title: '🎰 Cible configurée', body: `Salon/Catégorie : \`${targetId}\`.` });
        }

        if (cmd === 'owner' || cmd === 'unowner') {
            if (!isSuperOwner(message.author)) return replyV2(message, { title: '⛔ Accès refusé', body: 'Réservé au Super Owner.' });
            const rawId = (message.mentions.users.first()?.id || args[0] || '').replace(/[<@!>]/g, '').trim();
            if (!rawId) return replyV2(message, { title: '👑 Owners', body: `Utilisation : \`*${cmd} <id>\`` });
            const db = getDb();
            db.owners = cmd === 'owner' ? [...new Set([...db.owners, rawId])] : db.owners.filter((id) => id !== rawId);
            await saveDb();
            return replyV2(message, { title: '👑 Owners mis à jour', body: `ID concerné : \`${rawId}\`.` });
        }

        if (cmd === 'setvoc') {
            if (!isBotOwner(message.author)) return replyV2(message, { title: '⛔ Accès refusé', body: 'Réservé aux Owners.' });
            const db = getDb();
            if (['off', 'reset', 'clear'].includes((args[0] || '').toLowerCase())) {
                delete db.casinoVoiceChannels[message.guild.id];
                await saveDb();
                return replyV2(message, { title: '🔇 Vocal désactivé', body: 'Récompenses vocales coupées.' });
            }
            const cleaned = String(args[0] || '').replace(/[<#>]/g, '').trim();
            const voiceId = cleaned || message.member?.voice?.channelId || null;
            const ch = voiceId ? await message.guild.channels.fetch(voiceId).catch(() => null) : null;
            if (!ch || (ch.type !== ChannelType.GuildVoice && ch.type !== ChannelType.GuildStageVoice)) {
                return replyV2(message, { title: '🎙️ Vocal Casino', body: 'Utilisation : `*setvoc <#vocal|ID_vocal|off>`' });
            }
            db.casinoVoiceChannels[message.guild.id] = ch.id;
            await saveDb();
            return replyV2(message, { title: '🎙️ Vocal configuré', body: `Salon **${ch.name}** (+**${formatMoney(VOC_REWARD_PER_MIN)}**/min).` });
        }

        if (cmd === 'panelrole' || cmd === 'panerole') {
            if (!isBotOwner(message.author)) return replyV2(message, { title: '⛔ Accès refusé', body: 'Réservé aux Owners.' });
            const rawRole = (message.mentions.roles.first()?.id || args[0] || '').replace(/[<@&>]/g, '').trim();
            const role = rawRole ? await message.guild.roles.fetch(rawRole).catch(() => null) : null;
            if (!role) return replyV2(message, { title: '🎰 Panel Rôle', body: 'Utilisation : `*panelrole <@rôle|ID_rôle>`' });
            const db = getDb();
            db.casinoRoles[message.guild.id] = role.id;
            await saveDb();

            const row = new ActionRowBuilder().addComponents(
                new ButtonBuilder().setCustomId('kyuro_casino_role_btn').setLabel('🎰 Accès Casino').setStyle(ButtonStyle.Primary)
            );
            const liveDesc = [
                `Bienvenue au **Kyuro Casino** — tables de jeux, banque, business et enchères dans un cadre sombre et doré.`,
                `Clique sur **🎰 Accès Casino** pour activer ou retirer le rôle **${role.name}** et rejoindre l’action.`
            ].join('\n');
            await message.channel.send({
                flags: MessageFlags.IsComponentsV2,
                components: [makeContainer('🎰 KYURO CASINO', liveDesc, 'Kyuro Casino • Clique sur le bouton ci-dessous'), row],
                allowedMentions: { parse: [] }
            });
            return;
        }

        if (cmd === 'exportdata' || cmd === 'importdata') {
            if (!isBotOwner(message.author)) return replyV2(message, { title: '⛔ Accès refusé', body: 'Réservé aux Owners.' });
            if (cmd === 'exportdata') {
                const snap = exportDbSnapshot();
                const att = Buffer.from(snap, 'utf8');
                return message.reply({
                    content: '💾 Snapshot prêt : place ce contenu dans `KYURO_DB_SNAPSHOT` sur Render ou utilise `*importdata <texte>` après un redeploy.',
                    files: [{ attachment: att, name: 'kyuro-snapshot.txt' }]
                }).catch(() => {});
            }
            const rawSnap = args.join('').trim() || message.attachments.first()?.url;
            if (!rawSnap) return replyV2(message, { title: '📥 Importdata', body: 'Utilisation : `*importdata <snapshot_base64>`' });
            let payloadText = rawSnap;
            if (/^https?:\/\//i.test(rawSnap)) {
                const res = await fetch(rawSnap);
                payloadText = await res.text();
            }
            await importDbSnapshot(payloadText);
            return replyV2(message, { title: '📥 Import réussi', body: 'Toutes les données joueurs ont été restaurées et sauvegardées.' });
        }

        if (!isChannelAllowed(message)) {
            const warn = await message.channel.send({ content: `<@${message.author.id}> Commandes réservées au salon/catégorie casino.` }).catch(() => null);
            if (warn) setTimeout(() => warn.delete().catch(() => {}), 4500);
            return;
        }

        getUser(message.author.id, message.author);

        if (cmd === 'enchère' || cmd === 'enchere') {
            await handleAuctionCommand(message, args, (payload) => replyV2(message, payload));
            return;
        }

        if (cmd === 'setmoney') {
            if (!isBotOwner(message.author)) return replyV2(message, { title: '⛔ Accès refusé', body: 'Réservé aux Owners.' });
            const target = message.mentions.users.first();
            const amt = parseAmount(args[1], Number.MAX_SAFE_INTEGER);
            if (!target || !amt) return replyV2(message, { title: '💰 SetMoney', body: 'Utilisation : `*setmoney <@membre> <montant>`' });
            const tu = getUser(target.id, target);
            tu.cash = amt;
            await saveDb();
            return replyV2(message, { title: '💰 Solde mis à jour', body: `Cash de **${tu.username}** : **${formatMoney(amt)}**.` });
        }

        if (cmd === 'reseteconomy') {
            if (!isBotOwner(message.author)) return replyV2(message, { title: '⛔ Accès refusé', body: 'Réservé aux Owners.' });
            const row = new ActionRowBuilder().addComponents(
                new ButtonBuilder().setCustomId('reset_confirm').setLabel('Confirmer').setStyle(ButtonStyle.Danger),
                new ButtonBuilder().setCustomId('reset_cancel').setLabel('Annuler').setStyle(ButtonStyle.Secondary)
            );
            const sent = await replyV2(message, { title: '⚠️ Confirmation requise', body: 'Remettre à zéro l’économie des joueurs ?', components: [row] });
            const timer = setTimeout(() => { pendingResets.delete(sent.id); sent.edit({ components: [] }).catch(() => {}); }, 30000);
            pendingResets.set(sent.id, { ownerId: message.author.id, timer });
            return;
        }

        const locked = await withLock(`user:${message.author.id}`, async () => {
            switch (cmd) {
                case 'help': return replyPng(message, await renderHelpCard('eco'), [helpRow('eco')]);
                case 'balance': case 'bal': return handleBalance(message);
                case 'deposit': case 'dep': return handleDeposit(message, args);
                case 'withdraw': case 'with': return handleWithdraw(message, args);
                case 'work': return handleWork(message);
                case 'daily': return handleDaily(message);
                case 'crime': return handleCrime(message);
                case 'mine': return handleMine(message);
                case 'fish': return handleFish(message);
                case 'pay': return handleTransfer(message, args, 'PAY');
                case 'gift': return handleTransfer(message, args, 'GIFT');
                case 'rob': return handleRob(message);
                case 'hack': return handleHack(message);
                case 'heist': return handleHeist(message);
                case 'monopoly': case 'immo': return handleMonopoly(message, args);
                case 'crypto': case 'bourse': return handleCrypto(message, args);
                case 'roulette': case 'rl': return handleRoulette(message, args);
                case 'slots': case 'slot': return handleSlots(message, args);
                case 'coinflip': case 'cf': return handleCoinflip(message, args);
                case 'dice': return handleDice(message, args);
                case 'crash': return handleCrash(message, args);
                case 'spin': return handleSpin(message, args);
                case 'scratch': return handleScratch(message, args);
                case 'blackjack': case 'bj': return handleBlackjack(message, args);
                case 'duel': return handleDuel(message, args);
                case 'leaderboard': case 'lb': case 'top': return handleLeaderboard(message);
                default: return null;
            }
        });

        if (locked.locked) {
            const msg = await message.channel.send({ content: `<@${message.author.id}> Une action est déjà en cours sur ton compte.` }).catch(() => null);
            if (msg) setTimeout(() => msg.delete().catch(() => {}), 3000);
        }
    } catch (err) {
        console.error('[MessageCreate] Erreur :', err.message);
    }
});

setInterval(async () => {
    try {
        const vocMap = getDb().casinoVoiceChannels || {};
        let credited = false;
        for (const [guildId, channelId] of Object.entries(vocMap)) {
            if (!channelId) continue;
            const guild = client.guilds.cache.get(guildId) || await client.guilds.fetch(guildId).catch(() => null);
            if (!guild) continue;
            const ch = guild.channels.cache.get(channelId) || await guild.channels.fetch(channelId).catch(() => null);
            if (!ch || !ch.members) continue;
            for (const [, member] of ch.members) {
                if (!member || member.user.bot || member.voice.selfDeaf || member.voice.serverDeaf) continue;
                getUser(member.id, member.user).cash += VOC_REWARD_PER_MIN;
                credited = true;
            }
        }
        if (credited) await saveDb();
    } catch (err) {
        console.error('[Vocal] Erreur tick :', err.message);
    }
}, 60000);

startCryptoLoop();

process.on('unhandledRejection', (reason) => console.error('[Process] Unhandled Rejection :', reason));
process.on('uncaughtException', (err) => console.error('[Process] Uncaught Exception :', err.message));

client.once('clientReady', () => console.log(`[Bot] Kyuro Casino V2 prêt : ${client.user.tag}`));
client.login(process.env.DISCORD_TOKEN).catch((err) => console.error('[Login] Échec connexion Discord :', err.message));
