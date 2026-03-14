// Fixture: multiplication proof - Noir equivalent of multiplier.circom
// Proves knowledge of a, b such that a * b == c without revealing a or b.
fn main(a: Field, b: Field, c: pub Field) {
    assert(a * b == c);
}

// Range check: prove x fits in n bits (n <= 64)
fn range_check(x: u64, n: u64) {
    let max: u64 = (1 << n) - 1;
    assert(x <= max);
}
