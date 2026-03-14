// Fixture: intentionally broken Noir circuits for testing check_underconstrained.

// BUG 1: private witness `secret` is never constrained.
// A malicious prover can satisfy this circuit with any `secret`.
fn unconstrained_witness(pub expected_hash: Field, secret: Field) {
    // Missing: assert(hash(secret) == expected_hash);
    // Without this, `secret` is a free variable.
}

// BUG 2: assertion is always-true (trivially satisfied, proves nothing).
fn trivial_constraint(a: Field, b: Field) {
    assert(1 == 1);   // never involves a or b
}

// BUG 3: no assertions at all.
fn no_constraints(x: Field, y: Field, pub z: Field) {
    let _sum = x + y + z;
    // sum is computed but never asserted — witnesses are free.
}
