const http = require('http');
const {
    Client,
    GatewayIntentBits,
    ActionRowBuilder,
    ButtonBuilder,
    ButtonStyle,
    MessageFlags,
    ChannelType
} = require('discord.js');
const {
    PREFIX,
    CURRENCY,
    PORT,
    VOC_REWARD_PER_MIN,
    COOLDOWNS,
    BUILDINGS_CATALOG,
    RED_NUMBERS,
    SLOT_SYMBOLS
} = require('./config');
const {
    getDb,
    loadDbSync,
    saveDb,
    resetEconomyKeepConfigs,
    getUser,
    isSuperOwner,
    isBotOwner,
    withLock,
    parseAmount,
    parseDecimalAmount,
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
const { startCryptoLoop } = require('./crypto');
const {
    makeContainer,
    handleAuctionCommand,
    handleAuctionButton,
    handleAuctionModal
} = require('./auctions');

loadDbSync();

http.createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Kyuro Casino V2 OK\n');
}).listen(PORT, '0.0.0.0', () => {
    console.log(`[HTTP] Serveur keep-alive actif sur le port ${PORT}`);
});

const client = new Client({
    intents: [
        GatewayIntentBits.Guilds,
        GatewayIntentBits.GuildMessages,
        GatewayIntentBits.MessageContent,
        GatewayIntentBits.GuildMembers,
        GatewayIntentBits.GuildVoiceStates
    ]
});

const activeBlackjacks = new Map();
const activeDuels = new Map();
const pendingResets = new Map();

function replyV2(message, { title, body, footer, components = [] }) {
    return message.reply({
        flags: MessageFlags.IsComponentsV2,
        components: [makeContainer(title, body, footer), ...components],
        allowedMentions: { parse: [] }
    });
}

function replyPng(message, attachment, components = []) {
    return message.reply({
        files: [attachment],
        components,
        allowedMentions: { parse: [] }
    });
}

function helpRow(activeTab = 'eco') {
    const current = ['eco', 'gamble', 'biz', 'owner'].includes(activeTab) ? activeTab : 'eco';
    return new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId('help_eco').setLabel('Économie').setStyle(current === 'eco' ? ButtonStyle.Primary : ButtonStyle.Secondary),
        new ButtonBuilder().setCustomId('help_gamble').setLabel('Jeux').setStyle(current === 'gamble' ? ButtonStyle.Primary : ButtonStyle.Secondary),
        new ButtonBuilder().setCustomId('help_biz').setLabel('Monopoly & Crypto').setStyle(current === 'biz' ? ButtonStyle.Primary : ButtonStyle.Secondary),
        new ButtonBuilder().setCustomId('help_owner').setLabel('Owner').setStyle(current === 'owner' ? ButtonStyle.Primary : ButtonStyle.Secondary)
    );
}

function isChannelAllowed(message) {
    const db = getDb();
    const allowedId = db.casinoCategories?.[message.guild?.id];
    if (!allowedId) return true;
    return message.channel.id === allowedId || message.channel.parentId === allowedId;
}

async function resolveCasinoTargetId(message, rawArg) {
    const cleaned = String(rawArg || '').replace(/[<#>]/g, '').trim();
    if (cleaned) {
        const fetched = await message.guild.channels.fetch(cleaned).catch(() => null);
        if (fetched) {
            if (fetched.type === ChannelType.GuildCategory || fetched.type === ChannelType.GuildText) {
                return fetched.id;
            }
            if (fetched.parentId) return fetched.parentId;
        }
    }
    return message.channel.parentId || message.channel.id || null;
}

function getBuildingMetrics(userObj) {
    const list = Array.isArray(userObj.buildings) ? userObj.buildings : [];
    const maxResidents = list.reduce((acc, b) => acc + (Number(b.maxResidents) || 0), 0);
    const residentsTotal = list.reduce((acc, b) => acc + (Number(b.residents) || 0), 0);
    return { maxResidents, residentsTotal };
}

function getPendingRent(userObj) {
    const list = Array.isArray(userObj.buildings) ? userObj.buildings : [];
    const now = Date.now();
    return list.reduce((sum, b) => {
        const last = Number(b.lastCollect) || now;
        const hours = Math.min(24, Math.max(0, (now - last) / 3600000));
        const res = Number(b.residents) || 0;
        const rate = Number(b.rentPerResident) || 65;
        return sum + Math.floor(hours * res * rate);
    }, 0);
}

function drawCard() {
    const ranks = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'];
    const suits = ['S', 'H', 'D', 'C'];
    return `${ranks[randInt(0, ranks.length - 1)]}${suits[randInt(0, suits.length - 1)]}`;
}

function evaluateHand(cards) {
    let total = 0;
    let aces = 0;
    for (const c of cards) {
        const rank = String(c).slice(0, -1);
        if (rank === 'A') {
            total += 11;
            aces += 1;
        } else if (['K', 'Q', 'J'].includes(rank)) {
            total += 10;
        } else {
            total += parseInt(rank, 10) || 0;
        }
    }
    while (total > 21 && aces > 0) {
        total -= 10;
        aces -= 1;
    }
    return total;
}

async function handleBalance(message) {
    const target = message.mentions.users.first() || message.author;
    const u = getUser(target.id, target);
    const info = u.buildings.length > 0
        ? `Parc immobilier : ${u.buildings.length} bien(s) • Loyers en attente : +${formatMoney(getPendingRent(u), CURRENCY)}`
        : 'Aucun bien immobilier • Prêt à jouer';
    return replyPng(message, await renderWalletCard(u, info));
}

async function handleDeposit(message, args) {
    const u = getUser(message.author.id, message.author);
    const amt = parseAmount(args[0], u.cash);
    if (!amt || u.cash < amt) {
        return replyV2(message, { title: '🏦 Dépôt banque', body: 'Utilisation : `*deposit <montant|all>` (cash insuffisant ou montant invalide).' });
    }
    u.cash -= amt;
    u.bank += amt;
    await saveDb();
    return replyPng(message, await renderWalletCard(u, `Dépôt effectué : +${formatMoney(amt, CURRENCY)} vers la banque`));
}

async function handleWithdraw(message, args) {
    const u = getUser(message.author.id, message.author);
    const amt = parseAmount(args[0], u.bank);
    if (!amt || u.bank < amt) {
        return replyV2(message, { title: '🏧 Retrait banque', body: 'Utilisation : `*withdraw <montant|all>` (solde bancaire insuffisant ou montant invalide).' });
    }
    u.bank -= amt;
    u.cash += amt;
    await saveDb();
    return replyPng(message, await renderWalletCard(u, `Retrait effectué : +${formatMoney(amt, CURRENCY)} en cash`));
}

async function handleWork(message) {
    const u = getUser(message.author.id, message.author);
    const now = Date.now();
    const elapsed = now - (u.cooldowns.work || 0);
    if (elapsed < COOLDOWNS.work) {
        return replyV2(message, { title: '💼 Travail', body: `Reviens dans **${formatCooldown(COOLDOWNS.work - elapsed)}**.` });
    }
    u.cooldowns.work = now;
    const gain = randInt(60, 210);
    u.cash += gain;
    await saveDb();

    const jobs = [
        `Shift nocturne terminé (+${formatMoney(gain, CURRENCY)})`,
        `Maintenance matériel validée (+${formatMoney(gain, CURRENCY)})`,
        `Mission freelance payée (+${formatMoney(gain, CURRENCY)})`
    ];
    return replyPng(message, await renderActionCard(u, 'WORK', jobs[randInt(0, jobs.length - 1)], `Nouveau cash : ${formatMoney(u.cash, CURRENCY)}`, 'win'));
}

async function handleDaily(message) {
    const u = getUser(message.author.id, message.author);
    const now = Date.now();
    const elapsed = now - (u.cooldowns.daily || 0);
    if (elapsed < COOLDOWNS.daily) {
        return replyV2(message, { title: '🎁 Daily', body: `Bonus quotidien disponible dans **${formatCooldown(COOLDOWNS.daily - elapsed)}**.` });
    }
    u.cooldowns.daily = now;
    const gain = randInt(180, 520);
    u.cash += gain;
    await saveDb();
    return replyPng(message, await renderActionCard(u, 'DAILY', `Récompense journalière : +${formatMoney(gain, CURRENCY)}`, `Cash : ${formatMoney(u.cash, CURRENCY)}`, 'win'));
}

async function handleCrime(message) {
    const u = getUser(message.author.id, message.author);
    const now = Date.now();
    const elapsed = now - (u.cooldowns.crime || 0);
    if (elapsed < COOLDOWNS.crime) {
        return replyV2(message, { title: '🕵️ Crime', body: `Patiente **${formatCooldown(COOLDOWNS.crime - elapsed)}**.` });
    }
    u.cooldowns.crime = now;
    const success = Math.random() < 0.38;

    if (success) {
        const gain = randInt(110, 380);
        u.cash += gain;
        await saveDb();
        return replyPng(message, await renderActionCard(u, 'CRIME', `Coup réussi : +${formatMoney(gain, CURRENCY)}`, `Cash : ${formatMoney(u.cash, CURRENCY)}`, 'win'));
    }

    const loss = Math.min(u.cash, randInt(80, 260));
    u.cash -= loss;
    await saveDb();
    return replyPng(message, await renderActionCard(u, 'CRIME', `Repéré ! Perte : -${formatMoney(loss, CURRENCY)}`, `Cash : ${formatMoney(u.cash, CURRENCY)}`, 'loss', loss));
}

async function handleMine(message) {
    const u = getUser(message.author.id, message.author);
    const now = Date.now();
    const elapsed = now - (u.cooldowns.mine || 0);
    if (elapsed < COOLDOWNS.mine) {
        return replyV2(message, { title: '⛏️ Mine', body: `Filon en recharge : **${formatCooldown(COOLDOWNS.mine - elapsed)}**.` });
    }
    u.cooldowns.mine = now;
    const ores = ['FER', 'CUIVRE', 'OR', 'DIAMANT', 'KYR', 'TITANE'];
    const ore = ores[randInt(0, ores.length - 1)];
    const gain = randInt(45, 240);
    u.cash += gain;
    await saveDb();
    return replyPng(message, await renderGridRewardCard(u, 'MINE', ore, gain, `Filon ${ore} repéré en profondeur`));
}

async function handleFish(message) {
    const u = getUser(message.author.id, message.author);
    const now = Date.now();
    const elapsed = now - (u.cooldowns.fish || 0);
    if (elapsed < COOLDOWNS.fish) {
        return replyV2(message, { title: '🎣 Pêche', body: `Ligne en attente : **${formatCooldown(COOLDOWNS.fish - elapsed)}**.` });
    }
    u.cooldowns.fish = now;
    const catches = ['GARDON', 'BROCHET', 'CARPE', 'PERLE', 'COFFRE', 'OR'];
    const item = catches[randInt(0, catches.length - 1)];
    const gain = randInt(40, 210);
    u.cash += gain;
    await saveDb();
    return replyPng(message, await renderGridRewardCard(u, 'FISH', item, gain, `Prise ${item} sortie de l'eau`));
}

async function handleTransfer(message, args, modeBadge) {
    const sender = getUser(message.author.id, message.author);
    const target = message.mentions.users.first();
    if (!target || target.bot || target.id === message.author.id) {
        return replyV2(message, { title: `💸 ${modeBadge}`, body: `Utilisation : \`*${modeBadge.toLowerCase()} <@membre> <montant|all>\`` });
    }
    const amt = parseAmount(args[1], sender.cash);
    if (!amt || sender.cash < amt) {
        return replyV2(message, { title: `💸 ${modeBadge}`, body: 'Montant invalide ou cash insuffisant.' });
    }
    const receiver = getUser(target.id, target);
    sender.cash -= amt;
    receiver.cash += amt;
    await saveDb();
    return replyPng(message, await renderActionCard(
        sender,
        modeBadge,
        `Envoyé : -${formatMoney(amt, CURRENCY)}`,
        `Bénéficiaire : ${receiver.username}`,
        'win',
        amt
    ));
}

async function handleRob(message) {
    const u = getUser(message.author.id, message.author);
    const target = message.mentions.users.first();
    if (!target || target.bot || target.id === message.author.id) {
        return replyV2(message, { title: '🥷 Rob', body: 'Utilisation : `*rob <@membre>`' });
    }
    const now = Date.now();
    const elapsed = now - (u.cooldowns.rob || 0);
    if (elapsed < COOLDOWNS.rob) {
        return replyV2(message, { title: '🥷 Rob', body: `Patiente **${formatCooldown(COOLDOWNS.rob - elapsed)}**.` });
    }

    const tu = getUser(target.id, target);
    u.cooldowns.rob = now;

    if ((tu.cash || 0) < 30) {
        await saveDb();
        return replyV2(message, { title: '🥷 Rob', body: `**${tu.username}** n'a pas assez de cash en poche.` });
    }

    const success = Math.random() < 0.42;
    const pct = randInt(12, 28) / 100;
    const amt = Math.min(tu.cash, Math.max(25, Math.floor(tu.cash * pct)));

    if (success) {
        tu.cash -= amt;
        u.cash += amt;
        await saveDb();
        return replyPng(message, await renderActionCard(u, 'ROB', `Vol réussi : +${formatMoney(amt, CURRENCY)}`, `Cible : ${tu.username}`, 'win', amt));
    }

    const penalty = Math.min(u.cash, amt);
    u.cash -= penalty;
    await saveDb();
    return replyPng(message, await renderActionCard(u, 'ROB', `Pris sur le fait : -${formatMoney(penalty, CURRENCY)}`, `Cible : ${tu.username}`, 'loss', penalty));
}

async function handleHack(message) {
    const u = getUser(message.author.id, message.author);
    const now = Date.now();
    const elapsed = now - (u.cooldowns.hack || 0);
    if (elapsed < COOLDOWNS.hack) {
        return replyV2(message, { title: '💻 Hack', body: `Patiente **${formatCooldown(COOLDOWNS.hack - elapsed)}**.` });
    }
    u.cooldowns.hack = now;
    const success = Math.random() < 0.45;

    if (success) {
        const gain = randInt(120, 440);
        u.cash += gain;
        u.stats.hacksSuccess += 1;
        await saveDb();
        return replyPng(message, await renderActionCard(u, 'HACK', `Intrusion réussie : +${formatMoney(gain, CURRENCY)}`, `Hacks réussis : ${u.stats.hacksSuccess}`, 'win'));
    }

    await saveDb();
    return replyPng(message, await renderActionCard(u, 'HACK', 'Connexion rejetée par le pare-feu', `Cash : ${formatMoney(u.cash, CURRENCY)}`, 'loss'));
}

async function handleHeist(message) {
    const u = getUser(message.author.id, message.author);
    const now = Date.now();
    const elapsed = now - (u.cooldowns.heist || 0);
    if (elapsed < COOLDOWNS.heist) {
        return replyV2(message, { title: '🏦 Heist', body: `Patiente **${formatCooldown(COOLDOWNS.heist - elapsed)}**.` });
    }
    u.cooldowns.heist = now;
    const success = Math.random() < 0.36;

    if (success) {
        const gain = randInt(250, 820);
        u.cash += gain;
        await saveDb();
        return replyPng(message, await renderActionCard(u, 'HEIST', `Coffre forcé : +${formatMoney(gain, CURRENCY)}`, `Cash : ${formatMoney(u.cash, CURRENCY)}`, 'win'));
    }

    const loss = Math.min(u.cash, randInt(110, 360));
    u.cash -= loss;
    await saveDb();
    return replyPng(message, await renderActionCard(u, 'HEIST', `Alarme déclenchée : -${formatMoney(loss, CURRENCY)}`, `Cash : ${formatMoney(u.cash, CURRENCY)}`, 'loss', loss));
}

async function handleMonopoly(message, args) {
    const u = getUser(message.author.id, message.author);
    const sub = (args[0] || 'info').toLowerCase();

    if (sub === 'shop' || sub === 'list') {
        const lines = Object.values(BUILDINGS_CATALOG).map((b) =>
            `• **${b.name}** (\`${b.id}\`) — Prix : **${formatMoney(b.price, CURRENCY)}** • Loyer : **${formatMoney(b.rentPerResident, CURRENCY)}/h/rés.** • Capacité : **${b.maxResidents}**`
        );
        return replyV2(message, { title: '🏙️ Kyuro Monopoly — Catalogue', body: lines.join('\n') });
    }

    if (sub === 'buy') {
        const tpl = BUILDINGS_CATALOG[String(args[1] || '').toLowerCase()];
        if (!tpl) {
            return replyV2(message, { title: '🏙️ Monopoly', body: 'Bien inconnu (`studio`, `residence`, `penthouse`, `citadel`). Tape `*monopoly shop`.' });
        }
        if (u.cash < tpl.price) {
            return replyV2(message, { title: '🏙️ Monopoly', body: `Cash insuffisant (**${formatMoney(tpl.price, CURRENCY)}** requis).` });
        }
        u.cash -= tpl.price;
        u.buildings.push({
            id: tpl.id,
            name: tpl.name,
            tier: tpl.tier,
            rentPerResident: tpl.rentPerResident,
            maxResidents: tpl.maxResidents,
            residents: 1,
            lastCollect: Date.now()
        });
        await saveDb();
    }

    if (sub === 'collect' || sub === 'loyer') {
        const rent = getPendingRent(u);
        const now = Date.now();
        for (const b of u.buildings) {
            b.lastCollect = now;
        }
        u.cash += rent;
        await saveDb();
    }

    const metrics = getBuildingMetrics(u);
    return replyPng(message, await renderMonopolyCard(u, getPendingRent(u), metrics.residentsTotal, metrics.maxResidents));
}

async function handleCrypto(message, args) {
    const db = getDb();
    const u = getUser(message.author.id, message.author);
    const sub = (args[0] || '').toLowerCase();

    if (sub === 'buy' || sub === 'invest') {
        const sym = String(args[1] || '').toUpperCase();
        const coin = db.cryptos[sym];
        if (!coin) {
            return replyV2(message, { title: '📈 Crypto', body: 'Actif invalide (`BTC`, `ETH`, `KYR`, `SOL`).' });
        }
        const spend = parseAmount(args[2], u.cash);
        if (!spend || u.cash < spend) {
            return replyV2(message, { title: '📈 Crypto', body: 'Utilisation : `*crypto buy <BTC|ETH|KYR|SOL> <montant$|all>`' });
        }
        const qty = Number((spend / coin.price).toFixed(6));
        if (qty <= 0) {
            return replyV2(message, { title: '📈 Crypto', body: 'Montant trop faible pour cet actif.' });
        }
        u.cash -= spend;
        u.crypto[sym] = Number(((u.crypto[sym] || 0) + qty).toFixed(6));
        await saveDb();
        return replyPng(message, await renderCryptoCard(u, sym, coin.name, coin.price, coin.history, u.crypto[sym]));
    }

    if (sub === 'sell') {
        const sym = String(args[1] || '').toUpperCase();
        const coin = db.cryptos[sym];
        if (!coin) {
            return replyV2(message, { title: '📉 Crypto', body: 'Actif invalide (`BTC`, `ETH`, `KYR`, `SOL`).' });
        }
        const held = Number(u.crypto[sym] || 0);
        const qty = parseDecimalAmount(args[2], held);
        if (!qty || qty <= 0 || held < qty) {
            return replyV2(message, { title: '📉 Crypto', body: 'Utilisation : `*crypto sell <BTC|ETH|KYR|SOL> <qté|all>`' });
        }
        const payout = Math.floor(qty * coin.price);
        u.crypto[sym] = Number(Math.max(0, held - qty).toFixed(6));
        u.cash += payout;
        await saveDb();
        return replyPng(message, await renderCryptoCard(u, sym, coin.name, coin.price, coin.history, u.crypto[sym]));
    }

    const sym = db.cryptos[sub.toUpperCase()] ? sub.toUpperCase() : 'KYR';
    const coin = db.cryptos[sym];
    return replyPng(message, await renderCryptoCard(u, sym, coin.name, coin.price, coin.history, u.crypto[sym] || 0));
}

async function handleRoulette(message, args) {
    const u = getUser(message.author.id, message.author);
    const rawChoice = String(args[0] || '').toLowerCase();
    const mapChoice = {
        rouge: 'rouge', red: 'rouge',
        noir: 'noir', black: 'noir',
        vert: 'vert', green: 'vert',
        pair: 'pair', even: 'pair',
        impair: 'impair', odd: 'impair'
    };
    const choice = mapChoice[rawChoice];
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
    else if (choice === color || choice ===parity) mult = 2;

    const payout = Math.floor(bet * mult);
    const won = payout > 0;
    if (won) {
        u.cash += payout;
        u.stats.wins += 1;
    } else {
        u.stats.losses += 1;
    }
    await saveDb();

    const status = won ? `Gain : +${formatMoney(payout, CURRENCY)}` : `Perte : -${formatMoney(bet, CURRENCY)}`;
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
    if (reels[0] === reels[1] && reels[1] === reels[2]) {
        mult = reels[0] === '💎' ? 8.5 : 4.2;
    } else if (reels[0] === reels[1] || reels[1] === reels[2] || reels[0] === reels[2]) {
        mult = 1.35;
    }

    const payout = Math.floor(bet * mult);
    const won = payout > 0;
    if (won) {
        u.cash += payout;
        u.stats.wins += 1;
    } else {
        u.stats.losses += 1;
    }
    await saveDb();

    const status = won ? `Gain : +${formatMoney(payout, CURRENCY)} (x${mult})` : `Perte : -${formatMoney(bet, CURRENCY)}`;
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

    if (won) {
        u.cash += payout;
        u.stats.wins += 1;
    } else {
        u.stats.losses += 1;
    }
    await saveDb();

    const status = won ? `Gagné : +${formatMoney(payout, CURRENCY)}` : `Perdu : -${formatMoney(bet, CURRENCY)}`;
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

    if (won) {
        u.cash += payout;
        u.stats.wins += 1;
    } else {
        u.stats.losses += 1;
    }
    await saveDb();

    const status = won ? `Exact ! +${formatMoney(payout, CURRENCY)}` : `Raté : -${formatMoney(bet, CURRENCY)}`;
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

    if (won) {
        u.cash += payout;
        u.stats.wins += 1;
    } else {
        u.stats.losses += 1;
    }
    await saveDb();

    const status = won ? `Encaissé : +${formatMoney(payout, CURRENCY)}` : `Crash : -${formatMoney(bet, CURRENCY)}`;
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

    const segments = [0, 0, 0.45, 0.85, 1.3, 1.9, 3.0];
    const mult = segments[randInt(0, segments.length - 1)];
    const payout = Math.floor(bet * mult);
    const won = payout > 0;

    if (won) {
        u.cash += payout;
        u.stats.wins += 1;
    } else {
        u.stats.losses += 1;
    }
    await saveDb();

    return replyPng(message, await renderActionCard(
        u,
        'SPIN',
        `Roue : x${mult}`,
        won ? `Gain : +${formatMoney(payout, CURRENCY)}` : `Perte : -${formatMoney(bet, CURRENCY)}`,
        won ? 'win' : 'loss',
        bet
    ));
}

async function handleScratch(message, args) {
    const u = getUser(message.author.id, message.author);
    const bet = parseAmount(args[0], u.cash);
    if (!bet || u.cash < bet) {
        return replyV2(message, { title: '🎟️ Scratch', body: 'Utilisation : `*scratch <mise|all>`' });
    }

    u.cash -= bet;
    u.stats.wagered += bet;

    const mults = [0, 0, 0, 0.4, 0.8, 1.25, 2.0, 3.2];
    const mult = mults[randInt(0, mults.length - 1)];
    const payout = Math.floor(bet * mult);
    const won = payout > 0;

    if (won) {
        u.cash += payout;
        u.stats.wins += 1;
    } else {
        u.stats.losses += 1;
    }
    await saveDb();

    return replyPng(message, await renderActionCard(
        u,
        'SCRATCH',
        `Ticket : x${mult}`,
        won ? `Gain : +${formatMoney(payout, CURRENCY)}` : `Perte : -${formatMoney(bet, CURRENCY)}`,
        won ? 'win' : 'loss',
        bet
    ));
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
    const pVal = evaluateHand(pCards);
    const dOpenVal = evaluateHand([dCards[0]]);

    const row = new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId('bj_hit').setLabel('Tirer').setStyle(ButtonStyle.Primary),
        new ButtonBuilder().setCustomId('bj_stand').setLabel('Rester').setStyle(ButtonStyle.Secondary)
    );

    const sent = await replyPng(
        message,
        await renderBlackjackCard(u, bet, pCards, pVal, [dCards[0], '??'], dOpenVal, 'Partie en cours — Tire ou Reste', 'neutral'),
        [row]
    );

    const timer = setTimeout(async () => {
        const state = activeBlackjacks.get(sent.id);
        if (!state) return;
        activeBlackjacks.delete(sent.id);
        const player = getUser(state.userId);
        player.cash += state.bet;
        await saveDb();
        await sent.edit({ components: [] }).catch(() => {});
    }, 120000);

    activeBlackjacks.set(sent.id, {
        userId: message.author.id,
        bet,
        pCards,
        dCards,
        timer
    });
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
        return replyV2(message, { title: '⚔️ Duel', body: `**${p2.username}** n'a pas assez de cash (**${formatMoney(bet, CURRENCY)}** requis).` });
    }

    const row = new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId('duel_accept').setLabel('Accepter').setStyle(ButtonStyle.Success),
        new ButtonBuilder().setCustomId('duel_decline').setLabel('Refuser').setStyle(ButtonStyle.Danger)
    );

    const sent = await replyV2(message, {
        title: '⚔️ Défi en duel',
        body: `**${p1.username}** défie **${p2.username}** pour **${formatMoney(bet, CURRENCY)}** !`,
        components: [row]
    });

    const timer = setTimeout(async () => {
        if (!activeDuels.has(sent.id)) return;
        activeDuels.delete(sent.id);
        await sent.edit({
            flags: MessageFlags.IsComponentsV2,
            components: [makeContainer('⚔️ Duel expiré', 'Le défi n’a pas été accepté à temps.')]
        }).catch(() => {});
    }, 90000);

    activeDuels.set(sent.id, {
        p1Id: message.author.id,
        p2Id: target.id,
        bet,
        timer
    });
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
            await interaction.update({
                files: [await renderHelpCard(tab)],
                components: [helpRow(tab)]
            });
            return;
        }

        if (interaction.customId === 'kyuro_casino_role_btn') {
            const db = getDb();
            const roleId = db.casinoRoles?.[interaction.guild?.id];
            const role = roleId ? await interaction.guild.roles.fetch(roleId).catch(() => null) : null;
            if (!role) {
                return interaction.reply({ content: 'Aucun rôle casino configuré.', flags: MessageFlags.Ephemeral });
            }
            const member = await interaction.guild.members.fetch(interaction.user.id).catch(() => null);
            if (!member) {
                return interaction.reply({ content: 'Membre introuvable.', flags: MessageFlags.Ephemeral });
            }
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
                return interaction.reply({ content: 'Action réservée à l’Owner qui a lancé la commande.', flags: MessageFlags.Ephemeral });
            }
            clearTimeout(pending.timer);
            pendingResets.delete(interaction.message.id);

            if (interaction.customId === 'reset_cancel') {
                return interaction.update({
                    flags: MessageFlags.IsComponentsV2,
                    components: [makeContainer('♻️ Reset annulé', 'Aucune donnée n’a été modifiée.')]
                });
            }

            await resetEconomyKeepConfigs();
            return interaction.update({
                flags: MessageFlags.IsComponentsV2,
                components: [makeContainer('♻️ Économie réinitialisée', 'Les profils économiques des joueurs ont été remis à zéro.')]
            });
        }

        const duel = activeDuels.get(interaction.message.id);
        if (duel) {
            if (interaction.user.id !== duel.p2Id) {
                return interaction.reply({ content: 'Seul le joueur défié peut répondre à ce duel.', flags: MessageFlags.Ephemeral });
            }

            await withLock(`duel:${interaction.message.id}`, async () => {
                if (!activeDuels.has(interaction.message.id)) return;
                clearTimeout(duel.timer);
                activeDuels.delete(interaction.message.id);

                const p1 = getUser(duel.p1Id);
                const p2 = getUser(duel.p2Id, interaction.user);

                if (interaction.customId === 'duel_decline') {
                    await interaction.update({
                        flags: MessageFlags.IsComponentsV2,
                        components: [makeContainer('⚔️ Duel refusé', `**${p2.username}** a décliné le duel.`)]
                    });
                    return;
                }

                if (p1.cash < duel.bet || p2.cash < duel.bet) {
                    await interaction.update({
                        flags: MessageFlags.IsComponentsV2,
                        components: [makeContainer('⚔️ Duel annulé', 'Un des deux joueurs n’a plus assez de cash.')]
                    });
                    return;
                }

                p1.stats.wagered += duel.bet;
                p2.stats.wagered += duel.bet;
                const p1Wins = Math.random() < 0.5;
                const prize = Math.floor(duel.bet * 1.85);

                if (p1Wins) {
                    p1.cash = Math.max(0, p1.cash - duel.bet) + prize;
                    p2.cash = Math.max(0, p2.cash - duel.bet);
                    p1.stats.wins += 1;
                    p2.stats.losses += 1;
                } else {
                    p2.cash = Math.max(0, p2.cash - duel.bet) + prize;
                    p1.cash = Math.max(0, p1.cash - duel.bet);
                    p2.stats.wins += 1;
                    p1.stats.losses += 1;
                }
                await saveDb();

                const winner = p1Wins ? p1 : p2;
                await interaction.update({
                    flags: MessageFlags.IsComponentsV2,
                    components: [makeContainer('⚔️ Résultat du duel', `Victoire de **${winner.username}** qui remporte **${formatMoney(prize, CURRENCY)}** !`)]
                });
            });
            return;
        }

        const bj = activeBlackjacks.get(interaction.message.id);
        if (bj) {
            if (interaction.user.id !== bj.userId) {
                return interaction.reply({ content: 'Cette partie appartient à un autre joueur.', flags: MessageFlags.Ephemeral });
            }

            await withLock(`bj:${interaction.message.id}`, async () => {
                const current = activeBlackjacks.get(interaction.message.id);
                if (!current) return;

                const u = getUser(current.userId, interaction.user);
                let finished = false;
                let outcome = 'neutral';
                let statusText = 'Partie en cours';

                if (interaction.customId === 'bj_hit') {
                    current.pCards.push(drawCard());
                    const pv = evaluateHand(current.pCards);
                    if (pv > 21) {
                        finished = true;
                        outcome = 'loss';
                        u.stats.losses += 1;
                        statusText = `Bust (${pv}) — Perdu ${formatMoney(current.bet, CURRENCY)}`;
                    } else {
                        statusText = `Score ${pv} — Tire ou Reste`;
                    }
                } else if (interaction.customId === 'bj_stand') {
                    finished = true;
                    while (evaluateHand(current.dCards) < 17) {
                        current.dCards.push(drawCard());
                    }
                    const pv = evaluateHand(current.pCards);
                    const dv = evaluateHand(current.dCards);

                    if (dv > 21 || pv > dv) {
                        outcome = 'win';
                        const winAmt = Math.floor(current.bet * 2);
                        u.cash += winAmt;
                        u.stats.wins += 1;
                        statusText = `Victoire (${pv} vs ${dv}) : +${formatMoney(winAmt, CURRENCY)}`;
                    } else if (pv === dv) {
                        outcome = 'neutral';
                        u.cash += current.bet;
                        statusText = `Égalité (${pv} vs ${dv}) — Mise rendue`;
                    } else {
                        outcome = 'loss';
                        u.stats.losses += 1;
                        statusText = `Défaite (${pv} vs ${dv}) — -${formatMoney(current.bet, CURRENCY)}`;
                    }
                }

                if (finished) {
                    clearTimeout(current.timer);
                    activeBlackjacks.delete(interaction.message.id);
                }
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
        if (!interaction.replied && !interaction.deferred) {
            await interaction.reply({ content: 'Une erreur est survenue lors de l’interaction.', flags: MessageFlags.Ephemeral }).catch(() => {});
        }
    }
});

client.on('messageCreate', async (message) => {
    try {
        if (!message.author || message.author.bot || !message.guild) return;
        if (!message.content.startsWith(PREFIX)) return;

        const args = message.content.slice(PREFIX.length).trim().split(/\s+/);
        const cmd = (args.shift() || '').toLowerCase();
        if (!cmd) return;

        if (cmd === 'setcasino' || cmd === 'casinochannel') {
            if (!isSuperOwner(message.author)) {
                return replyV2(message, { title: '⛔ Accès refusé', body: 'Réservé au Super Owner.' });
            }
            const db = getDb();
            const sub = (args[0] || '').toLowerCase();
            if (sub === 'off' || sub === 'reset' || sub === 'clear') {
                delete db.casinoCategories[message.guild.id];
                await saveDb();
                return replyV2(message, { title: '🔓 Restriction levée', body: 'Les commandes casino sont autorisées sur tout le serveur.' });
            }
            const targetId = await resolveCasinoTargetId(message, args[0]);
            if (!targetId) {
                return replyV2(message, { title: '🎰 SetCasino', body: 'Utilisation : `*setcasino <ID_catégorie|ID_salon|off>`' });
            }
            db.casinoCategories[message.guild.id] = targetId;
            await saveDb();
            return replyV2(message, { title: '🎰 Salon/Catégorie configuré', body: `Cible active : \`${targetId}\`.` });
        }

        if (cmd === 'owner' || cmd === 'unowner') {
            if (!isSuperOwner(message.author)) {
                return replyV2(message, { title: '⛔ Accès refusé', body: 'Réservé au Super Owner.' });
            }
            const rawId = (message.mentions.users.first()?.id || args[0] || '').replace(/[<@!>]/g, '').trim();
            if (!rawId) {
                return replyV2(message, { title: '👑 Owners', body: `Utilisation : \`*${cmd} <id>\`` });
            }
            const db = getDb();
            if (cmd === 'owner') {
                if (!db.owners.includes(rawId)) {
                    db.owners.push(rawId);
                    await saveDb();
                }
                return replyV2(message, { title: '👑 Owner ajouté', body: `L’utilisateur \`${rawId}\` est maintenant Owner.` });
            }
            db.owners = db.owners.filter((id) => id !== rawId);
            await saveDb();
            return replyV2(message, { title: '👑 Owner retiré', body: `L’utilisateur \`${rawId}\` a été retiré des Owners.` });
        }

        if (cmd === 'setvoc') {
            if (!isBotOwner(message.author)) {
                return replyV2(message, { title: '⛔ Accès refusé', body: 'Réservé aux Owners.' });
            }
            const db = getDb();
            const sub = (args[0] || '').toLowerCase();
            if (sub === 'off' || sub === 'reset' || sub === 'clear') {
                delete db.casinoVoiceChannels[message.guild.id];
                await saveDb();
                return replyV2(message, { title: '🔇 Vocal désactivé', body: 'Les gains vocaux par minute sont désactivés.' });
            }
            const cleaned = String(args[0] || '').replace(/[<#>]/g, '').trim();
            const voiceId = cleaned || message.member?.voice?.channelId || null;
            const ch = voiceId ? await message.guild.channels.fetch(voiceId).catch(() => null) : null;
            if (!ch || (ch.type !== ChannelType.GuildVoice && ch.type !== ChannelType.GuildStageVoice)) {
                return replyV2(message, { title: '🎙️ Vocal Casino', body: 'Utilisation : `*setvoc <#vocal|ID_vocal|off>`' });
            }
            db.casinoVoiceChannels[message.guild.id] = ch.id;
            await saveDb();
            return replyV2(message, {
                title: '🎙️ Vocal configuré',
                body: `Salon actif : **${ch.name}** (+**${formatMoney(VOC_REWARD_PER_MIN, CURRENCY)}** / min).`
            });
        }

             if (cmd === 'panelrole' || cmd === 'panerole') {
            if (!isBotOwner(message.author)) {
                return replyV2(message, { title: '⛔ Accès refusé', body: 'Réservé aux Owners.' });
            }
            const rawRole = (message.mentions.roles.first()?.id || args[0] || '').replace(/[<@&>]/g, '').trim();
            const role = rawRole ? await message.guild.roles.fetch(rawRole).catch(() => null) : null;
            if (!role) {
                return replyV2(message, { title: '🎰 Panel Rôle', body: 'Utilisation : `*panelrole <@rôle|ID_rôle>`' });
            }
            const db = getDb();
            db.casinoRoles[message.guild.id] = role.id;
            await saveDb();

            const row = new ActionRowBuilder().addComponents(
                new ButtonBuilder().setCustomId('kyuro_casino_role_btn').setLabel('🎰 Accès Casino').setStyle(ButtonStyle.Primary)
            );

            const liveDescription = [
                `Bienvenue dans l’univers **Kyuro Casino** — l’espace jeu, banque et business du serveur.`,
                `En récupérant le rôle **${role.name}**, tu débloques l’accès complet à l’ambiance casino et à toutes les mécaniques :`,
                `• **Jeux & tables en direct :** Blackjack interactif, Roulette (0–36), Slots, Coinflip, Dice, Crash, Spin, Scratch et Duels PvP.`,
                `• **Économie & gains :** Cash et coffre Banque, travails/daily/crimes, mine & pêche, transferts entre joueurs et récompenses vocales (**+25 $ / min**).`,
                `• **Business & enchères :** Achat d’immeubles et récolte de loyers (Monopoly), marché crypto (**BTC**, **ETH**, **KYR**, **SOL**) et enchères en direct.`,
                `Clique sur **🎰 Accès Casino** ci-dessous pour activer ou retirer ton rôle à tout moment.`
            ].join('\n');

            await message.channel.send({
                flags: MessageFlags.IsComponentsV2,
                components: [
                    makeContainer('🎰 KYURO CASINO • ACCÈS & PRÉSENTATION', liveDescription, 'Kyuro Casino • Clique sur le bouton pour gérer ton rôle'),
                    row
                ],
                allowedMentions: { parse: [] }
            });
            return;
        }

        if (!isChannelAllowed(message)) {
            const warn = await message.channel.send({
                content: `<@${message.author.id}> Les commandes casino sont réservées au salon/catégorie configuré.`
            }).catch(() => null);
            if (warn) setTimeout(() => warn.delete().catch(() => {}), 4500);
            return;
        }

        getUser(message.author.id, message.author);

        if (cmd === 'enchère' || cmd === 'enchere') {
            await handleAuctionCommand(message, args, (payload) => replyV2(message, payload));
            return;
        }

        if (cmd === 'setmoney') {
            if (!isBotOwner(message.author)) {
                return replyV2(message, { title: '⛔ Accès refusé', body: 'Réservé aux Owners.' });
            }
            const target = message.mentions.users.first();
            const amt = parseAmount(args[1], Number.MAX_SAFE_INTEGER);
            if (!target || !amt) {
                return replyV2(message, { title: '💰 SetMoney', body: 'Utilisation : `*setmoney <@membre> <montant>`' });
            }
            const tu = getUser(target.id, target);
            tu.cash = amt;
            await saveDb();
            return replyV2(message, { title: '💰 Solde mis à jour', body: `Cash de **${tu.username}** : **${formatMoney(amt, CURRENCY)}**.` });
        }

        if (cmd === 'reseteconomy') {
            if (!isBotOwner(message.author)) {
                return replyV2(message, { title: '⛔ Accès refusé', body: 'Réservé aux Owners.' });
            }
            const row = new ActionRowBuilder().addComponents(
                new ButtonBuilder().setCustomId('reset_confirm').setLabel('Confirmer le reset').setStyle(ButtonStyle.Danger),
                new ButtonBuilder().setCustomId('reset_cancel').setLabel('Annuler').setStyle(ButtonStyle.Secondary)
            );
            const sent = await replyV2(message, {
                title: '⚠️ Confirmation requise',
                body: 'Veux-tu vraiment remettre à zéro tous les soldes et profils économiques des joueurs ?',
                components: [row]
            });
            const timer = setTimeout(() => {
                pendingResets.delete(sent.id);
                sent.edit({ components: [] }).catch(() => {});
            }, 30000);
            pendingResets.set(sent.id, { ownerId: message.author.id, timer });
            return;
        }

        const locked = await withLock(`user:${message.author.id}`, async () => {
            switch (cmd) {
                case 'help':
                    return replyPng(message, await renderHelpCard('eco'), [helpRow('eco')]);
                case 'balance':
                case 'bal':
                    return handleBalance(message);
                case 'deposit':
                case 'dep':
                    return handleDeposit(message, args);
                case 'withdraw':
                case 'with':
                    return handleWithdraw(message, args);
                case 'work':
                    return handleWork(message);
                case 'daily':
                    return handleDaily(message);
                case 'crime':
                    return handleCrime(message);
                case 'mine':
                    return handleMine(message);
                case 'fish':
                    return handleFish(message);
                case 'pay':
                    return handleTransfer(message, args, 'PAY');
                case 'gift':
                    return handleTransfer(message, args, 'GIFT');
                case 'rob':
                    return handleRob(message);
                case 'hack':
                    return handleHack(message);
                case 'heist':
                    return handleHeist(message);
                case 'monopoly':
                case 'immo':
                    return handleMonopoly(message, args);
                case 'crypto':
                case 'bourse':
                    return handleCrypto(message, args);
                case 'roulette':
                case 'rl':
                    return handleRoulette(message, args);
                case 'slots':
                case 'slot':
                    return handleSlots(message, args);
                case 'coinflip':
                case 'cf':
                    return handleCoinflip(message, args);
                case 'dice':
                    return handleDice(message, args);
                case 'crash':
                    return handleCrash(message, args);
                case 'spin':
                    return handleSpin(message, args);
                case 'scratch':
                    return handleScratch(message, args);
                case 'blackjack':
                case 'bj':
                    return handleBlackjack(message, args);
                case 'duel':
                    return handleDuel(message, args);
                case 'leaderboard':
                case 'lb':
                case 'top':
                    return handleLeaderboard(message);
                default:
                    return null;
            }
        });

        if (locked.locked) {
            const msg = await message.channel.send({
                content: `<@${message.author.id}> Une action est déjà en cours sur ton compte.`
            }).catch(() => null);
            if (msg) setTimeout(() => msg.delete().catch(() => {}), 3000);
        }
    } catch (err) {
        console.error('[MessageCreate] Erreur :', err.message);
    }
});

setInterval(async () => {
    try {
        const db = getDb();
        const vocMap = db.casinoVoiceChannels || {};
        let anyCredited = false;

        for (const [guildId, channelId] of Object.entries(vocMap)) {
            if (!channelId) continue;
            const guild = client.guilds.cache.get(guildId) || await client.guilds.fetch(guildId).catch(() => null);
            if (!guild) continue;
            const channel = guild.channels.cache.get(channelId) || await guild.channels.fetch(channelId).catch(() => null);
            if (!channel || !channel.members) continue;

            for (const [, member] of channel.members) {
                if (!member || member.user.bot || member.voice.selfDeaf || member.voice.serverDeaf) continue;
                const u = getUser(member.id, member.user);
                u.cash += VOC_REWARD_PER_MIN;
                anyCredited = true;
            }
        }

        if (anyCredited) {
            await saveDb();
        }
    } catch (err) {
        console.error('[Vocal] Erreur tick :', err.message);
    }
}, 60000);

startCryptoLoop();

process.on('unhandledRejection', (reason) => {
    console.error('[Process] Unhandled Rejection :', reason);
});

process.on('uncaughtException', (err) => {
    console.error('[Process] Uncaught Exception :', err.message);
});

client.once('clientReady', () => {
    console.log(`[Bot] Kyuro Casino V2 prêt : ${client.user.tag}`);
});

client.login(process.env.DISCORD_TOKEN).catch((err) => {
    console.error('[Login] Échec connexion Discord :', err.message);
});
