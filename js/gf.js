// GF(2^8) arithmetic, polynomial x^8+x^4+x^3+x^2+1 (0x11d), as used by Linux md RAID 6.
const EXP = new Uint8Array(512), LOG = new Uint8Array(256);
let x = 1;
for (let i = 0; i < 255; i++) { EXP[i] = x; LOG[x] = i; x <<= 1; if (x & 0x100) x ^= 0x11d; }
for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255];

export const gfMul = (a, b) => (a === 0 || b === 0) ? 0 : EXP[LOG[a] + LOG[b]];
export const gfPow2 = i => EXP[i % 255];               // g^i with g = 2
export const xor = arr => arr.reduce((a, b) => a ^ b, 0);
// Q = sum over data blocks of g^i * D_i
export const qSyndrome = data => data.reduce((acc, d, i) => acc ^ gfMul(gfPow2(i), d), 0);
