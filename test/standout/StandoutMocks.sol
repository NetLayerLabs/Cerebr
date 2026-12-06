// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {ERC721} from "@openzeppelin/contracts/token/ERC721/ERC721.sol";
import {INeuralArena} from "../../src/arena/INeuralArena.sol";

/// @notice A NeuralArena stand-in whose game results are set by the test.
contract MockArena {
    uint256 public gameCount;
    mapping(uint256 => INeuralArena.Game) internal _games;

    /// @notice Start a game (like NeuralArena.newGame) for `player`.
    function start(address player) external returns (uint256 id) {
        id = ++gameCount;
        _games[id] = INeuralArena.Game({player: player, human: 0, bot: 0, moves: 0, status: INeuralArena.Status.Active});
    }

    function setStatus(uint256 id, INeuralArena.Status s) external {
        _games[id].status = s;
    }

    function gameState(uint256 id) external view returns (INeuralArena.Game memory) {
        return _games[id];
    }
}

/// @notice A TapeOut-like circuits contract that is a real ERC-721 (transfers, safe transfers, approvals), with
///         settable netlists. eval returns bit0 = AND of the input bits.
contract MockNftCircuits is ERC721 {
    struct Info {
        uint32 nIn;
        uint32 nOut;
    }

    uint256 public nextId;
    mapping(uint256 => bytes) internal _netlists;
    mapping(uint256 => Info) internal _info;

    constructor() ERC721("Mock Circuits", "MC") {}

    function tapeout(address to, bytes calldata nl, uint32 nIn, uint32 nOut) external returns (uint256 id) {
        id = ++nextId;
        _netlists[id] = nl;
        _info[id] = Info(nIn, nOut);
        _mint(to, id);
    }

    function netlist(uint256 id) external view returns (bytes memory) {
        _requireOwned(id);
        return _netlists[id];
    }

    function circuitInfo(uint256 id) external view returns (uint32, uint32, uint32, uint32) {
        _requireOwned(id);
        Info memory i = _info[id];
        return (i.nIn, i.nOut, 0, 1);
    }

    function eval(uint256 id, bytes calldata inputs) external view returns (bytes memory out) {
        _requireOwned(id);
        Info memory i = _info[id];
        out = new bytes((uint256(i.nOut) + 7) / 8);
        uint256 r = 1;
        for (uint256 k; k < i.nIn; ++k) {
            uint256 b = k >> 3 < inputs.length ? (uint8(inputs[k >> 3]) >> (k & 7)) & 1 : 0;
            r &= b;
        }
        if (r == 1 && out.length != 0) out[0] = 0x01;
    }
}

/// @notice Netlist builders (TAPEOUT.md 4.1).
library NL {
    function nand(uint24 a, uint24 b) internal pure returns (bytes memory) {
        return abi.encodePacked(bytes1(0x00), a, b);
    }

    function latch(uint24 d) internal pure returns (bytes memory) {
        return abi.encodePacked(bytes1(0x01), d);
    }

    /// @dev A 2-input, 1-output REF reading signals 2 and 3.
    function ref(address cpu, uint64 id) internal pure returns (bytes memory) {
        return abi.encodePacked(bytes1(0x02), cpu, id, uint8(2), uint8(1), uint24(2), uint24(3));
    }
}
