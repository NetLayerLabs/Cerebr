// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {ICerebrCircuits} from "../oracle/ICerebrCircuits.sol";

/// @title PolicyAgent
/// @notice A minimal launchable agent: its policy is a taped-out combinational circuit. The owner, or a
///         keeper the owner appoints (for example a hosted keeper), calls `act(inputs)`; the agent runs one
///         eval of the policy circuit and records the verdict onchain, replayable by anyone.
/// @dev Holds no funds. The only external call is the eval STATICCALL. The owner is fixed at construction.
contract PolicyAgent {
    ICerebrCircuits public immutable circuits;
    uint256 public immutable policyCircuit;
    address public immutable owner;
    address public keeper;

    struct Decision {
        uint64 timestamp;
        uint64 blockNumber;
        bytes inputs;
        bytes verdict;
    }

    Decision[] internal _decisions;

    event Acted(uint256 indexed index, bytes inputs, bytes verdict);
    event KeeperSet(address indexed keeper);

    error ZeroAddress();
    error NotEvaluable();
    error NotAuthorized();

    constructor(address circuits_, uint256 policyCircuit_, address owner_, address keeper_) {
        if (circuits_ == address(0) || owner_ == address(0)) revert ZeroAddress();
        (,, uint32 nState,) = ICerebrCircuits(circuits_).circuitInfo(policyCircuit_);
        if (nState != 0) revert NotEvaluable();
        circuits = ICerebrCircuits(circuits_);
        policyCircuit = policyCircuit_;
        owner = owner_;
        keeper = keeper_;
        emit KeeperSet(keeper_);
    }

    /// @notice Run the policy on `inputs` (bit-packed LSB-first) and record the verdict.
    function act(bytes calldata inputs) external returns (bytes memory verdict) {
        if (msg.sender != owner && msg.sender != keeper) revert NotAuthorized();
        verdict = circuits.eval(policyCircuit, inputs);
        uint256 index = _decisions.length;
        _decisions.push(Decision(uint64(block.timestamp), uint64(block.number), inputs, verdict));
        emit Acted(index, inputs, verdict);
    }

    /// @notice Appoint (or with address(0), remove) the keeper.
    function setKeeper(address keeper_) external {
        if (msg.sender != owner) revert NotAuthorized();
        keeper = keeper_;
        emit KeeperSet(keeper_);
    }

    function decisions() external view returns (uint256) {
        return _decisions.length;
    }

    function decisionAt(uint256 i)
        external
        view
        returns (uint64 timestamp, uint64 blockNumber, bytes memory inputs, bytes memory verdict)
    {
        Decision storage d = _decisions[i];
        return (d.timestamp, d.blockNumber, d.inputs, d.verdict);
    }
}
