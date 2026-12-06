// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

/// @notice The TapeOut circuits (ERC-721) functions the Accelerate contracts use (see TAPEOUT.md section 4).
/// @dev Inputs and outputs are bit-packed LSB-first per byte. eval reverts "has latch: use step" when nState > 0,
///      and circuitInfo / eval revert "no circuit" for unknown ids.
interface ICerebrCircuits {
    function ownerOf(uint256 id) external view returns (address);
    function circuitInfo(uint256 id) external view returns (uint32 nIn, uint32 nOut, uint32 nState, uint32 gateCount);
    function eval(uint256 id, bytes calldata inputs) external view returns (bytes memory);
    /// @dev The netlist exactly as submitted at tape-out (TAPEOUT.md section 4.1).
    function netlist(uint256 id) external view returns (bytes memory);
}

/// @notice A gas-capped, return-bounded eval that never reverts (for callers that must fail closed).
library LibSafeEval {
    /// @dev Largest output accepted, in bytes (256 output pins).
    uint256 internal constant MAX_OUT = 32;

    /// @return ok True when the call succeeded and returned well-formed `bytes` of at most MAX_OUT bytes.
    /// @return out The decoded output (empty when !ok).
    function tryEval(address circuits, uint256 id, bytes memory inputs, uint256 gasCap)
        internal
        view
        returns (bool ok, bytes memory out)
    {
        bytes memory data = abi.encodeCall(ICerebrCircuits.eval, (id, inputs));
        bool success;
        uint256 rsize;
        assembly ("memory-safe") {
            success := staticcall(gasCap, circuits, add(data, 0x20), mload(data), 0, 0)
            rsize := returndatasize()
        }
        // abi-encoded bytes: offset (0x20), length, then ceil(length/32) words.
        if (!success || rsize < 0x40 || rsize > 0x40 + MAX_OUT) return (false, out);
        uint256 off;
        uint256 len;
        assembly ("memory-safe") {
            let p := mload(0x40)
            returndatacopy(p, 0, 0x40)
            off := mload(p)
            len := mload(add(p, 0x20))
        }
        if (off != 0x20 || len > MAX_OUT || rsize < 0x40 + ((len + 31) / 32) * 32) return (false, out);
        out = new bytes(len);
        assembly ("memory-safe") {
            returndatacopy(add(out, 0x20), 0x40, len)
        }
        ok = true;
    }
}
