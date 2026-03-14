pragma circom 2.0.0;

// Real-world example: a simplified Poseidon hash round (2-input, 1 round).
// Based on the Poseidon paper (Grassi et al.) and iden3/circomlib.
// This is NOT a production implementation — it omits full MDS matrix and
// the proper round constant schedule. Use circomlib's Poseidon for production.

template PoseidonRound(t) {
    signal input state[t];
    signal output out[t];

    // Round constant (hardcoded for t=2, round 0 in a minimal test instance)
    var C[2] = [
        0x6b7ee1c09e6f41bf91f282a91b2ce00e3571a9ea82e5f01a3f84bb7e6b7e9ac,
        0x1d4a8f2e9c3b5f7a0d2e4c6b8a0f1e3d5c7b9a0e2d4c6b8a0f1e3d5c7b9a0e
    ];

    signal sbox[t];

    for (var i = 0; i < t; i++) {
        // S-box: x^5 mod p
        signal x2[t];
        signal x4[t];
        x2[i] <== (state[i] + C[i]) * (state[i] + C[i]);
        x4[i] <== x2[i] * x2[i];
        sbox[i] <== x4[i] * (state[i] + C[i]);
    }

    // MDS matrix multiplication (simplified 2x2 for t=2)
    // M = [[2,1],[1,3]]
    out[0] <== sbox[0] * 2 + sbox[1];
    out[1] <== sbox[0] + sbox[1] * 3;
}

template PoseidonHash() {
    signal input left;
    signal input right;
    signal output hash;

    component round = PoseidonRound(2);
    round.state[0] <== left;
    round.state[1] <== right;

    hash <== round.out[0];
}

component main = PoseidonHash();
