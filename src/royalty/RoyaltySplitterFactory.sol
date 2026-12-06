// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {ICerebrCircuits} from "../oracle/ICerebrCircuits.sol";
import {RoyaltySplitter, IRoyaltyOracle} from "./RoyaltySplitter.sol";

/// @title RoyaltySplitterFactory
/// @notice Creates a RoyaltySplitter for a circuit you own. Flow: `create(circuitId, royaltyBps)`, then transfer the
///         circuit NFT to the returned splitter (`safeTransferFrom(you, splitter, circuitId)`). From then on the
///         CerebrOracle pays the circuit's creator share to the splitter, which shares `royaltyBps` of it with the
///         circuits the model REFs. See RoyaltySplitter.
/// @dev No admin. `splitterOf` points at the latest splitter created for a circuit (a later owner can create a new
///      one); a splitter only earns while it owns the circuit, and `isSplitter` marks every splitter made here.
contract RoyaltySplitterFactory {
    IRoyaltyOracle public immutable oracle;
    ICerebrCircuits public immutable circuits;

    mapping(uint256 circuitId => address) public splitterOf;
    mapping(address splitter => bool) public isSplitter;

    event Created(address indexed splitter, uint256 indexed circuitId, address indexed manager);

    error ZeroAddress();
    error NotCircuitOwner();

    constructor(address oracle_) {
        if (oracle_ == address(0)) revert ZeroAddress();
        oracle = IRoyaltyOracle(oracle_);
        circuits = IRoyaltyOracle(oracle_).circuits();
    }

    /// @notice Create a splitter managed by the caller, who must own `circuitId` now.
    /// @param royaltyBps Share of every distribution for the upstream circuits, at most 5000 (50%).
    function create(uint256 circuitId, uint16 royaltyBps) external returns (address splitter) {
        if (circuits.ownerOf(circuitId) != msg.sender) revert NotCircuitOwner();
        splitter = address(new RoyaltySplitter(address(oracle), circuitId, msg.sender, royaltyBps));
        splitterOf[circuitId] = splitter;
        isSplitter[splitter] = true;
        emit Created(splitter, circuitId, msg.sender);
    }
}
