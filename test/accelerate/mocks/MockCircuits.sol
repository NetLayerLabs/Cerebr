// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {ICerebrCircuits} from "../../../src/oracle/ICerebrCircuits.sol";

/// @notice A TapeOut-like circuits contract whose circuits are configurable truth functions.
contract MockCircuits is ICerebrCircuits {
    enum Fn {
        And, // out bit0 = AND of all nIn input bits
        Or, // out bit0 = OR of all nIn input bits
        Const0,
        Const1,
        Identity, // out = the first nOut input bits
        Xor, // out bit0 = parity of the input bits
        Revert,
        ReturnBomb, // a huge return (exercises bounded copying)
        BurnGas,
        Bit0 // out bit0 = input bit 0 only
    }

    struct C {
        bool exists;
        address owner;
        uint32 nIn;
        uint32 nOut;
        uint32 nState;
        uint32 gates;
        Fn fn;
    }

    mapping(uint256 => C) public cs;
    mapping(uint256 => bytes) internal _netlists;
    uint256 public nextId;

    function add(address owner, uint32 nIn, uint32 nOut, uint32 nState, Fn fn) external returns (uint256 id) {
        id = ++nextId;
        cs[id] = C(true, owner, nIn, nOut, nState, 4, fn);
        // A unique one-NAND netlist by default, so every circuit has a distinct netlist hash.
        _netlists[id] = abi.encodePacked(bytes1(0x00), uint24(0), uint24(id));
    }

    function setNetlist(uint256 id, bytes calldata n) external {
        _netlists[id] = n;
    }

    function setGates(uint256 id, uint32 gates) external {
        cs[id].gates = gates;
    }

    function netlist(uint256 id) external view returns (bytes memory) {
        require(cs[id].exists, "no circuit");
        return _netlists[id];
    }

    function setFn(uint256 id, Fn fn) external {
        cs[id].fn = fn;
    }

    function setOwner(uint256 id, address owner) external {
        cs[id].owner = owner;
    }

    function ownerOf(uint256 id) external view returns (address) {
        require(cs[id].exists, "ERC721NonexistentToken");
        return cs[id].owner;
    }

    function circuitInfo(uint256 id) external view returns (uint32, uint32, uint32, uint32) {
        C memory c = cs[id];
        require(c.exists, "no circuit");
        return (c.nIn, c.nOut, c.nState, c.gates);
    }

    function _bit(bytes calldata b, uint256 i) internal pure returns (uint256) {
        uint256 k = i >> 3;
        if (k >= b.length) return 0;
        return (uint8(b[k]) >> (i & 7)) & 1;
    }

    function eval(uint256 id, bytes calldata inputs) external view returns (bytes memory out) {
        C memory c = cs[id];
        require(c.exists, "no circuit");
        require(c.nState == 0, "has latch: use step");
        out = new bytes((uint256(c.nOut) + 7) / 8);
        Fn f = c.fn;
        if (f == Fn.Revert) revert("broken");
        if (f == Fn.BurnGas) {
            uint256 x;
            while (true) {
                x++;
            }
        }
        if (f == Fn.ReturnBomb) {
            assembly {
                return(0, 100000)
            }
        }
        uint256 r;
        if (f == Fn.And) {
            r = 1;
            for (uint256 i; i < c.nIn; ++i) {
                r &= _bit(inputs, i);
            }
        } else if (f == Fn.Or) {
            for (uint256 i; i < c.nIn; ++i) {
                r |= _bit(inputs, i);
            }
        } else if (f == Fn.Const1) {
            r = 1;
        } else if (f == Fn.Xor) {
            for (uint256 i; i < c.nIn; ++i) {
                r ^= _bit(inputs, i);
            }
        } else if (f == Fn.Bit0) {
            r = _bit(inputs, 0);
        } else if (f == Fn.Identity) {
            for (uint256 i; i < c.nOut; ++i) {
                if (_bit(inputs, i) == 1) out[i >> 3] = bytes1(uint8(out[i >> 3]) | uint8(1 << (i & 7)));
            }
            return out;
        }
        if (out.length != 0 && r == 1) out[0] = 0x01;
    }
}
