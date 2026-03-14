// Real-world example: Merkle membership proof in Noir.
// Proves that `leaf` is in a Merkle tree rooted at `root`,
// given a sibling path of depth DEPTH.
//
// Based on common patterns in Aztec/noir-lang examples.
// Uses std::hash::pedersen_hash (available in Noir stdlib).

use dep::std::hash::pedersen_hash;

global DEPTH: u32 = 8;

// Recompute a Merkle root from a leaf and its sibling path.
// `indices` encodes left/right at each level (0 = left, 1 = right).
fn merkle_root(leaf: Field, path: [Field; 8], indices: [u1; 8]) -> Field {
    let mut current = leaf;
    for i in 0..DEPTH {
        let (left, right) = if indices[i] == 0 {
            (current, path[i])
        } else {
            (path[i], current)
        };
        current = pedersen_hash([left, right]);
    }
    current
}

fn main(
    leaf: Field,
    path: [Field; 8],
    indices: [u1; 8],
    pub root: Field,
) {
    let computed = merkle_root(leaf, path, indices);
    assert(computed == root);
}
