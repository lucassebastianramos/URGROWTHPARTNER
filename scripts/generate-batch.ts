import { generateBatch } from '../server/scripts/generate-batch.js';

const countArg = parseInt(process.argv[2] || '50', 10);
const append = process.argv.includes('--append');

generateBatch(Number.isFinite(countArg) && countArg > 0 ? countArg : 50, { append }).catch((err) => {
  console.error('❌ Error generating QR batch:', err);
  process.exit(1);
});
