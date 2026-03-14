pragma circom 2.0.0;

// Fixture: trivial adder — well-constrained, used as a baseline.
template SimpleAdd() {
    signal input a;
    signal input b;
    signal output c;

    c <== a + b;
}

component main = SimpleAdd();
