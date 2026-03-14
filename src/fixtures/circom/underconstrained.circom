pragma circom 2.0.0;

// Fixture: intentionally broken circuits for testing check_underconstrained.

// BUG 1: output is assigned but never constrained with ===
// A malicious prover can set `out` to any value.
template MissingConstraint() {
    signal input in;
    signal output out;

    // WRONG: this is a witness assignment, NOT a constraint.
    // The prover chooses `out` freely; the verifier can't check it.
    out <-- in * 2;

    // CORRECT would be:  out <== in * 2;
    //   which expands to: out <-- in * 2;  out === in * 2;
}

// BUG 2: intermediate signal never appears in any constraint
template UnusedIntermediate() {
    signal input a;
    signal input b;
    signal intermediate unused;   // never constrained
    signal output c;

    c <== a + b;
    // `unused` is declared but neither assigned nor constrained — dead signal.
}

// BUG 3: zero constraints on all signals
template CompletelyUnconstrained() {
    signal input x;
    signal input y;
    signal output z;
    // Nothing here — all signals unconstrained.
}

component main = MissingConstraint();
