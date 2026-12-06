// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {PolicyAgent} from "./PolicyAgent.sol";

/// @title AgentLauncher
/// @notice Launch your own circuit-driven agent: deploys a PolicyAgent owned by the caller, with the policy
///         circuit and keeper of their choice, and keeps a public registry of every launched agent.
/// @dev Permissionless, no fees, no admin. The policy must be combinational (nState == 0), checked by the agent.
contract AgentLauncher {
    address public immutable circuits;

    struct Entry {
        address agent;
        address owner;
        uint256 policyCircuit;
        string name;
    }

    Entry[] internal _agents;
    mapping(address owner => address[]) internal _byOwner;

    event Launched(address indexed agent, address indexed owner, uint256 indexed policyCircuit, string name);

    error ZeroAddress();

    constructor(address circuits_) {
        if (circuits_ == address(0)) revert ZeroAddress();
        circuits = circuits_;
    }

    function launch(uint256 policyCircuit, address keeper, string calldata name) external returns (address agent) {
        agent = address(new PolicyAgent(circuits, policyCircuit, msg.sender, keeper));
        _agents.push(Entry(agent, msg.sender, policyCircuit, name));
        _byOwner[msg.sender].push(agent);
        emit Launched(agent, msg.sender, policyCircuit, name);
    }

    function agentsOf(address owner) external view returns (address[] memory) {
        return _byOwner[owner];
    }

    function agentCount() external view returns (uint256) {
        return _agents.length;
    }

    function agentAt(uint256 i)
        external
        view
        returns (address agent, address owner, uint256 policyCircuit, string memory name)
    {
        Entry storage e = _agents[i];
        return (e.agent, e.owner, e.policyCircuit, e.name);
    }
}
