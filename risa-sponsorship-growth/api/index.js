// Vercel serverless entry point. All /api/* requests are rewritten here (see vercel.json).
const { handle } = require('../lib/router');
module.exports = (req, res) => handle(req, res);
module.exports.config = { maxDuration: 60 };
