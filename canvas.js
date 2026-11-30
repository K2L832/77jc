const http = require('http');
const https = require('https');
const { AttachmentBuilder } = require('discord.js');
const { CURRENCY, RED_NUMBERS, THEME } = require('./config');
const { formatMoney } = require('./storage');

let NapiCanvas = null;
try {
    NapiCanvas = require('@napi-rs/canvas');
} catch (_) {
    NapiCanvas = null;
}

const FONT_SANS = '700 18px "Trebuchet MS", "Segoe UI", Sans, Arial, sans-serif';
const FONT_SERIF = '700 26px "Georgia", "Times New Roman", serif';
const FONT_BODY = '600 16px "Trebuchet MS", "Segoe UI", Sans, Arial, sans-serif';

function fitText(ctx, text, maxWidth) {
    const raw = String(text ?? '');
    if (!maxWidth || ctx.measureText(raw).width <= maxWidth) return raw;
    let out = raw;
    while (out.length > 1 && ctx.measureText(`${out}…`).width > maxWidth) {
        out = out.slice(0, -1);
    }
    return `${out}…`;
}

function fetchBuffer(url, redirects = 3) {
    return new Promise((resolve) => {
        if (!url || typeof url !== 'string' || !/^https?:\/\//i.test(url)) return resolve(null);
        const clientMod = url.startsWith('https://') ? https : http;
        const req = clientMod.get(url, { timeout: 2500, headers: { 'User-Agent': 'KyuroCasinoV2/2.0' } }, (res) => {
            if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location && redirects > 0) {
                return resolve(fetchBuffer(res.headers.location, redirects - 1));
            }
            if (res.statusCode !== 200) return resolve(null);
            const chunks = [];
            res.on('data', (chunk) => chunks.push(chunk));
            res.on('end', () => resolve(Buffer.concat(chunks)));
            res.on('error', () => resolve(null));
        });
        req.on('error', () => resolve(null));
        req.on('timeout', () => {
            req.destroy();
            resolve(null);
        });
    });
}

async function loadAvatarSafe(avatarUrl) {
    if (!NapiCanvas || !avatarUrl) return null;
    try {
        const pngUrl = avatarUrl.replace(/\.(webp|jpg|jpeg)(\?|$)/i, '.png$2');
        const buf = (await fetchBuffer(pngUrl)) || (await fetchBuffer(avatarUrl));
        if (!buf || buf.length < 64) return null;
        return await NapiCanvas.loadImage(buf);
    } catch (_) {
        return null;
    }
}

function makeOutcomeBrush(ctx, outcome, x0, y0, x1, y1) {
    const grad = ctx.createLinearGradient(x0, y0, x1, y1);
    if (outcome === 'win') {
        grad.addColorStop(0, THEME.winTop);
        grad.addColorStop(0.55, THEME.winMid);
        grad.addColorStop(1, THEME.winDark);
        return grad;
    }
    if (outcome === 'loss') {
        grad.addColorStop(0, THEME.lossTop);
        grad.addColorStop(0.55, THEME.lossMid);
        grad.addColorStop(1, THEME.lossDark);
        return grad;
    }
    grad.addColorStop(0, THEME.goldLight);
    grad.addColorStop(0.6, THEME.goldSoft);
    grad.addColorStop(1, THEME.goldMuted);
    return grad;
}

function drawBaseCard(ctx, width, height, tagLabel, rightLabel, outcome = 'neutral') {
    const bgGrad = ctx.createLinearGradient(0, 0, width, height);
    bgGrad.addColorStop(0, THEME.bgDark);
    bgGrad.addColorStop(1, THEME.bgPanel);
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, width, height);

    const glowX = width * 0.82;
    const glowY = height * 0.18;
    const glow = ctx.createRadialGradient(glowX, glowY, 12, glowX, glowY, width * 0.45);
    if (outcome === 'win') {
        glow.addColorStop(0, 'rgba(34, 197, 94, 0.14)');
    } else if (outcome === 'loss') {
        glow.addColorStop(0, 'rgba(239, 68, 68, 0.14)');
    } else {
        glow.addColorStop(0, 'rgba(245, 197, 66, 0.11)');
    }
    glow.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, width, height);

    ctx.beginPath();
    ctx.roundRect(14, 14, width - 28, height - 28, 26);
    ctx.fillStyle = THEME.bgPanel;
    ctx.fill();
    ctx.lineWidth = 1.8;
    ctx.strokeStyle = outcome === 'win'
        ? 'rgba(74, 222, 128, 0.48)'
        : (outcome === 'loss' ? 'rgba(248, 113, 113, 0.48)' : THEME.borderGold);
    ctx.stroke();

    ctx.font = FONT_SANS;
    const badgeW = Math.max(150, Math.ceil(ctx.measureText(String(tagLabel || 'KYURO')).width + 32));
    ctx.beginPath();
    ctx.roundRect(32, 28, badgeW, 34, 12);
    ctx.fillStyle = THEME.bgElevated;
    ctx.fill();
    ctx.lineWidth = 1.2;
    ctx.strokeStyle = THEME.borderGold;
    ctx.stroke();

    ctx.fillStyle = makeOutcomeBrush(ctx, 'neutral', 32, 28, 32 + badgeW, 62);
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    ctx.fillText(fitText(ctx, tagLabel, badgeW - 24), 48, 45);

    if (rightLabel) {
        ctx.font = FONT_SANS;
        ctx.fillStyle = THEME.goldLight;
        ctx.textAlign = 'right';
        ctx.fillText(fitText(ctx, rightLabel, 260), width - 34, 45);
        ctx.textAlign = 'left';
    }
    ctx.textBaseline = 'alphabetic';
}

function drawAvatarBadge(ctx, img, cx, cy, radius, outcome = 'neutral') {
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, radius + 3.5, 0, Math.PI * 2);
    ctx.fillStyle = makeOutcomeBrush(ctx, outcome, cx - radius, cy - radius, cx + radius, cy + radius);
    ctx.fill();

    ctx.beginPath();
    ctx.arc(cx, cy, radius, 0, Math.PI * 2);
    ctx.closePath();
    ctx.clip();

    if (img) {
        ctx.drawImage(img, cx - radius, cy - radius, radius * 2, radius * 2);
    } else {
        ctx.fillStyle = THEME.bgElevated;
        ctx.fillRect(cx - radius, cy - radius, radius * 2, radius * 2);
        ctx.fillStyle = THEME.goldSoft;
        ctx.font = FONT_SERIF;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('K', cx, cy + 1);
    }
    ctx.restore();
}

async function renderCard(width, height, tagLabel, rightLabel, avatarUrl, outcome, drawFn, fileName) {
    if (!NapiCanvas) {
        return new AttachmentBuilder(Buffer.from(''), { name: fileName });
    }
    const canvas = NapiCanvas.createCanvas(width, height);
    const ctx = canvas.getContext('2d');
    const avatar = await loadAvatarSafe(avatarUrl);
    drawBaseCard(ctx, width, height, tagLabel, rightLabel, outcome);
    await drawFn(ctx, avatar, width, height);
    return new AttachmentBuilder(await canvas.encode('png'), { name: fileName });
}

function drawGridBox(ctx, x, y, w, h, rows, cols, activeIdx, labels, title, outcome = 'neutral') {
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, 18);
    ctx.fillStyle = THEME.bgDark;
    ctx.fill();
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = outcome === 'win'
        ? 'rgba(74, 222, 128, 0.42)'
        : (outcome === 'loss' ? 'rgba(248, 113, 113, 0.42)' : THEME.borderGold);
    ctx.stroke();

    ctx.fillStyle = THEME.goldLight;
    ctx.font = '700 14px "Trebuchet MS", Sans, Arial, sans-serif';
    ctx.fillText(fitText(ctx, title, w - 32), x + 16, y + 26);

    const padX = 16;
    const padTop = 38;
    const padBottom = 14;
    const gap = 6;
    const innerW = w - padX * 2;
    const innerH = h - padTop - padBottom;
    const cellW = (innerW - gap * (cols - 1)) / cols;
    const cellH = (innerH - gap * (rows - 1)) / rows;

    for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
            const idx = r * cols + c;
            const bx = x + padX + c * (cellW + gap);
            const by = y + padTop + r * (cellH + gap);
            const label = String(labels[idx] ?? idx + 1);
            const isSelected = idx === activeIdx;

            let fill = THEME.bgElevated;
            if (isSelected) {
                fill = outcome === 'win' ? 'rgba(34, 197, 94, 0.28)' : (outcome === 'loss' ? 'rgba(239, 68, 68, 0.28)' : 'rgba(245, 197, 66, 0.25)');
            } else if (label.startsWith('0')) {
                fill = 'rgba(21, 128, 61, 0.22)';
            } else if (label.startsWith('R')) {
                fill = 'rgba(185, 28, 28, 0.20)';
            }

            ctx.beginPath();
            ctx.roundRect(bx, by, cellW, cellH, 9);
            ctx.fillStyle = fill;
            ctx.fill();
            ctx.lineWidth = isSelected ? 2 : 1.1;
            ctx.strokeStyle = isSelected
                ? (outcome === 'win' ? THEME.winTop : (outcome === 'loss' ? THEME.lossTop : THEME.goldSoft))
                : 'rgba(245, 197, 66, 0.24)';
            ctx.stroke();

            ctx.fillStyle = isSelected ? '#FFFFFF' : THEME.textPrimary;
            ctx.font = '700 12px "Trebuchet MS", Sans, Arial, sans-serif';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(fitText(ctx, label, cellW - 6), bx + cellW / 2, by + cellH / 2 + 1);
            ctx.textAlign = 'left';
            ctx.textBaseline = 'alphabetic';
        }
    }
    ctx.restore();
}

async function renderWalletCard(userObj, subtitle = '') {
    return renderCard(980, 420, 'KYURO WALLET', userObj.username, userObj.avatarUrl, 'neutral', async (ctx, av) => {
        drawAvatarBadge(ctx, av, 72, 118, 30, 'neutral');
        ctx.fillStyle = makeOutcomeBrush(ctx, 'neutral', 118, 92, 680, 126);
        ctx.font = FONT_SERIF;
        ctx.fillText('PORTEFEUILLE & BANQUE', 118, 114);

        ctx.fillStyle = THEME.textSecondary;
        ctx.font = FONT_BODY;
        ctx.fillText(fitText(ctx, subtitle || 'Compte joueur Kyuro Casino', 790), 118, 142);

        const total = (userObj.cash || 0) + (userObj.bank || 0);
        const totalGames = (userObj.stats?.wins || 0) + (userObj.stats?.losses || 0);
        const winrate = totalGames > 0 ? Math.round(((userObj.stats?.wins || 0) / totalGames) * 100) : 0;

        const cards = [
            { label: 'CASH LIQUIDE', val: formatMoney(userObj.cash, CURRENCY), sub: 'Disponible pour jouer' },
            { label: 'COFFRE BANQUE', val: formatMoney(userObj.bank, CURRENCY), sub: 'Protégé contre *rob' },
            { label: 'FORTUNE TOTALE', val: formatMoney(total, CURRENCY), sub: `Winrate ${winrate}% • Misé ${formatMoney(userObj.stats?.wagered || 0, CURRENCY)}` }
        ];

        cards.forEach((item, i) => {
            const x = 34 + i * 308;
            const y = 176;
            ctx.beginPath();
            ctx.roundRect(x, y, 292, 202, 20);
            ctx.fillStyle = THEME.bgElevated;
            ctx.fill();
            ctx.lineWidth = 1.4;
            ctx.strokeStyle = THEME.borderGold;
            ctx.stroke();

            ctx.fillStyle = THEME.goldSoft;
            ctx.font = '700 14px "Trebuchet MS", Sans, Arial, sans-serif';
            ctx.fillText(item.label, x + 20, y + 36);

            ctx.fillStyle = makeOutcomeBrush(ctx, 'neutral', x + 20, y + 76, x + 270, y + 114);
            ctx.font = '700 28px "Georgia", serif';
            ctx.fillText(fitText(ctx, item.val, 250), x + 20, y + 104);

            ctx.fillStyle = THEME.textSecondary;
            ctx.font = '600 14px "Trebuchet MS", Sans, Arial, sans-serif';
            ctx.fillText(fitText(ctx, item.sub, 250), x + 20, y + 168);
        });
    }, 'kyuro-wallet.png');
}

async function renderActionCard(userObj, badge, headline, subline, outcome = 'neutral', bet = null) {
    return renderCard(980, 390, `KYURO • ${badge}`, userObj.username, userObj.avatarUrl, outcome, async (ctx, av) => {
        drawAvatarBadge(ctx, av, 72, 120, 30, outcome);
        ctx.fillStyle = makeOutcomeBrush(ctx, outcome, 118, 92, 920, 128);
        ctx.font = FONT_SERIF;
        ctx.fillText(fitText(ctx, headline, 810), 118, 122);

        const leftBoxFill = outcome === 'win' ? THEME.winBg : (outcome === 'loss' ? THEME.lossBg : THEME.bgElevated);
        const leftBorder = outcome === 'win' ? 'rgba(74, 222, 128, 0.45)' : (outcome === 'loss' ? 'rgba(248, 113, 113, 0.45)' : THEME.borderGold);

        ctx.beginPath();
        ctx.roundRect(36, 170, 344, 172, 18);
        ctx.fillStyle = leftBoxFill;
        ctx.fill();
        ctx.lineWidth = 1.6;
        ctx.strokeStyle = leftBorder;
        ctx.stroke();

        ctx.fillStyle = outcome === 'win' ? THEME.winTop : (outcome === 'loss' ? THEME.lossTop : THEME.goldSoft);
        ctx.font = '700 14px "Trebuchet MS", Sans, Arial, sans-serif';
        ctx.fillText('RÉSUMÉ', 56, 204);

        ctx.fillStyle = THEME.textPrimary;
        ctx.font = '700 20px "Trebuchet MS", Sans, Arial, sans-serif';
        const line1 = bet !== null && bet !== undefined ? `Mise : ${formatMoney(bet, CURRENCY)}` : `Statut : ${outcome === 'win' ? 'Succès' : (outcome === 'loss' ? 'Échec' : 'Actif')}`;
        ctx.fillText(fitText(ctx, line1, 304), 56, 246);

        ctx.fillStyle = THEME.textSecondary;
        ctx.font = '600 16px "Trebuchet MS", Sans, Arial, sans-serif';
        ctx.fillText(fitText(ctx, `Cash : ${formatMoney(userObj.cash || 0, CURRENCY)}`, 304), 56, 294);

        ctx.beginPath();
        ctx.roundRect(398, 170, 546, 172, 18);
        ctx.fillStyle = leftBoxFill;
        ctx.fill();
        ctx.lineWidth = 1.6;
        ctx.strokeStyle = leftBorder;
        ctx.stroke();

        ctx.fillStyle = makeOutcomeBrush(ctx, outcome, 424, 225, 920, 285);
        ctx.font = '700 25px "Georgia", serif';
        ctx.fillText(fitText(ctx, subline, 496), 424, 262);
    }, 'kyuro-action.png');
}

async function renderGridRewardCard(userObj, mode, itemLabel, gain, flavorText) {
    const isMine = mode === 'MINE';
    const cells = isMine
        ? ['FER', 'CUIVRE', 'OR', 'DIAMANT', 'KYR', 'TITANE']
        : ['GARDON', 'BROCHET', 'CARPE', 'PERLE', 'COFFRE', 'OR'];
    const activeIdx = Math.max(0, cells.indexOf(itemLabel));

    return renderCard(980, 410, `KYURO ${mode}`, userObj.username, userObj.avatarUrl, 'win', async (ctx, av) => {
        drawAvatarBadge(ctx, av, 72, 118, 30, 'win');
        ctx.fillStyle = makeOutcomeBrush(ctx, 'win', 118, 92, 900, 128);
        ctx.font = FONT_SERIF;
        ctx.fillText(fitText(ctx, `${isMine ? 'Filon extrait' : 'Prise remontée'} : ${itemLabel} (+${formatMoney(gain, CURRENCY)})`, 810), 118, 122);

        drawGridBox(ctx, 36, 168, 444, 192, 2, 3, activeIdx, cells, isMine ? 'CARTE MINIÈRE' : 'ZONE DE PÊCHE', 'win');

        ctx.beginPath();
        ctx.roundRect(498, 168, 446, 192, 18);
        ctx.fillStyle = THEME.winBg;
        ctx.fill();
        ctx.lineWidth = 1.6;
        ctx.strokeStyle = 'rgba(74, 222, 128, 0.45)';
        ctx.stroke();

        ctx.fillStyle = THEME.winTop;
        ctx.font = '700 15px "Trebuchet MS", Sans, Arial, sans-serif';
        ctx.fillText('GAIN NET', 524, 204);

        ctx.fillStyle = makeOutcomeBrush(ctx, 'win', 524, 232, 910, 276);
        ctx.font = '700 32px "Georgia", serif';
        ctx.fillText(fitText(ctx, `+${formatMoney(gain, CURRENCY)}`, 390), 524, 264);

        ctx.fillStyle = THEME.textSecondary;
        ctx.font = '600 15px "Trebuchet MS", Sans, Arial, sans-serif';
        ctx.fillText(fitText(ctx, flavorText, 390), 524, 304);
        ctx.fillText(fitText(ctx, `Cash actuel : ${formatMoney(userObj.cash || 0, CURRENCY)}`, 390), 524, 334);
    }, isMine ? 'kyuro-mine.png' : 'kyuro-fish.png');
}

async function renderRouletteCard(userObj, num, color, choiceLabel, bet, statusText, won) {
    const outcome = won ? 'win' : 'loss';
    return renderCard(980, 435, 'KYURO ROULETTE', `${userObj.username} • ${formatMoney(bet, CURRENCY)}`, userObj.avatarUrl, outcome, async (ctx, av) => {
        drawAvatarBadge(ctx, av, 72, 114, 28, outcome);
        ctx.fillStyle = makeOutcomeBrush(ctx, outcome, 116, 90, 920, 124);
        ctx.font = '700 22px "Georgia", serif';
        ctx.fillText(fitText(ctx, `Tirage : ${num} (${color.toUpperCase()}) • Pari : ${choiceLabel.toUpperCase()}`, 815), 116, 118);

        const cells = ['0V'];
        for (let n = 1; n <= 11; n++) {
            cells.push(`${RED_NUMBERS.has(n) ? 'R' : 'N'}${n}`);
        }
        const activeIdx = num === 0 ? 0 : (num <= 11 ? num : 1 + ((num - 1) % 11));
        drawGridBox(ctx, 36, 158, 566, 236, 3, 4, activeIdx, cells, 'GRILLE DE ROULETTE (0–36)', outcome);

        ctx.beginPath();
        ctx.roundRect(620, 158, 324, 236, 18);
        ctx.fillStyle = won ? THEME.winBg : THEME.lossBg;
        ctx.fill();
        ctx.lineWidth = 1.6;
        ctx.strokeStyle = won ? 'rgba(74, 222, 128, 0.48)' : 'rgba(248, 113, 113, 0.48)';
        ctx.stroke();

        ctx.fillStyle = won ? THEME.winTop : THEME.lossTop;
        ctx.font = '700 14px "Trebuchet MS", Sans, Arial, sans-serif';
        ctx.fillText('RÉSULTAT', 644, 192);

        ctx.fillStyle = makeOutcomeBrush(ctx, outcome, 644, 214, 920, 260);
        ctx.font = '700 34px "Georgia", serif';
        ctx.fillText(fitText(ctx, `${num} • ${color.toUpperCase()}`, 276), 644, 246);

        ctx.fillStyle = THEME.textPrimary;
        ctx.font = '700 19px "Trebuchet MS", Sans, Arial, sans-serif';
        ctx.fillText(fitText(ctx, statusText, 276), 644, 302);

        ctx.fillStyle = THEME.textSecondary;
        ctx.font = '600 15px "Trebuchet MS", Sans, Arial, sans-serif';
        ctx.fillText(fitText(ctx, `Cash : ${formatMoney(userObj.cash || 0, CURRENCY)}`, 276), 644, 354);
    }, 'kyuro-roulette.png');
}

async function renderSlotsCard(userObj, reels, bet, statusText, won) {
    const outcome = won ? 'win' : 'loss';
    const labels = { '💎': 'GEM', '💠': 'KYR', '🪙': 'GOLD', '⚡': 'VOLT', '🔥': 'FIRE' };
    return renderCard(980, 425, 'KYURO SLOTS', `${userObj.username} • ${formatMoney(bet, CURRENCY)}`, userObj.avatarUrl, outcome, async (ctx, av) => {
        drawAvatarBadge(ctx, av, 72, 114, 28, outcome);
        ctx.fillStyle = makeOutcomeBrush(ctx, outcome, 116, 90, 920, 124);
        ctx.font = FONT_SERIF;
        ctx.fillText(fitText(ctx, statusText, 810), 116, 120);

        ctx.beginPath();
        ctx.roundRect(36, 158, 908, 226, 20);
        ctx.fillStyle = THEME.bgDark;
        ctx.fill();
        ctx.lineWidth = 1.6;
        ctx.strokeStyle = won ? 'rgba(74, 222, 128, 0.45)' : 'rgba(248, 113, 113, 0.45)';
        ctx.stroke();

        reels.forEach((sym, idx) => {
            const rx = 62 + idx * 288;
            const ry = 184;
            const rw = 240;
            const rh = 174;
            ctx.beginPath();
            ctx.roundRect(rx, ry, rw, rh, 16);
            ctx.fillStyle = won ? THEME.winBg : THEME.lossBg;
            ctx.fill();
            ctx.lineWidth = 1.6;
            ctx.strokeStyle = won ? 'rgba(74, 222, 128, 0.48)' : 'rgba(248, 113, 113, 0.48)';
            ctx.stroke();

            ctx.fillStyle = makeOutcomeBrush(ctx, outcome, rx, ry, rx + rw, ry + rh);
            ctx.font = '700 34px "Georgia", serif';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(labels[sym] || sym, rx + rw / 2, ry + rh / 2 + 1);
            ctx.textAlign = 'left';
            ctx.textBaseline = 'alphabetic';
        });
    }, 'kyuro-slots.png');
}

async function renderCoinflipCard(userObj, choice, result, bet, statusText, won) {
    const outcome = won ? 'win' : 'loss';
    return renderCard(980, 410, 'KYURO COINFLIP', `${userObj.username} • ${formatMoney(bet, CURRENCY)}`, userObj.avatarUrl, outcome, async (ctx, av) => {
        drawAvatarBadge(ctx, av, 72, 116, 28, outcome);
        ctx.fillStyle = makeOutcomeBrush(ctx, outcome, 116, 92, 920, 126);
        ctx.font = FONT_SERIF;
        ctx.fillText(fitText(ctx, statusText, 810), 116, 122);

        ctx.beginPath();
        ctx.arc(146, 254, 76, 0, Math.PI * 2);
        ctx.fillStyle = won ? THEME.winBg : THEME.lossBg;
        ctx.fill();
        ctx.lineWidth = 2.6;
        ctx.strokeStyle = won ? THEME.winTop : THEME.lossTop;
        ctx.stroke();

        ctx.fillStyle = THEME.textPrimary;
        ctx.font = '700 24px "Georgia", serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(result.toUpperCase(), 146, 255);
        ctx.textAlign = 'left';
        ctx.textBaseline = 'alphabetic';

        drawGridBox(ctx, 252, 172, 692, 164, 1, 2, result === 'pile' ? 0 : 1, ['PILE', 'FACE'], `TON CHOIX : ${choice.toUpperCase()} • ${statusText}`, outcome);
    }, 'kyuro-coinflip.png');
}

function drawDieCube(ctx, x, y, size, value, outcome) {
    const pips = {
        1: [[0.5, 0.5]],
        2: [[0.28, 0.28], [0.72, 0.72]],
        3: [[0.28, 0.28], [0.5, 0.5], [0.72, 0.72]],
        4: [[0.28, 0.28], [0.72, 0.28], [0.28, 0.72], [0.72, 0.72]],
        5: [[0.28, 0.28], [0.72, 0.28], [0.5, 0.5], [0.28, 0.72], [0.72, 0.72]],
        6: [[0.28, 0.26], [0.72, 0.26], [0.28, 0.5], [0.72, 0.5], [0.28, 0.74], [0.72, 0.74]]
    };

    ctx.beginPath();
    ctx.roundRect(x, y, size, size, 20);
    ctx.fillStyle = outcome === 'win' ? THEME.winBg : (outcome === 'loss' ? THEME.lossBg : THEME.bgElevated);
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = outcome === 'win' ? THEME.winTop : (outcome === 'loss' ? THEME.lossTop : THEME.goldSoft);
    ctx.stroke();

    ctx.fillStyle = makeOutcomeBrush(ctx, outcome, x, y, x + size, y + size);
    const coords = pips[value] || pips[1];
    const dotR = Math.max(6, size * 0.08);
    for (const [px, py] of coords) {
        ctx.beginPath();
        ctx.arc(x + size * px, y + size * py, dotR, 0, Math.PI * 2);
        ctx.fill();
    }
}

async function renderDiceCard(userObj, roll, guess, bet, statusText, won) {
    const outcome = won ? 'win' : 'loss';
    return renderCard(980, 420, 'KYURO DICE', `${userObj.username} • ${formatMoney(bet, CURRENCY)}`, userObj.avatarUrl, outcome, async (ctx, av) => {
        drawAvatarBadge(ctx, av, 72, 116, 28, outcome);
        ctx.fillStyle = makeOutcomeBrush(ctx, outcome, 116, 92, 920, 126);
        ctx.font = FONT_SERIF;
        ctx.fillText(fitText(ctx, statusText, 810), 116, 122);

        drawDieCube(ctx, 46, 166, 166, roll, outcome);
        drawDieCube(ctx, 236, 166, 166, guess, outcome);

        ctx.fillStyle = THEME.textSecondary;
        ctx.font = '700 13px "Trebuchet MS", Sans, Arial, sans-serif';
        ctx.fillText(`TIRÉ : ${roll}`, 46, 356);
        ctx.fillText(`CHOISI : ${guess}`, 236, 356);

        drawGridBox(ctx, 428, 166, 516, 174, 2, 3, Math.max(0, Math.min(5, roll - 1)), ['1', '2', '3', '4', '5', '6'], 'FACES DU DÉ', outcome);
    }, 'kyuro-dice.png');
}

async function renderCrashCard(userObj, crashPoint, targetMult, bet, statusText, won) {
    const outcome = won ? 'win' : 'loss';
    return renderCard(980, 420, 'KYURO CRASH', `${userObj.username} • ${formatMoney(bet, CURRENCY)}`, userObj.avatarUrl, outcome, async (ctx, av) => {
        drawAvatarBadge(ctx, av, 72, 116, 28, outcome);
        ctx.fillStyle = makeOutcomeBrush(ctx, outcome, 116, 92, 920, 126);
        ctx.font = FONT_SERIF;
        ctx.fillText(fitText(ctx, statusText, 810), 116, 122);

        const gx = 36;
        const gy = 164;
        const gw = 566;
        const gh = 198;
        ctx.beginPath();
        ctx.roundRect(gx, gy, gw, gh, 18);
        ctx.fillStyle = THEME.bgDark;
        ctx.fill();
        ctx.lineWidth = 1.6;
        ctx.strokeStyle = won ? 'rgba(74, 222, 128, 0.45)' : 'rgba(248, 113, 113, 0.45)';
        ctx.stroke();

        const pts = won
            ? [
                { x: gx + 26, y: gy + gh - 28 },
                { x: gx + 185, y: gy + gh - 66 },
                { x: gx + 365, y: gy + gh - 118 },
                { x: gx + gw - 30, y: gy + 32 }
            ]
            : [
                { x: gx + 26, y: gy + gh - 30 },
                { x: gx + 210, y: gy + gh - 84 },
                { x: gx + 370, y: gy + 58 },
                { x: gx + gw - 30, y: gy + gh - 42 }
            ];

        ctx.beginPath();
        pts.forEach((p, idx) => (idx === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
        ctx.strokeStyle = makeOutcomeBrush(ctx, outcome, gx, gy + gh, gx + gw, gy);
        ctx.lineWidth = 4;
        ctx.stroke();

        ctx.beginPath();
        ctx.roundRect(620, 164, 324, 198, 18);
        ctx.fillStyle = won ? THEME.winBg : THEME.lossBg;
        ctx.fill();
        ctx.lineWidth = 1.6;
        ctx.strokeStyle = won ? 'rgba(74, 222, 128, 0.48)' : 'rgba(248, 113, 113, 0.48)';
        ctx.stroke();

        ctx.fillStyle = won ? THEME.winTop : THEME.lossTop;
        ctx.font = '700 16px "Trebuchet MS", Sans, Arial, sans-serif';
        ctx.fillText(fitText(ctx, `CIBLE : x${targetMult.toFixed(2)} • CRASH : x${crashPoint.toFixed(2)}`, 280), 644, 212);

        ctx.fillStyle = makeOutcomeBrush(ctx, outcome, 644, 248, 920, 294);
        ctx.font = '700 22px "Georgia", serif';
        ctx.fillText(fitText(ctx, statusText, 280), 644, 276);
    }, 'kyuro-crash.png');
}

async function renderBlackjackCard(userObj, bet, pCards, pVal, dCards, dVal, statusText, outcome = 'neutral') {
    const suitSymbol = { S: '♠', H: '♥', D: '♦', C: '♣' };
    const isRed = (code) => ['H', 'D'].includes(String(code).slice(-1));

    return renderCard(980, 435, 'KYURO BLACKJACK', `${userObj.username} • ${formatMoney(bet, CURRENCY)}`, userObj.avatarUrl, outcome, async (ctx, av) => {
        drawAvatarBadge(ctx, av, 72, 114, 28, outcome);
        ctx.fillStyle = THEME.goldLight;
        ctx.font = '700 22px "Georgia", serif';
        ctx.fillText(fitText(ctx, `TA MAIN (${pVal})`, 360), 114, 120);
        ctx.fillText(fitText(ctx, `CROUPIER (${dVal})`, 380), 536, 120);

        const drawCard = (card, cx, cy) => {
            const hidden = card === '??';
            const red = !hidden && isRed(card);
            ctx.beginPath();
            ctx.roundRect(cx, cy, 78, 120, 12);
            ctx.fillStyle = hidden ? THEME.bgElevated : '#FAF8F2';
            ctx.fill();
            ctx.lineWidth = 2;
            ctx.strokeStyle = hidden ? THEME.goldSoft : (red ? '#DC2626' : '#1E293B');
            ctx.stroke();

            if (hidden) {
                ctx.fillStyle = THEME.goldSoft;
                ctx.font = '700 24px "Georgia", serif';
                ctx.textAlign = 'center';
                ctx.textBaseline = 'middle';
                ctx.fillText('?', cx + 39, cy + 61);
                ctx.textAlign = 'left';
                ctx.textBaseline = 'alphabetic';
                return;
            }

            const rank = String(card).slice(0, -1);
            const sym = suitSymbol[String(card).slice(-1)] || '♠';
            ctx.fillStyle = red ? '#DC2626' : '#111318';
            ctx.font = '700 18px "Trebuchet MS", Sans, Arial, sans-serif';
            ctx.fillText(rank, cx + 10, cy + 24);

            ctx.font = '700 28px "Georgia", serif';
            ctx.textAlign = 'center';
            ctx.fillText(sym, cx + 39, cy + 68);

            ctx.font = '700 16px "Trebuchet MS", Sans, Arial, sans-serif';
            ctx.textAlign = 'right';
            ctx.fillText(rank, cx + 68, cy + 108);
            ctx.textAlign = 'left';
        };

        pCards.slice(0, 5).forEach((c, i) => drawCard(c, 36 + i * 90, 148));
        dCards.slice(0, 4).forEach((c, i) => drawCard(c, 536 + i * 90, 148));

        ctx.beginPath();
        ctx.roundRect(36, 298, 908, 76, 16);
        ctx.fillStyle = outcome === 'win' ? THEME.winBg : (outcome === 'loss' ? THEME.lossBg : THEME.bgElevated);
        ctx.fill();
        ctx.lineWidth = 1.6;
        ctx.strokeStyle = outcome === 'win'
            ? 'rgba(74, 222, 128, 0.45)'
            : (outcome === 'loss' ? 'rgba(248, 113, 113, 0.45)' : THEME.borderGold);
        ctx.stroke();

        ctx.fillStyle = makeOutcomeBrush(ctx, outcome, 58, 322, 920, 356);
        ctx.font = '700 22px "Georgia", serif';
        ctx.fillText(fitText(ctx, statusText, 864), 58, 344);
    }, 'kyuro-blackjack.png');
}

async function renderMonopolyCard(userObj, pendingRent, residentsCount, maxResidentsCount) {
    return renderCard(980, 430, 'KYURO MONOPOLY', userObj.username, userObj.avatarUrl, 'neutral', async (ctx, av) => {
        drawAvatarBadge(ctx, av, 72, 116, 28, 'neutral');
        const bCount = (userObj.buildings || []).length;
        ctx.fillStyle = makeOutcomeBrush(ctx, 'neutral', 116, 90, 900, 124);
        ctx.font = '700 23px "Georgia", serif';
        ctx.fillText(fitText(ctx, `BIENS : ${bCount}  •  RÉSIDENTS : ${residentsCount}/${maxResidentsCount}`, 810), 116, 114);

        ctx.fillStyle = THEME.goldLight;
        ctx.font = '600 17px "Trebuchet MS", Sans, Arial, sans-serif';
        ctx.fillText(fitText(ctx, `LOYERS DISPONIBLES : +${formatMoney(pendingRent, CURRENCY)} (max 24h/bien)`, 810), 116, 142);

        ctx.beginPath();
        ctx.roundRect(36, 168, 908, 220, 18);
        ctx.fillStyle = THEME.bgDark;
        ctx.fill();
        ctx.lineWidth = 1.5;
        ctx.strokeStyle = THEME.borderGold;
        ctx.stroke();

        const baseY = 358;
        ctx.fillStyle = THEME.goldSoft;
        ctx.beginPath();
        ctx.roundRect(56, baseY, 868, 4, 2);
        ctx.fill();

        const slots = Math.min(6, Math.max(1, bCount || 1));
        const slotW = 840 / slots;
        for (let i = 0; i < slots; i++) {
            const item = userObj.buildings[i];
            const bw = Math.min(118, Math.floor(slotW * 0.72));
            const bx = Math.round(68 + i * slotW + (slotW - bw) / 2);
            const bh = Math.round(78 + ((i + (item ? item.tier : 1)) % 4) * 26);
            const by = baseY - bh;

            ctx.beginPath();
            ctx.roundRect(bx, by, bw, bh, 12);
            ctx.fillStyle = THEME.bgElevated;
            ctx.fill();
            ctx.lineWidth = 1.6;
            ctx.strokeStyle = THEME.goldSoft;
            ctx.stroke();
        }
    }, 'kyuro-monopoly.png');
}

async function renderCryptoCard(userObj, symbol, name, price, history, qty) {
    const vals = Array.isArray(history) && history.length > 1 ? history : [price, price];
    const prev = vals[vals.length - 2] || price;
    const pct = prev > 0 ? (((price - prev) / prev) * 100).toFixed(2) : '0.00';
    const isUp = Number(pct) >= 0;
    const trend = isUp ? 'win' : 'loss';

    return renderCard(980, 430, `KYURO CRYPTO • ${symbol}`, userObj.username, userObj.avatarUrl, trend, async (ctx, av) => {
        drawAvatarBadge(ctx, av, 72, 116, 28, trend);
        ctx.fillStyle = makeOutcomeBrush(ctx, 'neutral', 116, 90, 900, 124);
        ctx.font = '700 24px "Georgia", serif';
        ctx.fillText(fitText(ctx, `${name} (${symbol}) : ${formatMoney(price, CURRENCY)} (${isUp ? '+' : ''}${pct}%)`, 815), 116, 114);

        ctx.fillStyle = isUp ? THEME.winTop : THEME.lossTop;
        ctx.font = '600 16px "Trebuchet MS", Sans, Arial, sans-serif';
        const heldVal = Math.floor((Number(qty) || 0) * price);
        ctx.fillText(fitText(ctx, `POSITION : ${Number(qty || 0).toFixed(4)} ${symbol}  •  ESTIMATION : ${formatMoney(heldVal, CURRENCY)}`, 815), 116, 142);

        const gx = 36;
        const gy = 166;
        const gw = 908;
        const gh = 222;
        ctx.beginPath();
        ctx.roundRect(gx, gy, gw, gh, 18);
        ctx.fillStyle = THEME.bgDark;
        ctx.fill();
        ctx.lineWidth = 1.6;
        ctx.strokeStyle = isUp ? 'rgba(74, 222, 128, 0.42)' : 'rgba(248, 113, 113, 0.42)';
        ctx.stroke();

        const minV = Math.min(...vals);
        const maxV = Math.max(...vals);
        const span = Math.max(1, maxV - minV);
        const points = vals.map((v, i) => ({
            x: gx + 32 + (i / (vals.length - 1)) * (gw - 64),
            y: gy + gh - 32 - ((v - minV) / span) * (gh - 64)
        }));

        ctx.beginPath();
        points.forEach((p, idx) => (idx === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
        ctx.strokeStyle = makeOutcomeBrush(ctx, trend, gx, gy + gh, gx + gw, gy);
        ctx.lineWidth = 3.6;
        ctx.stroke();

        for (const p of points) {
            ctx.beginPath();
            ctx.arc(p.x, p.y, 4, 0, Math.PI * 2);
            ctx.fillStyle = isUp ? THEME.winMid : THEME.lossMid;
            ctx.fill();
        }
    }, 'kyuro-crypto.png');
}

async function renderLeaderboardCard(entries) {
    return renderCard(980, 450, 'KYURO LEADERBOARD', 'TOP FORTUNES', null, 'neutral', async (ctx) => {
        ctx.fillStyle = makeOutcomeBrush(ctx, 'neutral', 36, 90, 680, 124);
        ctx.font = FONT_SERIF;
        ctx.fillText('CLASSEMENT SERVEUR', 36, 114);

        const top = (entries || []).slice(0, 5);
        const maxTotal = Math.max(1, top[0]?.total || 1);

        top.forEach((entry, idx) => {
            const y = 144 + idx * 54;
            ctx.beginPath();
            ctx.roundRect(36, y, 908, 44, 12);
            ctx.fillStyle = THEME.bgElevated;
            ctx.fill();
            ctx.lineWidth = 1.2;
            ctx.strokeStyle = 'rgba(245, 197, 66, 0.24)';
            ctx.stroke();

            ctx.fillStyle = THEME.textPrimary;
            ctx.font = '700 17px "Trebuchet MS", Sans, Arial, sans-serif';
            ctx.fillText(fitText(ctx, `#${idx + 1}  ${entry.name}`, 360), 54, y + 28);

            const ratio = Math.max(0.06, Math.min(1, (entry.total || 0) / maxTotal));
            ctx.fillStyle = THEME.goldSoft;
            ctx.beginPath();
            ctx.roundRect(432, y + 16, Math.round(250 * ratio), 12, 6);
            ctx.fill();

            ctx.fillStyle = makeOutcomeBrush(ctx, 'neutral', 710, y + 10, 926, y + 36);
            ctx.textAlign = 'right';
            ctx.fillText(fitText(ctx, formatMoney(entry.total || 0, CURRENCY), 210), 926, y + 28);
            ctx.textAlign = 'left';
        });
    }, 'kyuro-leaderboard.png');
}

function getHelpCommandsByTab(tab) {
    if (tab === 'gamble') {
        return [
            '*bj <mise|all> (*blackjack)',
            '*rl <rouge|noir|vert|pair|impair> <mise>',
            '*slots <mise|all> (*slot)',
            '*cf <pile|face> <mise> (*coinflip)',
            '*dice <1-6> <mise>',
            '*crash <mise|all> [cible]',
            '*spin <mise|all>',
            '*scratch <mise|all>',
            '*duel <@membre> <mise|all>'
        ];
    }
    if (tab === 'biz') {
        return [
            '*monopoly / *immo',
            '*monopoly shop (*monopoly list)',
            '*monopoly buy <studio|residence|penthouse|citadel>',
            '*monopoly collect (*monopoly loyer)',
            '*crypto [BTC|ETH|KYR|SOL] (*bourse)',
            '*crypto buy <sym> <montant$|all>',
            '*crypto sell <sym> <qté|all>',
            '*rob <@membre> • *hack • *heist'
        ];
    }
    if (tab === 'owner') {
        return [
            '*setcasino <ID|off> (*casinochannel)',
            '*owner <id> / *unowner <id>',
            '*setvoc <#vocal|ID|off>',
            '*panelrole <@rôle|ID>',
            '*setmoney <@membre> <montant>',
            '*reseteconomy',
            '*enchère <10s-24h> <mise_départ> <titre>'
        ];
    }
    return [
        '*balance / *bal [@membre]',
        '*deposit <montant|all> (*dep)',
        '*withdraw <montant|all> (*with)',
        '*work (45m) • *daily (24h)',
        '*crime (30m) • *mine (25m) • *fish (25m)',
        '*pay <@membre> <montant|all>',
        '*gift <@membre> <montant|all>',
        '*leaderboard / *lb / *top'
    ];
}

async function renderHelpCard(tab = 'eco') {
    const validTab = ['eco', 'gamble', 'biz', 'owner'].includes(tab) ? tab : 'eco';
    const titles = {
        eco: 'Économie & Banque',
        gamble: 'Jeux de Hasard & Casino',
        biz: 'Monopoly, Crypto & Braquages',
        owner: 'Administration & Owner'
    };
    const items = getHelpCommandsByTab(validTab);
    const rows = Math.ceil(items.length / 2);
    const topStart = 148;
    const rowGap = 46;
    const boxH = Math.max(196, rows * rowGap + 24);
    const totalH = Math.max(410, topStart + boxH + 30);

    return renderCard(980, totalH, `KYURO HELP • ${validTab.toUpperCase()}`, 'PRÉFIXE *', null, 'neutral', async (ctx) => {
        ctx.fillStyle = makeOutcomeBrush(ctx, 'neutral', 36, 92, 880, 126);
        ctx.font = FONT_SERIF;
        ctx.fillText(fitText(ctx, titles[validTab], 880), 36, 116);

        ctx.beginPath();
        ctx.roundRect(36, topStart, 908, boxH, 18);
        ctx.fillStyle = THEME.bgDark;
        ctx.fill();
        ctx.lineWidth = 1.5;
        ctx.strokeStyle = THEME.borderGold;
        ctx.stroke();

        items.forEach((cmdText, idx) => {
            const col = idx % 2;
            const row = Math.floor(idx / 2);
            const cx = 52 + col * 442;
            const cy = topStart + 14 + row * rowGap;

            ctx.beginPath();
            ctx.roundRect(cx, cy, 434, 36, 10);
            ctx.fillStyle = THEME.bgElevated;
            ctx.fill();
            ctx.lineWidth = 1.1;
            ctx.strokeStyle = 'rgba(245, 197, 66, 0.25)';
            ctx.stroke();

            ctx.fillStyle = THEME.goldLight;
            ctx.font = '700 14px "Trebuchet MS", Sans, Arial, sans-serif';
            ctx.fillText(fitText(ctx, cmdText, 406), cx + 14, cy + 23);
        });
    }, 'kyuro-help.png');
}

module.exports = {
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
};
