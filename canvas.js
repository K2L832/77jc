const http = require('http');
const https = require('https');
const { AttachmentBuilder } = require('discord.js');
const { CURRENCY, RED_NUMBERS, THEME } = require('./config');
const { formatMoney } = require('./storage');

let NapiCanvas = null;
try { NapiCanvas = require('@napi-rs/canvas'); } catch (_) { NapiCanvas = null; }

const FONT_TITLE = '700 25px "Georgia", "Times New Roman", serif';
const FONT_BADGE = '700 16px "Trebuchet MS", "Segoe UI", Sans, Arial, sans-serif';
const FONT_BODY = '600 15px "Trebuchet MS", "Segoe UI", Sans, Arial, sans-serif';

function fitText(ctx, text, maxW) {
    const s = String(text ?? '');
    if (!maxW || ctx.measureText(s).width <= maxW) return s;
    let out = s;
    while (out.length > 1 && ctx.measureText(`${out}…`).width > maxW) out = out.slice(0, -1);
    return `${out}…`;
}

function fetchBuffer(url, redirects = 3) {
    return new Promise((resolve) => {
        if (!url || !/^https?:\/\//i.test(url)) return resolve(null);
        const mod = url.startsWith('https://') ? https : http;
        const req = mod.get(url, { timeout: 2500, headers: { 'User-Agent': 'KyuroCasinoV2/2.0' } }, (res) => {
            if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location && redirects > 0) {
                return resolve(fetchBuffer(res.headers.location, redirects - 1));
            }
            if (res.statusCode !== 200) return resolve(null);
            const chunks = [];
            res.on('data', (c) => chunks.push(c));
            res.on('end', () => resolve(Buffer.concat(chunks)));
            res.on('error', () => resolve(null));
        });
        req.on('error', () => resolve(null));
        req.on('timeout', () => { req.destroy(); resolve(null); });
    });
}

async function loadAvatarSafe(url) {
    if (!NapiCanvas || !url) return null;
    try {
        const png = url.replace(/\.(webp|jpg|jpeg)(\?|$)/i, '.png$2');
        const buf = (await fetchBuffer(png)) || (await fetchBuffer(url));
        return buf && buf.length > 64 ? await NapiCanvas.loadImage(buf) : null;
    } catch (_) { return null; }
}

function outcomeGrad(ctx, outcome, x0, y0, x1, y1) {
    const g = ctx.createLinearGradient(x0, y0, x1, y1);
    if (outcome === 'win') { g.addColorStop(0, THEME.winTop); g.addColorStop(0.55, THEME.winMid); g.addColorStop(1, THEME.winDark); return g; }
    if (outcome === 'loss') { g.addColorStop(0, THEME.lossTop); g.addColorStop(0.55, THEME.lossMid); g.addColorStop(1, THEME.lossDark); return g; }
    g.addColorStop(0, THEME.goldLight); g.addColorStop(0.6, THEME.goldSoft); g.addColorStop(1, THEME.goldMuted);
    return g;
}

function drawFrame(ctx, w, h, tag, rightText, outcome = 'neutral') {
    const bg = ctx.createLinearGradient(0, 0, w, h);
    bg.addColorStop(0, THEME.bgDark);
    bg.addColorStop(1, THEME.bgPanel);
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, w, h);

    ctx.beginPath();
    ctx.roundRect(14, 14, w - 28, h - 28, 24);
    ctx.fillStyle = THEME.bgPanel;
    ctx.fill();
    ctx.lineWidth = 1.8;
    ctx.strokeStyle = outcome === 'win' ? 'rgba(74,222,128,0.48)' : (outcome === 'loss' ? 'rgba(248,113,113,0.48)' : THEME.borderGold);
    ctx.stroke();

    ctx.font = FONT_BADGE;
    const bw = Math.max(145, Math.ceil(ctx.measureText(String(tag || 'KYURO')).width + 30));
    ctx.beginPath();
    ctx.roundRect(30, 26, bw, 32, 11);
    ctx.fillStyle = THEME.bgElevated;
    ctx.fill();
    ctx.lineWidth = 1.2;
    ctx.strokeStyle = THEME.borderGold;
    ctx.stroke();

    ctx.fillStyle = outcomeGrad(ctx, 'neutral', 30, 26, 30 + bw, 58);
    ctx.textBaseline = 'middle';
    ctx.fillText(fitText(ctx, tag, bw - 22), 45, 42);

    if (rightText) {
        ctx.fillStyle = THEME.goldLight;
        ctx.textAlign = 'right';
        ctx.fillText(fitText(ctx, rightText, 270), w - 32, 42);
        ctx.textAlign = 'left';
    }
    ctx.textBaseline = 'alphabetic';
}

function drawAvatar(ctx, img, cx, cy, r, outcome = 'neutral') {
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, r + 3, 0, Math.PI * 2);
    ctx.fillStyle = outcomeGrad(ctx, outcome, cx - r, cy - r, cx + r, cy + r);
    ctx.fill();
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.clip();
    if (img) ctx.drawImage(img, cx - r, cy - r, r * 2, r * 2);
    else {
        ctx.fillStyle = THEME.bgElevated;
        ctx.fillRect(cx - r, cy - r, r * 2, r * 2);
    }
    ctx.restore();
}

async function makeCard(w, h, tag, rightText, avatarUrl, outcome, drawFn, fileName) {
    if (!NapiCanvas) return new AttachmentBuilder(Buffer.from(''), { name: fileName });
    const c = NapiCanvas.createCanvas(w, h);
    const ctx = c.getContext('2d');
    const av = await loadAvatarSafe(avatarUrl);
    drawFrame(ctx, w, h, tag, rightText, outcome);
    await drawFn(ctx, av, w, h);
    return new AttachmentBuilder(await c.encode('png'), { name: fileName });
}

function drawCatchSilhouette(ctx, cx, cy, kind, color) {
    ctx.save();
    ctx.fillStyle = color;
    ctx.strokeStyle = color;
    if (kind === 'PERLE') {
        ctx.beginPath();
        ctx.arc(cx, cy, 26, 0, Math.PI * 2);
        ctx.fill();
    } else if (kind === 'COFFRE' || kind === 'OR') {
        ctx.beginPath();
        ctx.roundRect(cx - 34, cy - 22, 68, 44, 8);
        ctx.fill();
    } else if (kind === 'BROCHET') {
        ctx.beginPath();
        ctx.ellipse(cx, cy, 42, 12, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.beginPath();
        ctx.moveTo(cx + 38, cy);
        ctx.lineTo(cx + 56, cy - 15);
        ctx.lineTo(cx + 56, cy + 15);
        ctx.closePath();
        ctx.fill();
    } else {
        ctx.beginPath();
        ctx.ellipse(cx - 4, cy, 32, 18, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.beginPath();
        ctx.moveTo(cx + 26, cy);
        ctx.lineTo(cx + 46, cy - 16);
        ctx.lineTo(cx + 46, cy + 16);
        ctx.closePath();
        ctx.fill();
    }
    ctx.restore();
}

function drawOreSilhouette(ctx, cx, cy, kind, color) {
    ctx.save();
    ctx.fillStyle = color;
    if (kind === 'DIAMANT') {
        ctx.beginPath();
        ctx.moveTo(cx, cy - 30);
        ctx.lineTo(cx + 32, cy - 6);
        ctx.lineTo(cx + 18, cy + 28);
        ctx.lineTo(cx - 18, cy + 28);
        ctx.lineTo(cx - 32, cy - 6);
        ctx.closePath();
        ctx.fill();
    } else if (kind === 'OR' || kind === 'KYR') {
        ctx.beginPath();
        ctx.moveTo(cx - 28, cy + 18);
        ctx.lineTo(cx - 14, cy - 18);
        ctx.lineTo(cx + 20, cy - 18);
        ctx.lineTo(cx + 36, cy + 18);
        ctx.closePath();
        ctx.fill();
    } else {
        ctx.beginPath();
        ctx.roundRect(cx - 26, cy - 22, 52, 44, 10);
        ctx.fill();
    }
    ctx.restore();
}
async function renderGridRewardCard(userObj, mode, itemLabel, gain, flavorText) {
    const isMine = mode === 'MINE';
    const outcome = 'win';

    return makeCard(980, 415, `KYURO ${mode}`, userObj.username, userObj.avatarUrl, outcome, async (ctx, av) => {
        drawAvatar(ctx, av, 72, 118, 29, outcome);
        ctx.fillStyle = outcomeGrad(ctx, outcome, 116, 92, 900, 128);
        ctx.font = FONT_TITLE;
        ctx.fillText(fitText(ctx, `${isMine ? 'Minerai extrait' : 'Prise attrapée'} : ${itemLabel} (+${formatMoney(gain)})`, 815), 116, 122);

        const lx = 36, ly = 166, lw = 446, lh = 198;
        ctx.beginPath();
        ctx.roundRect(lx, ly, lw, lh, 18);
        ctx.fillStyle = THEME.bgDark;
        ctx.fill();
        ctx.lineWidth = 1.6;
        ctx.strokeStyle = 'rgba(74, 222, 128, 0.45)';
        ctx.stroke();

        ctx.fillStyle = THEME.winTop;
        ctx.font = FONT_BADGE;
        ctx.fillText(isMine ? 'SCHÉMA FILON & SILHOUETTE' : 'SCHÉMA LIGNE & SILHOUETTE', lx + 18, ly + 30);

        const silBoxX = lx + 18, silBoxY = ly + 46, silBoxW = 148, silBoxH = 132;
        ctx.beginPath();
        ctx.roundRect(silBoxX, silBoxY, silBoxW, silBoxH, 14);
        ctx.fillStyle = THEME.winBg;
        ctx.fill();
        ctx.lineWidth = 1.4;
        ctx.strokeStyle = 'rgba(74, 222, 128, 0.5)';
        ctx.stroke();

        if (isMine) drawOreSilhouette(ctx, silBoxX + silBoxW / 2, silBoxY + silBoxH / 2, itemLabel, THEME.winTop);
        else drawCatchSilhouette(ctx, silBoxX + silBoxW / 2, silBoxY + silBoxH / 2, itemLabel, THEME.winTop);

        const lineX = silBoxX + silBoxW + 24;
        const lineY = silBoxY + silBoxH / 2;
        ctx.beginPath();
        ctx.moveTo(lx + 18, lineY);
        ctx.lineTo(silBoxX - 8, lineY);
        ctx.strokeStyle = THEME.winTop;
        ctx.lineWidth = 2.5;
        ctx.stroke();

        ctx.fillStyle = THEME.textPrimary;
        ctx.font = '700 18px "Trebuchet MS", Sans, Arial, sans-serif';
        ctx.fillText(fitText(ctx, itemLabel, lw - lineX - 16), lineX, lineY - 12);
        ctx.fillStyle = THEME.textSecondary;
        ctx.font = FONT_BODY;
        ctx.fillText(fitText(ctx, isMine ? 'Veine touchée' : 'Ligne ferrée', lw - lineX - 16), lineX, lineY + 18);

        const rx = 500, ry = 166, rw = 444, rh = 198;
        ctx.beginPath();
        ctx.roundRect(rx, ry, rw, rh, 18);
        ctx.fillStyle = THEME.winBg;
        ctx.fill();
        ctx.lineWidth = 1.6;
        ctx.strokeStyle = 'rgba(74, 222, 128, 0.45)';
        ctx.stroke();

        ctx.fillStyle = THEME.winTop;
        ctx.font = FONT_BADGE;
        ctx.fillText('GAIN NET', rx + 22, ry + 32);

        ctx.fillStyle = outcomeGrad(ctx, outcome, rx + 22, ry + 54, rx + 410, ry + 98);
        ctx.font = '700 32px "Georgia", serif';
        ctx.fillText(fitText(ctx, `+${formatMoney(gain)}`, 390), rx + 22, ry + 88);

        ctx.fillStyle = THEME.textSecondary;
        ctx.font = FONT_BODY;
        ctx.fillText(fitText(ctx, flavorText, 390), rx + 22, ry + 132);
        ctx.fillText(fitText(ctx, `Cash actuel : ${formatMoney(userObj.cash || 0)}`, 390), rx + 22, ry + 162);
    }, isMine ? 'kyuro-mine.png' : 'kyuro-fish.png');
}

async function renderWalletCard(userObj, subtitle = '') {
    return makeCard(980, 420, 'KYURO WALLET', userObj.username, userObj.avatarUrl, 'neutral', async (ctx, av) => {
        drawAvatar(ctx, av, 72, 118, 29, 'neutral');
        ctx.fillStyle = outcomeGrad(ctx, 'neutral', 116, 92, 680, 126);
        ctx.font = FONT_TITLE;
        ctx.fillText('PORTEFEUILLE & BANQUE', 116, 114);

        ctx.fillStyle = THEME.textSecondary;
        ctx.font = FONT_BODY;
        ctx.fillText(fitText(ctx, subtitle || 'Compte joueur Kyuro Casino', 790), 116, 142);

        const total = (userObj.cash || 0) + (userObj.bank || 0);
        const games = (userObj.stats?.wins || 0) + (userObj.stats?.losses || 0);
        const winrate = games > 0 ? Math.round(((userObj.stats?.wins || 0) / games) * 100) : 0;

        const cols = [
            { label: 'CASH LIQUIDE', val: formatMoney(userObj.cash), sub: 'Disponible pour jouer' },
            { label: 'COFFRE BANQUE', val: formatMoney(userObj.bank), sub: 'Protégé contre *rob' },
            { label: 'FORTUNE TOTALE', val: formatMoney(total), sub: `Winrate ${winrate}% • Misé ${formatMoney(userObj.stats?.wagered || 0)}` }
        ];

        cols.forEach((cItem, i) => {
            const x = 34 + i * 308, y = 176;
            ctx.beginPath();
            ctx.roundRect(x, y, 292, 202, 20);
            ctx.fillStyle = THEME.bgElevated;
            ctx.fill();
            ctx.lineWidth = 1.4;
            ctx.strokeStyle = THEME.borderGold;
            ctx.stroke();

            ctx.fillStyle = THEME.goldSoft;
            ctx.font = FONT_BADGE;
            ctx.fillText(cItem.label, x + 20, y + 36);

            ctx.fillStyle = outcomeGrad(ctx, 'neutral', x + 20, y + 76, x + 270, y + 114);
            ctx.font = '700 28px "Georgia", serif';
            ctx.fillText(fitText(ctx, cItem.val, 250), x + 20, y + 104);

            ctx.fillStyle = THEME.textSecondary;
            ctx.font = FONT_BODY;
            ctx.fillText(fitText(ctx, cItem.sub, 250), x + 20, y + 168);
        });
    }, 'kyuro-wallet.png');
}

async function renderActionCard(userObj, badge, headline, subline, outcome = 'neutral', bet = null) {
    return makeCard(980, 390, `KYURO • ${badge}`, userObj.username, userObj.avatarUrl, outcome, async (ctx, av) => {
        drawAvatar(ctx, av, 72, 120, 29, outcome);
        ctx.fillStyle = outcomeGrad(ctx, outcome, 116, 92, 920, 128);
        ctx.font = FONT_TITLE;
        ctx.fillText(fitText(ctx, headline, 810), 116, 122);

        const fillBox = outcome === 'win' ? THEME.winBg : (outcome === 'loss' ? THEME.lossBg : THEME.bgElevated);
        const borderBox = outcome === 'win' ? 'rgba(74,222,128,0.45)' : (outcome === 'loss' ? 'rgba(248,113,113,0.45)' : THEME.borderGold);

        ctx.beginPath();
        ctx.roundRect(36, 170, 344, 172, 18);
        ctx.fillStyle = fillBox;
        ctx.fill();
        ctx.lineWidth = 1.6;
        ctx.strokeStyle = borderBox;
        ctx.stroke();

        ctx.fillStyle = outcome === 'win' ? THEME.winTop : (outcome === 'loss' ? THEME.lossTop : THEME.goldSoft);
        ctx.font = FONT_BADGE;
        ctx.fillText('RÉSUMÉ', 56, 204);

        ctx.fillStyle = THEME.textPrimary;
        ctx.font = '700 20px "Trebuchet MS", Sans, Arial, sans-serif';
        const l1 = bet !== null && bet !== undefined ? `Mise : ${formatMoney(bet)}` : `Statut : ${outcome === 'win' ? 'Succès' : (outcome === 'loss' ? 'Échec' : 'Actif')}`;
        ctx.fillText(fitText(ctx, l1, 304), 56, 246);

        ctx.fillStyle = THEME.textSecondary;
        ctx.font = FONT_BODY;
        ctx.fillText(fitText(ctx, `Cash : ${formatMoney(userObj.cash || 0)}`, 304), 56, 294);

        ctx.beginPath();
        ctx.roundRect(398, 170, 546, 172, 18);
        ctx.fillStyle = fillBox;
        ctx.fill();
        ctx.lineWidth = 1.6;
        ctx.strokeStyle = borderBox;
        ctx.stroke();

        ctx.fillStyle = outcomeGrad(ctx, outcome, 424, 225, 920, 285);
        ctx.font = FONT_TITLE;
        ctx.fillText(fitText(ctx, subline, 496), 424, 262);
    }, 'kyuro-action.png');
}
async function renderRouletteCard(userObj, num, color, choiceLabel, bet, statusText, won) {
    const outcome = won ? 'win' : 'loss';
    return makeCard(980, 430, 'KYURO ROULETTE', `${userObj.username} • ${formatMoney(bet)}`, userObj.avatarUrl, outcome, async (ctx, av) => {
        drawAvatar(ctx, av, 72, 114, 28, outcome);
        ctx.fillStyle = outcomeGrad(ctx, outcome, 116, 90, 920, 124);
        ctx.font = '700 22px "Georgia", serif';
        ctx.fillText(fitText(ctx, `Tirage : ${num} (${color.toUpperCase()}) • Pari : ${choiceLabel.toUpperCase()}`, 815), 116, 118);

        ctx.beginPath();
        ctx.roundRect(36, 158, 566, 232, 18);
        ctx.fillStyle = THEME.bgDark;
        ctx.fill();
        ctx.lineWidth = 1.5;
        ctx.strokeStyle = THEME.borderGold;
        ctx.stroke();

        const sample = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
        sample.forEach((n, idx) => {
            const c = idx % 4, r = Math.floor(idx / 4);
            const bx = 54 + c * 134, by = 178 + r * 68, bw = 122, bh = 54;
            const isHit = n === num || (idx === 11 && num >= 11);
            ctx.beginPath();
            ctx.roundRect(bx, by, bw, bh, 10);
            ctx.fillStyle = isHit ? (won ? THEME.winBg : THEME.lossBg) : THEME.bgElevated;
            ctx.fill();
            ctx.lineWidth = isHit ? 2.2 : 1.1;
            ctx.strokeStyle = isHit ? (won ? THEME.winTop : THEME.lossTop) : 'rgba(245,197,66,0.24)';
            ctx.stroke();

            ctx.fillStyle = isHit ? '#FFFFFF' : (n === 0 ? THEME.winTop : (RED_NUMBERS.has(n) ? THEME.lossTop : THEME.textPrimary));
            ctx.font = '700 15px "Trebuchet MS", Sans, Arial, sans-serif';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(n === 0 ? '0 VERT' : `${n} ${RED_NUMBERS.has(n) ? 'R' : 'N'}`, bx + bw / 2, by + bh / 2);
            ctx.textAlign = 'left';
            ctx.textBaseline = 'alphabetic';
        });

        ctx.beginPath();
        ctx.roundRect(620, 158, 324, 232, 18);
        ctx.fillStyle = won ? THEME.winBg : THEME.lossBg;
        ctx.fill();
        ctx.lineWidth = 1.6;
        ctx.strokeStyle = won ? 'rgba(74,222,128,0.48)' : 'rgba(248,113,113,0.48)';
        ctx.stroke();

        ctx.fillStyle = outcomeGrad(ctx, outcome, 644, 214, 920, 258);
        ctx.font = '700 32px "Georgia", serif';
        ctx.fillText(fitText(ctx, `${num} • ${color.toUpperCase()}`, 276), 644, 242);

        ctx.fillStyle = THEME.textPrimary;
        ctx.font = '700 19px "Trebuchet MS", Sans, Arial, sans-serif';
        ctx.fillText(fitText(ctx, statusText, 276), 644, 298);

        ctx.fillStyle = THEME.textSecondary;
        ctx.font = FONT_BODY;
        ctx.fillText(fitText(ctx, `Cash : ${formatMoney(userObj.cash || 0)}`, 276), 644, 348);
    }, 'kyuro-roulette.png');
}

async function renderSlotsCard(userObj, reels, bet, statusText, won) {
    const outcome = won ? 'win' : 'loss';
    const labels = { '💎': 'DIAMANT', '💠': 'KYURO', '🪙': 'OR', '⚡': 'VOLT', '🔥': 'FEU' };
    return makeCard(980, 420, 'KYURO SLOTS', `${userObj.username} • ${formatMoney(bet)}`, userObj.avatarUrl, outcome, async (ctx, av) => {
        drawAvatar(ctx, av, 72, 114, 28, outcome);
        ctx.fillStyle = outcomeGrad(ctx, outcome, 116, 90, 920, 124);
        ctx.font = FONT_TITLE;
        ctx.fillText(fitText(ctx, statusText, 810), 116, 120);

        reels.forEach((sym, idx) => {
            const rx = 38 + idx * 308, ry = 166, rw = 288, rh = 204;
            ctx.beginPath();
            ctx.roundRect(rx, ry, rw, rh, 18);
            ctx.fillStyle = won ? THEME.winBg : THEME.lossBg;
            ctx.fill();
            ctx.lineWidth = 1.6;
            ctx.strokeStyle = won ? 'rgba(74,222,128,0.48)' : 'rgba(248,113,113,0.48)';
            ctx.stroke();

            ctx.fillStyle = outcomeGrad(ctx, outcome, rx, ry, rx + rw, ry + rh);
            ctx.font = '700 30px "Georgia", serif';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(labels[sym] || sym, rx + rw / 2, ry + rh / 2);
            ctx.textAlign = 'left';
            ctx.textBaseline = 'alphabetic';
        });
    }, 'kyuro-slots.png');
}

async function renderCoinflipCard(userObj, choice, result, bet, statusText, won) {
    const outcome = won ? 'win' : 'loss';
    return makeCard(980, 410, 'KYURO COINFLIP', `${userObj.username} • ${formatMoney(bet)}`, userObj.avatarUrl, outcome, async (ctx, av) => {
        drawAvatar(ctx, av, 72, 116, 28, outcome);
        ctx.fillStyle = outcomeGrad(ctx, outcome, 116, 92, 920, 126);
        ctx.font = FONT_TITLE;
        ctx.fillText(fitText(ctx, statusText, 810), 116, 122);

        ctx.beginPath();
        ctx.arc(146, 254, 76, 0, Math.PI * 2);
        ctx.fillStyle = won ? THEME.winBg : THEME.lossBg;
        ctx.fill();
        ctx.lineWidth = 2.5;
        ctx.strokeStyle = won ? THEME.winTop : THEME.lossTop;
        ctx.stroke();

        ctx.fillStyle = THEME.textPrimary;
        ctx.font = '700 24px "Georgia", serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(result.toUpperCase(), 146, 255);
        ctx.textAlign = 'left';
        ctx.textBaseline = 'alphabetic';

        ctx.beginPath();
        ctx.roundRect(256, 174, 688, 160, 18);
        ctx.fillStyle = THEME.bgDark;
        ctx.fill();
        ctx.lineWidth = 1.5;
        ctx.strokeStyle = THEME.borderGold;
        ctx.stroke();

        ctx.fillStyle = THEME.goldLight;
        ctx.font = '700 20px "Trebuchet MS", Sans, Arial, sans-serif';
        ctx.fillText(fitText(ctx, `Choisi : ${choice.toUpperCase()}  •  Tiré : ${result.toUpperCase()}`, 640), 282, 232);
        ctx.fillStyle = THEME.textSecondary;
        ctx.font = FONT_BODY;
        ctx.fillText(fitText(ctx, statusText, 640), 282, 284);
    }, 'kyuro-coinflip.png');
}

async function renderDiceCard(userObj, roll, guess, bet, statusText, won) {
    const outcome = won ? 'win' : 'loss';
    return makeCard(980, 415, 'KYURO DICE', `${userObj.username} • ${formatMoney(bet)}`, userObj.avatarUrl, outcome, async (ctx, av) => {
        drawAvatar(ctx, av, 72, 116, 28, outcome);
        ctx.fillStyle = outcomeGrad(ctx, outcome, 116, 92, 920, 126);
        ctx.font = FONT_TITLE;
        ctx.fillText(fitText(ctx, statusText, 810), 116, 122);

        [roll, guess].forEach((val, idx) => {
            const dx = 42 + idx * 204, dy = 166, ds = 178;
            ctx.beginPath();
            ctx.roundRect(dx, dy, ds, ds, 20);
            ctx.fillStyle = won ? THEME.winBg : THEME.lossBg;
            ctx.fill();
            ctx.lineWidth = 2;
            ctx.strokeStyle = won ? THEME.winTop : THEME.lossTop;
            ctx.stroke();

            ctx.fillStyle = THEME.textPrimary;
            ctx.font = '700 44px "Georgia", serif';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(String(val), dx + ds / 2, dy + ds / 2);
            ctx.textAlign = 'left';
            ctx.textBaseline = 'alphabetic';
        });

        ctx.beginPath();
        ctx.roundRect(450, 166, 494, 178, 18);
        ctx.fillStyle = THEME.bgDark;
        ctx.fill();
        ctx.lineWidth = 1.5;
        ctx.strokeStyle = THEME.borderGold;
        ctx.stroke();

        ctx.fillStyle = THEME.goldLight;
        ctx.font = '700 20px "Trebuchet MS", Sans, Arial, sans-serif';
        ctx.fillText(fitText(ctx, `Dé tiré : ${roll}  •  Choix : ${guess}`, 450), 474, 226);
        ctx.fillStyle = THEME.textSecondary;
        ctx.font = FONT_BODY;
        ctx.fillText(fitText(ctx, statusText, 450), 474, 282);
    }, 'kyuro-dice.png');
}

async function renderCrashCard(userObj, crashPoint, targetMult, bet, statusText, won) {
    const outcome = won ? 'win' : 'loss';
    return makeCard(980, 415, 'KYURO CRASH', `${userObj.username} • ${formatMoney(bet)}`, userObj.avatarUrl, outcome, async (ctx, av) => {
        drawAvatar(ctx, av, 72, 116, 28, outcome);
        ctx.fillStyle = outcomeGrad(ctx, outcome, 116, 92, 920, 126);
        ctx.font = FONT_TITLE;
        ctx.fillText(fitText(ctx, statusText, 810), 116, 122);

        const gx = 36, gy = 164, gw = 566, gh = 196;
        ctx.beginPath();
        ctx.roundRect(gx, gy, gw, gh, 18);
        ctx.fillStyle = THEME.bgDark;
        ctx.fill();
        ctx.lineWidth = 1.6;
        ctx.strokeStyle = won ? 'rgba(74,222,128,0.45)' : 'rgba(248,113,113,0.45)';
        ctx.stroke();

        const pts = won
            ? [{ x: gx + 24, y: gy + gh - 28 }, { x: gx + 200, y: gy + gh - 72 }, { x: gx + 380, y: gy + gh - 122 }, { x: gx + gw - 28, y: gy + 30 }]
            : [{ x: gx + 24, y: gy + gh - 28 }, { x: gx + 210, y: gy + gh - 84 }, { x: gx + 370, y: gy + 56 }, { x: gx + gw - 28, y: gy + gh - 42 }];

        ctx.beginPath();
        pts.forEach((p, idx) => (idx === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
        ctx.strokeStyle = outcomeGrad(ctx, outcome, gx, gy + gh, gx + gw, gy);
        ctx.lineWidth = 4;
        ctx.stroke();

        ctx.beginPath();
        ctx.roundRect(620, 164, 324, 196, 18);
        ctx.fillStyle = won ? THEME.winBg : THEME.lossBg;
        ctx.fill();
        ctx.lineWidth = 1.6;
        ctx.strokeStyle = won ? 'rgba(74,222,128,0.48)' : 'rgba(248,113,113,0.48)';
        ctx.stroke();

        ctx.fillStyle = won ? THEME.winTop : THEME.lossTop;
        ctx.font = FONT_BADGE;
        ctx.fillText(fitText(ctx, `CIBLE x${targetMult.toFixed(2)} • CRASH x${crashPoint.toFixed(2)}`, 280), 644, 212);

        ctx.fillStyle = outcomeGrad(ctx, outcome, 644, 248, 920, 294);
        ctx.font = '700 22px "Georgia", serif';
        ctx.fillText(fitText(ctx, statusText, 280), 644, 276);
    }, 'kyuro-crash.png');
}

async function renderBlackjackCard(userObj, bet, pCards, pVal, dCards, dVal, statusText, outcome = 'neutral') {
    const suitSym = { S: '♠', H: '♥', D: '♦', C: '♣' };
    const isRed = (code) => ['H', 'D'].includes(String(code).slice(-1));

    return makeCard(980, 435, 'KYURO BLACKJACK', `${userObj.username} • ${formatMoney(bet)}`, userObj.avatarUrl, outcome, async (ctx, av) => {
        drawAvatar(ctx, av, 72, 114, 28, outcome);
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
            const sym = suitSym[String(card).slice(-1)] || '♠';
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
        ctx.strokeStyle = outcome === 'win' ? 'rgba(74,222,128,0.45)' : (outcome === 'loss' ? 'rgba(248,113,113,0.45)' : THEME.borderGold);
        ctx.stroke();

        ctx.fillStyle = outcomeGrad(ctx, outcome, 58, 322, 920, 356);
        ctx.font = '700 22px "Georgia", serif';
        ctx.fillText(fitText(ctx, statusText, 864), 58, 344);
    }, 'kyuro-blackjack.png');
}

async function renderMonopolyCard(userObj, pendingRent, residentsCount, maxResidentsCount) {
    return makeCard(980, 430, 'KYURO MONOPOLY', userObj.username, userObj.avatarUrl, 'neutral', async (ctx, av) => {
        drawAvatar(ctx, av, 72, 116, 28, 'neutral');
        const bCount = (userObj.buildings || []).length;
        ctx.fillStyle = outcomeGrad(ctx, 'neutral', 116, 90, 900, 124);
        ctx.font = '700 23px "Georgia", serif';
        ctx.fillText(fitText(ctx, `BIENS : ${bCount}  •  RÉSIDENTS : ${residentsCount}/${maxResidentsCount}`, 810), 116, 114);

        ctx.fillStyle = THEME.goldLight;
        ctx.font = FONT_BODY;
        ctx.fillText(fitText(ctx, `LOYERS DISPONIBLES : +${formatMoney(pendingRent)} (max 24h/bien)`, 810), 116, 142);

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

    return makeCard(980, 430, `KYURO CRYPTO • ${symbol}`, userObj.username, userObj.avatarUrl, trend, async (ctx, av) => {
        drawAvatar(ctx, av, 72, 116, 28, trend);
        ctx.fillStyle = outcomeGrad(ctx, 'neutral', 116, 90, 900, 124);
        ctx.font = '700 24px "Georgia", serif';
        ctx.fillText(fitText(ctx, `${name} (${symbol}) : ${formatMoney(price)} (${isUp ? '+' : ''}${pct}%)`, 815), 116, 114);

        ctx.fillStyle = isUp ? THEME.winTop : THEME.lossTop;
        ctx.font = FONT_BODY;
        const heldVal = Math.floor((Number(qty) || 0) * price);
        ctx.fillText(fitText(ctx, `POSITION : ${Number(qty || 0).toFixed(4)} ${symbol}  •  ESTIMATION : ${formatMoney(heldVal)}`, 815), 116, 142);

        const gx = 36, gy = 166, gw = 908, gh = 222;
        ctx.beginPath();
        ctx.roundRect(gx, gy, gw, gh, 18);
        ctx.fillStyle = THEME.bgDark;
        ctx.fill();
        ctx.lineWidth = 1.6;
        ctx.strokeStyle = isUp ? 'rgba(74,222,128,0.42)' : 'rgba(248,113,113,0.42)';
        ctx.stroke();

        const minV = Math.min(...vals), maxV = Math.max(...vals), span = Math.max(1, maxV - minV);
        const pts = vals.map((v, i) => ({
            x: gx + 32 + (i / (vals.length - 1)) * (gw - 64),
            y: gy + gh - 32 - ((v - minV) / span) * (gh - 64)
        }));

        ctx.beginPath();
        pts.forEach((p, idx) => (idx === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
        ctx.strokeStyle = outcomeGrad(ctx, trend, gx, gy + gh, gx + gw, gy);
        ctx.lineWidth = 3.6;
        ctx.stroke();

        for (const p of pts) {
            ctx.beginPath();
            ctx.arc(p.x, p.y, 4, 0, Math.PI * 2);
            ctx.fillStyle = isUp ? THEME.winMid : THEME.lossMid;
            ctx.fill();
        }
    }, 'kyuro-crypto.png');
}

async function renderLeaderboardCard(entries) {
    return makeCard(980, 450, 'KYURO LEADERBOARD', 'TOP FORTUNES', null, 'neutral', async (ctx) => {
        ctx.fillStyle = outcomeGrad(ctx, 'neutral', 36, 90, 680, 124);
        ctx.font = FONT_TITLE;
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
            ctx.strokeStyle = 'rgba(245,197,66,0.24)';
            ctx.stroke();

            ctx.fillStyle = THEME.textPrimary;
            ctx.font = '700 17px "Trebuchet MS", Sans, Arial, sans-serif';
            ctx.fillText(fitText(ctx, `#${idx + 1}  ${entry.name}`, 360), 54, y + 28);

            const ratio = Math.max(0.06, Math.min(1, (entry.total || 0) / maxTotal));
            ctx.fillStyle = THEME.goldSoft;
            ctx.beginPath();
            ctx.roundRect(432, y + 16, Math.round(250 * ratio), 12, 6);
            ctx.fill();

            ctx.fillStyle = outcomeGrad(ctx, 'neutral', 710, y + 10, 926, y + 36);
            ctx.textAlign = 'right';
            ctx.fillText(fitText(ctx, formatMoney(entry.total || 0), 210), 926, y + 28);
            ctx.textAlign = 'left';
        });
    }, 'kyuro-leaderboard.png');
}

function getHelpCommandsByTab(tab) {
    if (tab === 'gamble') {
        return ['*bj <mise|all> (*blackjack)', '*rl <rouge|noir|vert|pair|impair> <mise>', '*slots <mise|all> (*slot)', '*cf <pile|face> <mise> (*coinflip)', '*dice <1-6> <mise>', '*crash <mise|all> [cible]', '*spin <mise|all>', '*scratch <mise|all>', '*duel <@membre> <mise|all>'];
    }
    if (tab === 'biz') {
        return ['*monopoly / *immo', '*monopoly shop (*monopoly list)', '*monopoly buy <studio|residence|penthouse|citadel>', '*monopoly collect (*monopoly loyer)', '*crypto [BTC|ETH|KYR|SOL] (*bourse)', '*crypto buy <sym> <montant$|all>', '*crypto sell <sym> <qté|all>', '*rob <@membre> • *hack • *heist'];
    }
    if (tab === 'owner') {
        return ['*setcasino <ID|off> (*casinochannel)', '*owner <id> / *unowner <id>', '*setvoc <#vocal|ID|off>', '*panelrole <@rôle|ID>', '*setmoney <@membre> <montant>', '*reseteconomy', '*enchère <10s-24h> <mise_départ> <titre>'];
    }
    return ['*balance / *bal [@membre]', '*deposit <montant|all> (*dep)', '*withdraw <montant|all> (*with)', '*work (45m) • *daily (24h)', '*crime (30m) • *mine (25m) • *fish (25m)', '*pay <@membre> <montant|all>', '*gift <@membre> <montant|all>', '*leaderboard / *lb / *top'];
}

async function renderHelpCard(tab = 'eco') {
    const validTab = ['eco', 'gamble', 'biz', 'owner'].includes(tab) ? tab : 'eco';
    const titles = { eco: 'Économie & Banque', gamble: 'Jeux de Hasard & Casino', biz: 'Monopoly, Crypto & Braquages', owner: 'Administration & Owner' };
    const items = getHelpCommandsByTab(validTab);
    const rows = Math.ceil(items.length / 2);
    const topStart = 148, rowGap = 46;
    const boxH = Math.max(196, rows * rowGap + 24);
    const totalH = Math.max(410, topStart + boxH + 30);

    return makeCard(980, totalH, `KYURO HELP • ${validTab.toUpperCase()}`, 'PRÉFIXE *', null, 'neutral', async (ctx) => {
        ctx.fillStyle = outcomeGrad(ctx, 'neutral', 36, 92, 880, 126);
        ctx.font = FONT_TITLE;
        ctx.fillText(fitText(ctx, titles[validTab], 880), 36, 116);

        ctx.beginPath();
        ctx.roundRect(36, topStart, 908, boxH, 18);
        ctx.fillStyle = THEME.bgDark;
        ctx.fill();
        ctx.lineWidth = 1.5;
        ctx.strokeStyle = THEME.borderGold;
        ctx.stroke();

        items.forEach((cmdText, idx) => {
            const col = idx % 2, row = Math.floor(idx / 2);
            const cx = 52 + col * 442, cy = topStart + 14 + row * rowGap;
            ctx.beginPath();
            ctx.roundRect(cx, cy, 434, 36, 10);
            ctx.fillStyle = THEME.bgElevated;
            ctx.fill();
            ctx.lineWidth = 1.1;
            ctx.strokeStyle = 'rgba(245,197,66,0.25)';
            ctx.stroke();

            ctx.fillStyle = THEME.goldLight;
            ctx.font = '700 14px "Trebuchet MS", Sans, Arial, sans-serif';
            ctx.fillText(fitText(ctx, cmdText, 406), cx + 14, cy + 23);
        });
    }, 'kyuro-help.png');
}

module.exports = {
    renderWalletCard, renderActionCard, renderGridRewardCard, renderRouletteCard,
    renderSlotsCard, renderCoinflipCard, renderDiceCard, renderCrashCard,
    renderBlackjackCard, renderMonopolyCard, renderCryptoCard, renderLeaderboardCard, renderHelpCard
};
