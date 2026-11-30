const {
    ActionRowBuilder,
    ButtonBuilder,
    ButtonStyle,
    ModalBuilder,
    TextInputBuilder,
    TextInputStyle,
    MessageFlags,
    ContainerBuilder,
    TextDisplayBuilder,
    SeparatorBuilder,
    SeparatorSpacingSize
} = require('discord.js');
const { CURRENCY } = require('./config');
const {
    getUser,
    saveDb,
    parseAmount,
    parseDurationMs,
    formatMoney,
    formatCooldown,
    isBotOwner
} = require('./storage');

const activeAuctions = new Map();

function makeContainer(title, body, footer = 'Kyuro Casino • Préfixe *') {
    return new ContainerBuilder()
        .addTextDisplayComponents(new TextDisplayBuilder().setContent(`## ${title}\n${body}`))
        .addSeparatorComponents(new SeparatorBuilder().setSpacing(SeparatorSpacingSize.Small).setDivider(true))
        .addTextDisplayComponents(new TextDisplayBuilder().setContent(`-# ${footer}`));
}

function buildAuctionContainer(auc) {
    const minBid = auc.highestBidderId ? (auc.highestBid + 1) : auc.startBid;
    const remaining = auc.ended ? 'Terminée' : formatCooldown(Math.max(0, auc.endsAt - Date.now()));
    const recent = (auc.history || []).slice(-4).map((h) => `• **${h.name}** — **${formatMoney(h.amount, CURRENCY)}**`);

    const winnerLine = auc.ended
        ? (auc.highestBidderId
            ? `\n🏆 **GAGNANT : ${auc.highestBidderName}** (${formatMoney(auc.highestBid, CURRENCY)})`
            : '\n❌ **ENCHÈRE CLÔTURÉE** sans offre.')
        : '';

    const body = [
        `• **Mise de départ** : **${formatMoney(auc.startBid, CURRENCY)}**`,
        `• **Enchère actuelle** : **${formatMoney(auc.highestBid, CURRENCY)}**`,
        `• **Meilleur offrant** : **${auc.highestBidderName}**`,
        auc.ended ? null : `• **Minimum requis** : **${formatMoney(minBid, CURRENCY)}**`,
        `• **Temps restant** : **${remaining}**`,
        recent.length ? `\n**Historique récent :**\n${recent.join('\n')}` : '',
        winnerLine
    ].filter(Boolean).join('\n');

    return makeContainer(`🔨 Enchère : ${auc.title}`, body, auc.ended ? 'Enchère terminée • Kyuro' : 'Enchère en direct • Kyuro');
}

function buildAuctionRow(disabled = false) {
    return new ActionRowBuilder().addComponents(
        new ButtonBuilder()
            .setCustomId('auction_bid')
            .setLabel('Enchérir')
            .setStyle(ButtonStyle.Primary)
            .setDisabled(disabled)
    );
}

async function closeAuction(auc, message) {
    if (!auc || auc.ended) return;
    auc.ended = true;
    if (auc.intervalId) {
        clearInterval(auc.intervalId);
        auc.intervalId = null;
    }
    if (auc.timeoutId) {
        clearTimeout(auc.timeoutId);
        auc.timeoutId = null;
    }

    if (auc.highestBidderId) {
        const winner = getUser(auc.highestBidderId);
        if (winner.cash >= auc.highestBid) {
            winner.cash -= auc.highestBid;
            await saveDb();
        }
    }

    await message.edit({
        flags: MessageFlags.IsComponentsV2,
        components: [buildAuctionContainer(auc), buildAuctionRow(true)]
    }).catch(() => {});

    setTimeout(() => {
        activeAuctions.delete(auc.messageId);
    }, 60000);
}

async function handleAuctionCommand(message, args, replyFn) {
    if (!isBotOwner(message.author)) {
        return replyFn({ title: '⛔ Accès refusé', body: 'Commande réservée aux Owners.' });
    }

    const durationMs = parseDurationMs(args[0]);
    const startBid = parseAmount(args[1], Number.MAX_SAFE_INTEGER);
    const title = args.slice(2).join(' ').trim();

    if (!durationMs || !startBid || !title) {
        return replyFn({
            title: '🔨 Enchère',
            body: 'Utilisation : `*enchère <10s-24h> <mise_départ> <titre>`'
        });
    }

    const auc = {
        messageId: null,
        title: title.slice(0, 80),
        startBid,
        highestBid: startBid,
        highestBidderId: null,
        highestBidderName: 'Aucun',
        history: [],
        endsAt: Date.now() + durationMs,
        ended: false,
        intervalId: null,
        timeoutId: null
    };

    const sent = await message.reply({
        flags: MessageFlags.IsComponentsV2,
        components: [buildAuctionContainer(auc), buildAuctionRow(false)],
        allowedMentions: { parse: [] }
    });

    auc.messageId = sent.id;
    activeAuctions.set(sent.id, auc);

    auc.intervalId = setInterval(async () => {
        if (auc.ended || Date.now() >= auc.endsAt) {
            await closeAuction(auc, sent);
            return;
        }
        await sent.edit({
            flags: MessageFlags.IsComponentsV2,
            components: [buildAuctionContainer(auc), buildAuctionRow(false)]
        }).catch(() => {});
    }, 5000);

    auc.timeoutId = setTimeout(() => {
        closeAuction(auc, sent).catch(() => {});
    }, durationMs);

    return sent;
}

async function handleAuctionButton(interaction) {
    const auc = activeAuctions.get(interaction.message.id);
    if (!auc || auc.ended || Date.now() >= auc.endsAt) {
        return interaction.reply({ content: 'Cette enchère est terminée.', flags: MessageFlags.Ephemeral }).catch(() => {});
    }

    const minAllowed = auc.highestBidderId ? (auc.highestBid + 1) : auc.startBid;
    const modal = new ModalBuilder()
        .setCustomId(`auction_modal_${interaction.message.id}`)
        .setTitle(`Enchère • ${auc.title.slice(0, 30)}`);

    const input = new TextInputBuilder()
        .setCustomId('bid_amount')
        .setLabel(`Minimum : ${minAllowed} $ (actuel : ${auc.highestBid} $)`)
        .setStyle(TextInputStyle.Short)
        .setPlaceholder(`${minAllowed}`)
        .setRequired(true);

    return interaction.showModal(modal.addComponents(new ActionRowBuilder().addComponents(input))).catch(() => {});
}

async function handleAuctionModal(interaction) {
    const msgId = interaction.customId.replace('auction_modal_', '');
    const auc = activeAuctions.get(msgId);
    if (!auc || auc.ended || Date.now() >= auc.endsAt) {
        return interaction.reply({ content: 'Cette enchère est déjà terminée.', flags: MessageFlags.Ephemeral }).catch(() => {});
    }

    const u = getUser(interaction.user.id, interaction.user);
    const minAllowed = auc.highestBidderId ? (auc.highestBid + 1) : auc.startBid;
    const rawVal = interaction.fields.getTextInputValue('bid_amount');
    const bid = parseAmount(rawVal, u.cash);

    if (!bid || bid < minAllowed) {
        return interaction.reply({
            content: `Offre refusée : le minimum est de **${formatMoney(minAllowed, CURRENCY)}**.`,
            flags: MessageFlags.Ephemeral
        }).catch(() => {});
    }

    if (u.cash < bid) {
        return interaction.reply({
            content: `Cash insuffisant (**${formatMoney(u.cash, CURRENCY)}** disponibles).`,
            flags: MessageFlags.Ephemeral
        }).catch(() => {});
    }

    auc.highestBid = bid;
    auc.highestBidderId = interaction.user.id;
    auc.highestBidderName = u.username;
    auc.history.push({ name: u.username, amount: bid });

    await interaction.message.edit({
        flags: MessageFlags.IsComponentsV2,
        components: [buildAuctionContainer(auc), buildAuctionRow(false)]
    }).catch(() => {});

    return interaction.reply({
        content: `Nouvelle offre enregistrée : **${formatMoney(bid, CURRENCY)}** sur **${auc.title}**.`,
        flags: MessageFlags.Ephemeral
    }).catch(() => {});
}

module.exports = {
    makeContainer,
    handleAuctionCommand,
    handleAuctionButton,
    handleAuctionModal
};
