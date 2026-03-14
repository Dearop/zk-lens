// Fixture: trivial adder - Noir equivalent of simple_add.circom
fn main(a: Field, b: Field, expected: pub Field) {
    assert(a + b == expected);
}
