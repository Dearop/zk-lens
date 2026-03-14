pragma circom 2.0.0;

// Simplified Semaphore nullifier circuit.
// The Semaphore protocol prevents double-spending by computing a nullifier hash
// H(identityNullifier, externalNullifier) that is revealed without exposing
// the identity secret. This is a self-contained version with an inline
// simplified hash (not production-grade; use circomlib Poseidon in production).

// MiMC-style compression: two inputs, one output via polynomial mixing.
// Uses x^3 rounds (simplified — real MiMC uses many more rounds).
template SimpleMiMCCompress() {
    signal input left;
    signal input right;
    signal output out;

    // Round 1: mix left and right
    signal t1;
    signal t2;
    signal t3;

    t1 <== left + right;
    t2 <== t1 * t1;
    t3 <== t2 * t1;       // t1^3

    // Final mix with right for domain separation
    out <== t3 + right;
}

// Computes nullifierHash = H(identityNullifier, externalNullifier)
// and verifies it matches the claimed nullifierHash output.
// Also verifies the identity commitment:
//   identityCommitment = H(identityNullifier, identityTrapdoor)
template NullifierHasher() {
    // Private inputs (known only to the prover)
    signal input identityNullifier;
    signal input identityTrapdoor;

    // Public inputs (visible to the verifier)
    signal input externalNullifier;
    signal input identityCommitment;

    // Public output — the nullifier that is published on-chain
    signal output nullifierHash;

    // ── Step 1: Verify identity commitment ────────────────────────────────
    // identityCommitment must equal H(identityNullifier, identityTrapdoor)
    component commitHasher = SimpleMiMCCompress();
    commitHasher.left <== identityNullifier;
    commitHasher.right <== identityTrapdoor;

    // Constrain the claimed commitment to the hash output
    identityCommitment === commitHasher.out;

    // ── Step 2: Compute the nullifier hash ────────────────────────────────
    component nullHasher = SimpleMiMCCompress();
    nullHasher.left <== identityNullifier;
    nullHasher.right <== externalNullifier;

    // The nullifier hash is the output
    nullifierHash <== nullHasher.out;
}

component main {public [externalNullifier, identityCommitment]} = NullifierHasher();
