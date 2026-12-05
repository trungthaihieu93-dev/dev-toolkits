# linux

[`install-toolchains.sh`](./install-toolchains.sh) is the original bash
installer for Debian/Ubuntu. It is kept as the reference implementation: the
toolchain ids and the rc/profile markers of `dev-toolchain` stay byte-identical
to it, so machines it configured are recognised.

New work goes into the `dev-toolchain` CLI in the Nx workspace under
[`../binary/`](../binary/README.md).
