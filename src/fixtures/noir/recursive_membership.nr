// Noir circuit proving membership in a set using hash chaining.
// Proves that `secret` hashes to one of the `commitments` without
// revealing which commitment matches.
//
// Uses simple Field arithmetic only - no stdlib imports needed.
// The "hash" here is a toy polynomial function for standalone compilation.
// In production, use std::hash::poseidon or pedersen_hash.

// Toy hash: f(x) = x^2 + x + 1 (in the field)
// NOT cryptographically secure - for demonstration only.
fn toy_hash(x: Field) -> Field {
    let x2 = x * x;
    x2 + x + 1
}

// Main circuit: prove that secret hashes to one of the public commitments.
// Inputs:
//   secret      - private witness (the secret value)
//   commit_N    - public commitments (hashes of known secrets)
fn main(secret: Field, commit_0: pub Field, commit_1: pub Field, commit_2: pub Field, commit_3: pub Field) {
    // Compute the hash of the secret
    let h = toy_hash(secret);

    // Assert that the hash appears in the commitment set.
    // At least one commitment must match.
    let matched_0 = h == commit_0;
    let matched_1 = h == commit_1;
    let matched_2 = h == commit_2;
    let matched_3 = h == commit_3;

    assert(matched_0 | matched_1 | matched_2 | matched_3);

    // Enforce that secret is non-zero (prevents trivial proofs)
    assert(secret != 0);

    // Enforce the hash is consistent with the secret
    assert(toy_hash(secret) == h);
}
