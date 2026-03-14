pragma circom 2.0.0;

// Fixture: classic Groth16 tutorial circuit.
// Proves knowledge of a, b such that a * b = c, without revealing a or b.
template Multiplier() {
    signal input a;
    signal input b;
    signal output c;

    c <== a * b;
}

// Fixture: range check — proves x < 2^n using binary decomposition.
template LessThan(n) {
    signal input x;
    signal output out;

    signal bits[n];
    var sum = 0;

    for (var i = 0; i < n; i++) {
        bits[i] <-- (x >> i) & 1;
        bits[i] * (bits[i] - 1) === 0;   // binary check
        sum += bits[i] * (2 ** i);
    }

    out <== sum === x ? 1 : 0;
}

component main = Multiplier();
