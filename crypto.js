const { getDb, saveDb } = require('./storage');

function tickCryptoPrices() {
    const db = getDb();
    if (!db.cryptos || typeof db.cryptos !== 'object') return;

    for (const symbol of Object.keys(db.cryptos)) {
        const asset = db.cryptos[symbol];
        if (!asset || typeof asset !== 'object') continue;
        const current = Math.max(10, Number(asset.price) || 100);
        const swing = (Math.random() - 0.49) * 0.018;
        const nextPrice = Math.max(10, Math.round(current * (1 + swing)));
        asset.price = nextPrice;
        const prevHist = Array.isArray(asset.history) ? asset.history : [current];
        asset.history = [...prevHist.slice(-23), nextPrice];
    }
    saveDb();
}

function startCryptoLoop() {
    return setInterval(() => {
        try {
            tickCryptoPrices();
        } catch (err) {
            console.error('[Crypto] Erreur tick :', err.message);
        }
    }, 8000);
}

module.exports = {
    tickCryptoPrices,
    startCryptoLoop
};
