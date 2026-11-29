// CPU clock multiplier shared by every browser verifier and CI measurement.
// WEBNP2_E2E_CLK reproduces runs at another multiplier in the emulator's 1..32 range.
const requested = process.env.WEBNP2_E2E_CLK ?? '32';
if (!/^(?:[1-9]|[12]\d|3[0-2])$/.test(requested)) throw new Error('WEBNP2_E2E_CLK must be an integer from 1 to 32');
export const E2E_CLOCK = Number(requested);
