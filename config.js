const path = require('path');

module.exports = {
    PREFIX: '*',
    CURRENCY: '$',
    PORT: Number(process.env.PORT) || 3001,
    VOC_REWARD_PER_MIN: 25,
    SUPER_OWNER_ID: '1166445202148442112',
    SUPER_OWNER_HANDLES: new Set(['graveuhq', 'k2l', '77jc']),
    DATA_DIR: process.env.KYURO_DATA_DIR || path.join(__dirname, 'data'),
    DATA_FILE: path.join(process.env.KYURO_DATA_DIR || path.join(__dirname, 'data'), 'kyuro-casino-db.json'),

    COOLDOWNS: {
        work: 45 * 60 * 1000,
        daily: 24 * 60 * 60 * 1000,
        crime: 30 * 60 * 1000,
        mine: 25 * 60 * 1000,
        fish: 25 * 60 * 1000,
        rob: 30 * 60 * 1000,
        hack: 35 * 60 * 1000,
        heist: 60 * 60 * 1000
    },

    BUILDINGS_CATALOG: {
        studio: { id: 'studio', name: 'Kyuro Loft', price: 8500, rentPerResident: 65, maxResidents: 4, tier: 1 },
        residence: { id: 'residence', name: 'Tour Gold', price: 22000, rentPerResident: 150, maxResidents: 8, tier: 2 },
        penthouse: { id: 'penthouse', name: 'Skyline Tower', price: 50000, rentPerResident: 320, maxResidents: 12, tier: 3 },
        citadel: { id: 'citadel', name: 'Kyuro Citadel', price: 110000, rentPerResident: 680, maxResidents: 20, tier: 4 }
    },

    DEFAULT_CRYPTOS: {
        BTC: { name: 'Bitcoin', price: 68500, history: [66100, 66850, 66300, 67400, 67950, 68500] },
        ETH: { name: 'Ethereum', price: 3450, history: [3310, 3365, 3340, 3405, 3425, 3450] },
        KYR: { name: 'Kyuro Coin', price: 1250, history: [1090, 1135, 1110, 1185, 1220, 1250] },
        SOL: { name: 'Solana', price: 215, history: [198, 204, 201, 208, 212, 215] }
    },

    RED_NUMBERS: new Set([1, 3, 5, 7, 9, 12, 14, 16, 18, 19, 21, 23, 25, 27, 30, 32, 34, 36]),
    SLOT_SYMBOLS: ['💎', '💠', '🪙', '⚡', '🔥'],

    THEME: {
        bgDark: '#090A0D',
        bgPanel: '#111318',
        bgElevated: '#17191F',
        goldSoft: '#F5C542',
        goldLight: '#FDE68A',
        goldMuted: '#B89332',
        borderGold: 'rgba(245, 197, 66, 0.34)',
        textPrimary: '#F8F6F0',
        textSecondary: '#C8C2B0',
        winTop: '#86EFAC',
        winMid: '#22C55E',
        winDark: '#15803D',
        winBg: 'rgba(20, 44, 29, 0.92)',
        lossTop: '#FCA5A5',
        lossMid: '#EF4444',
        lossDark: '#B91C1C',
        lossBg: 'rgba(46, 20, 24, 0.92)'
    }
};
